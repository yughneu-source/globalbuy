import { Inject, Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { and, asc, desc, eq, gte, inArray, isNull, lt, sql } from 'drizzle-orm';
import { audit } from '../../common/audit';
import { APP_CONFIG, AppConfig } from '../../common/config';
import { DB } from '../../common/db.module';
import { businessNo, tempNo, todayJst } from '../../common/util';
import { Db, DbOrTx } from '../../db/client';
import {
  adminUsers, brands, buyers, buyerTasks, orderItems, purchaseChannels, purchaseRecords, taxLedger,
} from '../../db/schema';
import { conflict, DomainError, notFound } from '../../domain/errors';
import { hasRole } from '../../common/auth/scope';
import { contextUser } from '../../common/request-context';
import { DIRECTED_MIN_LEVEL } from '../../domain/buyer-level';
import { bestChannel } from '../../domain/pricing';
import { ACTIVE_TASK, assertTaskTransition, TaskStatus } from '../../domain/status';
import { receiptFlags } from '../../domain/tax';
import { CatalogService } from '../catalog/catalog.service';
import { logTask, recomputeLedger, refreshOrderStatus, setItemStatus } from '../workflow/workflow';

type Task = typeof buyerTasks.$inferSelect;
/** 近 30 天同一门店同一品牌购买次数达到此值的买手不再推荐 */
const FREQUENT_STORE_PURCHASES = 3;
type Actor = { type: 'admin' | 'buyer' | 'system'; id?: number };

export interface ReceiptInput {
  storeName: string;
  paidAmount: number;
  consumptionTax: number;
  invoiceRegNo?: string;
  receiptImages?: string[];
  purchasedAt?: Date;
  channelId?: number;
}

@Injectable()
export class DispatchService {
  private readonly log = new Logger('Dispatch');
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(APP_CONFIG) private readonly cfg: AppConfig,
    private readonly catalog: CatalogService,
  ) {}

  // ---------- 生成采购任务 ----------

  /** 订单付款后调用：A 类等待官网下单（M1 由员工手工登记），B 类进抢单大厅，C 类等待定向派单 */
  async startProcurement(tx: DbOrTx, orderId: number) {
    const items = await tx.select().from(orderItems).where(and(eq(orderItems.orderId, orderId), eq(orderItems.status, 'pending')));
    for (const item of items) {
      if (item.procurement !== 'A') await this.createTask(tx, item);
      await tx.update(orderItems).set({ status: 'purchasing' }).where(eq(orderItems.id, item.id));
    }
    await refreshOrderStatus(tx, orderId);
  }

  private async createTask(tx: DbOrTx, item: typeof orderItems.$inferSelect, mode?: 'grab' | 'directed', channelId?: number) {
    const ch = channelId
      ? { channelId }
      : bestChannel(await this.catalog.brandDiscounts(item.brandId, tx), todayJst());
    const [t] = await tx.insert(buyerTasks).values({
      taskNo: tempNo(), orderItemId: item.id, mode: mode ?? (item.procurement === 'C' ? 'directed' : 'grab'),
      channelId: ch?.channelId ?? null,
      budget: item.listPrice * item.qty, // 预算上限：官网含税价（商场折扣后实付应低于此）
    }).returning();
    const [task] = await tx.update(buyerTasks).set({ taskNo: businessNo('T', t.id) }).where(eq(buyerTasks.id, t.id)).returning();
    await logTask(tx, task.id, null, 'waiting_dispatch', { type: 'system' });
    return task;
  }

  /** 买不到 / 超时后重新派单 */
  async redispatch(itemId: number, opts: { mode?: 'grab' | 'directed'; channelId?: number } = {}) {
    return this.db.transaction(async (tx) => {
      const [item] = await tx.select().from(orderItems).where(eq(orderItems.id, itemId));
      if (!item) throw notFound('订单明细', itemId);
      if (!['pending', 'purchasing'].includes(item.status)) throw conflict('item_not_purchasable', '该明细已买到或已取消');
      const [waiting] = await tx.select({ id: purchaseRecords.id }).from(purchaseRecords)
        .where(and(eq(purchaseRecords.orderItemId, itemId), eq(purchaseRecords.verified, false), sql`not ('rejected' = any(${purchaseRecords.flags}))`));
      if (waiting) throw conflict('receipt_pending', `已有凭证 #${waiting.id} 等待核验`);
      const active = await tx.select().from(buyerTasks)
        .where(and(eq(buyerTasks.orderItemId, itemId), inArray(buyerTasks.status, ['waiting_dispatch', ...ACTIVE_TASK])));
      if (active.length) throw conflict('task_exists', `已有进行中的任务 ${active[0].taskNo}`);
      const task = await this.createTask(tx, item, opts.mode, opts.channelId);
      await setItemStatus(tx, itemId, 'purchasing');
      return task;
    });
  }

  // ---------- 查询 ----------

  /** 后台任务列表：比买手端多了买手、订单、品牌、凭证标记 */
  listTasks(f: { status?: TaskStatus; buyerId?: number; mode?: 'grab' | 'assign' | 'directed' }) {
    const conds = [
      f.status ? eq(buyerTasks.status, f.status) : undefined,
      f.buyerId ? eq(buyerTasks.buyerId, f.buyerId) : undefined,
      f.mode ? eq(buyerTasks.mode, f.mode) : undefined,
    ].filter(Boolean);
    return this.db.select({
      id: buyerTasks.id, taskNo: buyerTasks.taskNo, status: buyerTasks.status, mode: buyerTasks.mode,
      buyerId: buyerTasks.buyerId, buyerName: buyers.name, budget: buyerTasks.budget, commission: buyerTasks.commission,
      deadline: buyerTasks.deadline, acceptedAt: buyerTasks.acceptedAt, arrivedAt: buyerTasks.arrivedAt, failReason: buyerTasks.failReason,
      orderItemId: buyerTasks.orderItemId, orderId: orderItems.orderId, description: orderItems.description, qty: orderItems.qty,
      listPrice: orderItems.listPrice, brandId: orderItems.brandId, brandName: brands.nameZh, procurement: orderItems.procurement,
      channelId: buyerTasks.channelId, channelName: purchaseChannels.name, channelCity: purchaseChannels.city, createdAt: buyerTasks.createdAt,
      overdue: sql<boolean>`${buyerTasks.status} in ('accepted','arrived') and ${buyerTasks.deadline} < now()`,
      receiptFlags: sql<string[] | null>`(select pr.flags from purchase_records pr where pr.task_id = ${buyerTasks.id} order by pr.id desc limit 1)`,
    }).from(buyerTasks)
      .innerJoin(orderItems, eq(orderItems.id, buyerTasks.orderItemId))
      .innerJoin(brands, eq(brands.id, orderItems.brandId))
      .leftJoin(buyers, eq(buyers.id, buyerTasks.buyerId))
      .leftJoin(purchaseChannels, eq(purchaseChannels.id, buyerTasks.channelId))
      .where(and(...conds)).orderBy(desc(buyerTasks.id)).limit(500);
  }

  /**
   * 指派候选买手：在岗、额度够（定向任务只要 4 级以上），
   * 有该品牌关系的优先；近 30 天在同一门店买过该品牌 3 次及以上的排除（避免账户被品牌限购）。
   */
  async candidates(taskId: number) {
    const t = await this.getTask(taskId);
    const [item] = await this.db.select().from(orderItems).where(eq(orderItems.id, t.orderItemId));
    const [channel] = t.channelId ? await this.db.select().from(purchaseChannels).where(eq(purchaseChannels.id, t.channelId)) : [];
    const list = await this.db.select().from(buyers).where(and(
      eq(buyers.status, 'active'), sql`${buyers.perOrderLimit} >= ${t.budget}`,
      t.mode === 'directed' ? gte(buyers.level, DIRECTED_MIN_LEVEL) : undefined,
    ));
    if (!list.length) return [];
    const ids = list.map((b) => b.id);
    const stats = await this.db.select({
      buyerId: buyerTasks.buyerId,
      done: sql<number>`count(*) filter (where ${buyerTasks.status} in ('verified','delivered'))::int`,
      lost: sql<number>`count(*) filter (where ${buyerTasks.status} in ('failed','timeout'))::int`,
      active: sql<number>`count(*) filter (where ${buyerTasks.status} in ('accepted','arrived','paid_unverified'))::int`,
      recentSame: t.channelId
        ? sql<number>`count(*) filter (where ${buyerTasks.channelId} = ${t.channelId} and ${orderItems.brandId} = ${item.brandId}
            and ${buyerTasks.status} in ('paid_unverified','verified','delivered') and ${buyerTasks.acceptedAt} > now() - interval '30 days')::int`
        : sql<number>`0`,
    }).from(buyerTasks).innerJoin(orderItems, eq(orderItems.id, buyerTasks.orderItemId))
      .where(inArray(buyerTasks.buyerId, ids)).groupBy(buyerTasks.buyerId);
    const by = new Map(stats.map((r) => [r.buyerId, r]));
    return list.map((b) => {
      const st = by.get(b.id);
      const finished = (st?.done ?? 0) + (st?.lost ?? 0);
      const recentSame = st?.recentSame ?? 0;
      return {
        id: b.id, name: b.name, level: b.level, city: b.city, areas: b.areas, perOrderLimit: b.perOrderLimit, creditScore: b.creditScore,
        brandRelation: b.brandIds.includes(item.brandId), sameCity: !!channel?.city && b.city === channel.city,
        successRate: finished ? Math.round(((st?.done ?? 0) / finished) * 100) / 100 : null,
        activeTasks: st?.active ?? 0, recentSameStore: recentSame, excluded: recentSame >= FREQUENT_STORE_PURCHASES,
      };
    }).sort((a, b) => Number(a.excluded) - Number(b.excluded) || Number(b.brandRelation) - Number(a.brandRelation)
      || (b.successRate ?? 0) - (a.successRate ?? 0) || b.creditScore - a.creditScore);
  }

  async getTask(id: number, db: DbOrTx = this.db): Promise<Task> {
    const [t] = await db.select().from(buyerTasks).where(eq(buyerTasks.id, id));
    if (!t) throw notFound('任务', id);
    return t;
  }

  /** 抢单大厅：可抢的 B 类任务，预算不超过买手单笔额度；同城渠道优先 */
  async hall(buyerId: number) {
    const b = await this.activeBuyer(buyerId);
    const rows = await this.taskView().where(and(
      eq(buyerTasks.status, 'waiting_dispatch'), eq(buyerTasks.mode, 'grab'), isNull(buyerTasks.buyerId),
      sql`${buyerTasks.budget} <= ${b.perOrderLimit}`,
    )).orderBy(asc(buyerTasks.createdAt));
    return rows.sort((x, y) => Number(y.channelCity === b.city) - Number(x.channelCity === b.city));
  }

  myTasks(buyerId: number) {
    return this.taskView().where(eq(buyerTasks.buyerId, buyerId)).orderBy(desc(buyerTasks.id)).limit(200);
  }

  /** 任务列表视图：买手端看不到客户信息 */
  private taskView() {
    return this.db.select({
      id: buyerTasks.id, taskNo: buyerTasks.taskNo, status: buyerTasks.status, mode: buyerTasks.mode,
      buyerId: buyerTasks.buyerId, budget: buyerTasks.budget, commission: buyerTasks.commission,
      deadline: buyerTasks.deadline, orderItemId: buyerTasks.orderItemId, description: orderItems.description,
      qty: orderItems.qty, listPrice: orderItems.listPrice, brandId: orderItems.brandId,
      channelId: buyerTasks.channelId, channelName: purchaseChannels.name, channelCity: purchaseChannels.city,
      createdAt: buyerTasks.createdAt,
    }).from(buyerTasks)
      .innerJoin(orderItems, eq(orderItems.id, buyerTasks.orderItemId))
      .leftJoin(purchaseChannels, eq(purchaseChannels.id, buyerTasks.channelId));
  }

  // ---------- 接单 ----------

  /** 买手抢单（并发安全：只有一人能抢到） */
  async grab(taskId: number, buyerId: number) {
    const b = await this.activeBuyer(buyerId);
    return this.db.transaction(async (tx) => {
      const t = await this.getTask(taskId, tx);
      if (t.mode !== 'grab') throw conflict('not_grabbable', '该任务需由采购主管指派');
      if (t.budget > b.perOrderLimit) throw conflict('over_limit', '超过您的单笔采购额度');
      const [won] = await tx.update(buyerTasks).set(this.acceptFields(b, t))
        .where(and(eq(buyerTasks.id, taskId), eq(buyerTasks.status, 'waiting_dispatch'), isNull(buyerTasks.buyerId)))
        .returning();
      if (!won) throw conflict('already_taken', '任务已被其他买手接走');
      await logTask(tx, taskId, 'waiting_dispatch', 'accepted', { type: 'buyer', id: buyerId });
      return won;
    });
  }

  /** 采购主管指派 / 定向派单（C 类只能派给 4 级以上买手） */
  async assign(taskId: number, buyerId: number, deadline?: Date) {
    const b = await this.activeBuyer(buyerId);
    return this.db.transaction(async (tx) => {
      const t = await this.getTask(taskId, tx);
      assertTaskTransition(t.status, 'accepted');
      if (t.mode === 'directed' && b.level < DIRECTED_MIN_LEVEL) throw new DomainError('senior_required', `配货 / 稀缺款只能派给 ${DIRECTED_MIN_LEVEL} 级以上买手`);
      if (t.budget > b.perOrderLimit) throw conflict('over_limit', `超过买手 ${b.name} 的单笔额度`);
      const [row] = await tx.update(buyerTasks).set({
        ...this.acceptFields(b, t, deadline), mode: t.mode === 'directed' ? 'directed' : 'assign',
      }).where(and(eq(buyerTasks.id, taskId), eq(buyerTasks.status, 'waiting_dispatch'))).returning();
      if (!row) throw conflict('already_taken', '任务状态已变化，请刷新');
      await logTask(tx, taskId, 'waiting_dispatch', 'accepted', { type: 'admin' }, `指派给 ${b.name}`);
      return row;
    });
  }

  private acceptFields(b: typeof buyers.$inferSelect, t: Task, deadline?: Date) {
    const now = new Date();
    return {
      buyerId: b.id, status: 'accepted' as const, acceptedAt: now,
      commission: Math.round(t.budget * b.commissionRate),
      deadline: deadline ?? t.deadline ?? new Date(now.getTime() + this.cfg.taskDeadlineHours * 3600 * 1000),
    };
  }

  // ---------- 买手执行 ----------

  async arrive(taskId: number, buyerId: number, geo?: { lat: number; lng: number }) {
    return this.db.transaction(async (tx) => {
      const t = await this.ownTask(tx, taskId, buyerId);
      assertTaskTransition(t.status, 'arrived');
      const [row] = await tx.update(buyerTasks).set({
        status: 'arrived', arrivedAt: new Date(),
        arrivedLat: geo ? String(geo.lat) : null, arrivedLng: geo ? String(geo.lng) : null,
      }).where(eq(buyerTasks.id, taskId)).returning();
      await logTask(tx, taskId, t.status, 'arrived', { type: 'buyer', id: buyerId });
      return row;
    });
  }

  /** 买手上传小票：生成采购凭证（待核验），自动检查登记号、税额、预算 */
  async submitReceipt(taskId: number, buyerId: number, r: ReceiptInput) {
    return this.db.transaction(async (tx) => {
      const t = await this.ownTask(tx, taskId, buyerId);
      assertTaskTransition(t.status, 'paid_unverified');
      const flags = receiptFlags({ ...r, budget: t.budget });
      const [rec] = await tx.insert(purchaseRecords).values({
        orderItemId: t.orderItemId, taskId, channelId: r.channelId ?? t.channelId, storeName: r.storeName,
        paidAmount: r.paidAmount, consumptionTax: r.consumptionTax, invoiceRegNo: r.invoiceRegNo ?? null,
        receiptImages: r.receiptImages ?? [], flags, purchasedAt: r.purchasedAt ?? new Date(),
      }).returning();
      await tx.update(buyerTasks).set({ status: 'paid_unverified' }).where(eq(buyerTasks.id, taskId));
      await logTask(tx, taskId, t.status, 'paid_unverified', { type: 'buyer', id: buyerId }, flags.length ? `标记：${flags.join(',')}` : undefined);
      return rec;
    });
  }

  async fail(taskId: number, buyerId: number, reason: string) {
    return this.db.transaction(async (tx) => {
      const t = await this.ownTask(tx, taskId, buyerId);
      assertTaskTransition(t.status, 'failed');
      await tx.update(buyerTasks).set({ status: 'failed', failReason: reason }).where(eq(buyerTasks.id, taskId));
      await logTask(tx, taskId, t.status, 'failed', { type: 'buyer', id: buyerId }, reason);
      await setItemStatus(tx, t.orderItemId, 'pending'); // 等待采购主管重新派单或取消
      return { ok: true };
    });
  }

  // ---------- 凭证核验 ----------

  /** 财务 / 采购主管核验凭证：通过 → 明细已买到，并建立退税台账；驳回 → 买手重新上传 */
  async verifyReceipt(recordId: number, approve: boolean, note?: string) {
    return this.db.transaction(async (tx) => {
      const [rec] = await tx.select().from(purchaseRecords).where(eq(purchaseRecords.id, recordId));
      if (!rec) throw notFound('采购凭证', recordId);
      if (rec.verified) throw conflict('already_verified', '凭证已核验');
      if (rec.flags.includes('rejected')) throw conflict('already_rejected', '凭证已驳回');
      // 职责分离：员工登记的凭证不能由登记人自己核验（超级管理员例外，留审计记录）
      const me = contextUser();
      const self = !!rec.registeredBy && rec.registeredBy === me?.id;
      if (self && !hasRole(me, 'super_admin')) throw new DomainError('self_verify', '凭证需由登记人以外的同事核验', 403);
      const task = rec.taskId ? await this.getTask(rec.taskId, tx) : null;
      if (!approve) {
        await tx.update(purchaseRecords).set({ flags: [...rec.flags, 'rejected'], verifiedBy: me?.id ?? null, verifiedAt: new Date() })
          .where(eq(purchaseRecords.id, recordId));
        if (!task) await setItemStatus(tx, rec.orderItemId, 'pending'); // 员工代买被驳回：明细回到待采购，可重新登记
        if (task) {
          assertTaskTransition(task.status, 'arrived');
          await tx.update(buyerTasks).set({ status: 'arrived' }).where(eq(buyerTasks.id, task.id));
          await logTask(tx, task.id, task.status, 'arrived', { type: 'admin' }, `凭证驳回：${note ?? ''}`);
        }
        await audit(tx, 'purchase_record', recordId, 'rejected', { note });
        return { verified: false };
      }
      if (rec.flags.includes('invalid_invoice_reg_no')) {
        throw new DomainError('invalid_invoice_reg_no', '适格请求书登记号无效，无法用于退税，请驳回后让买手补正');
      }
      await this.markPurchased(tx, rec, me?.id);
      if (task) {
        assertTaskTransition(task.status, 'verified');
        await tx.update(buyerTasks).set({ status: 'verified' }).where(eq(buyerTasks.id, task.id));
        await logTask(tx, task.id, task.status, 'verified', { type: 'admin' }, note);
      }
      await audit(tx, 'purchase_record', recordId, self ? 'self_verified' : 'verified', { note, flags: rec.flags });
      return { verified: true };
    });
  }

  /** A 类（官网下单）或员工代买：登记凭证，待另一位同事（财务 / 采购主管）核验后明细才算买到 */
  async recordDirectPurchase(itemId: number, r: ReceiptInput) {
    return this.db.transaction(async (tx) => {
      const [item] = await tx.select().from(orderItems).where(eq(orderItems.id, itemId));
      if (!item) throw notFound('订单明细', itemId);
      if (!['pending', 'purchasing'].includes(item.status)) throw conflict('item_not_purchasable', '该明细已买到或已取消');
      const [waiting] = await tx.select({ id: purchaseRecords.id }).from(purchaseRecords)
        .where(and(eq(purchaseRecords.orderItemId, itemId), eq(purchaseRecords.verified, false), sql`not ('rejected' = any(${purchaseRecords.flags}))`));
      if (waiting) throw conflict('receipt_pending', `已有凭证 #${waiting.id} 等待核验`);
      const active = await tx.select().from(buyerTasks)
        .where(and(eq(buyerTasks.orderItemId, itemId), inArray(buyerTasks.status, ACTIVE_TASK)));
      if (active.length) throw conflict('task_exists', `买手任务 ${active[0].taskNo} 进行中，请通过任务提交凭证`);
      const flags = receiptFlags({ ...r });
      if (flags.includes('invalid_invoice_reg_no')) throw new DomainError('invalid_invoice_reg_no', '适格请求书登记号无效（应为 T + 13 位数字）');
      // 取消还在等待派单的任务
      await tx.update(buyerTasks).set({ status: 'cancelled' })
        .where(and(eq(buyerTasks.orderItemId, itemId), eq(buyerTasks.status, 'waiting_dispatch')));
      const [rec] = await tx.insert(purchaseRecords).values({
        orderItemId: itemId, channelId: r.channelId ?? null, storeName: r.storeName, paidAmount: r.paidAmount,
        consumptionTax: r.consumptionTax, invoiceRegNo: r.invoiceRegNo ?? null, receiptImages: r.receiptImages ?? [],
        flags, purchasedAt: r.purchasedAt ?? new Date(), registeredBy: contextUser()?.id ?? null,
      }).returning();
      await setItemStatus(tx, itemId, 'purchasing');
      await audit(tx, 'purchase_record', rec.id, 'direct_purchase', { itemId });
      return rec;
    });
  }

  private async markPurchased(tx: DbOrTx, rec: typeof purchaseRecords.$inferSelect, verifiedBy?: number) {
    await tx.update(purchaseRecords).set({ verified: true, verifiedAt: new Date(), verifiedBy: verifiedBy ?? null }).where(eq(purchaseRecords.id, rec.id));
    await tx.insert(taxLedger).values({ purchaseRecordId: rec.id, taxAmount: rec.consumptionTax, missingDocs: [] });
    await recomputeLedger(tx, rec.id);
    await setItemStatus(tx, rec.orderItemId, 'purchased');
  }

  listPendingReceipts() {
    return this.db.select({ record: purchaseRecords, registeredByName: adminUsers.name, taskNo: buyerTasks.taskNo, budget: buyerTasks.budget, description: orderItems.description })
      .from(purchaseRecords)
      .innerJoin(orderItems, eq(orderItems.id, purchaseRecords.orderItemId))
      .leftJoin(buyerTasks, eq(buyerTasks.id, purchaseRecords.taskId))
      .leftJoin(adminUsers, eq(adminUsers.id, purchaseRecords.registeredBy))
      .where(and(eq(purchaseRecords.verified, false), sql`not ('rejected' = any(${purchaseRecords.flags}))`))
      .orderBy(asc(purchaseRecords.id));
  }

  // ---------- 超时 ----------

  /** 超时未完成：任务关闭、买手扣信用分、自动生成新任务 */
  async processTimeouts(now = new Date()) {
    const due = await this.db.select().from(buyerTasks)
      .where(and(inArray(buyerTasks.status, ['accepted', 'arrived']), lt(buyerTasks.deadline, now)));
    const results: { taskId: number; newTaskId: number }[] = [];
    for (const t of due) {
      await this.db.transaction(async (tx) => {
        const [closed] = await tx.update(buyerTasks).set({ status: 'timeout' })
          .where(and(eq(buyerTasks.id, t.id), inArray(buyerTasks.status, ['accepted', 'arrived']))).returning();
        if (!closed) return;
        await logTask(tx, t.id, t.status, 'timeout', { type: 'system' });
        if (t.buyerId) {
          await tx.update(buyers).set({ creditScore: sql`greatest(${buyers.creditScore} - ${this.cfg.buyerTimeoutPenalty}, 0)` })
            .where(eq(buyers.id, t.buyerId));
        }
        const [item] = await tx.select().from(orderItems).where(eq(orderItems.id, t.orderItemId));
        const next = await this.createTask(tx, item, t.mode === 'directed' ? 'directed' : 'grab', t.channelId ?? undefined);
        results.push({ taskId: t.id, newTaskId: next.id });
      });
    }
    return results;
  }

  @Interval(60_000)
  async timeoutTick() {
    if (process.env.DISABLE_SCHEDULER === '1') return;
    try {
      const r = await this.processTimeouts();
      if (r.length) this.log.log(`超时改派 ${r.length} 个任务`);
    } catch (e) {
      this.log.error(e);
    }
  }

  // ---------- 内部 ----------

  private async activeBuyer(id: number) {
    const [b] = await this.db.select().from(buyers).where(eq(buyers.id, id));
    if (!b) throw notFound('买手', id);
    if (b.status !== 'active') throw new DomainError('buyer_inactive', '买手账号已冻结或离职');
    return b;
  }

  private async ownTask(tx: DbOrTx, taskId: number, buyerId: number) {
    const t = await this.getTask(taskId, tx);
    if (t.buyerId !== buyerId) throw notFound('任务', taskId); // 不暴露他人任务
    return t;
  }
}

