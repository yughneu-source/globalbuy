import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, getTableColumns, inArray, isNull, sql } from 'drizzle-orm';
import { assertCustomerVisible, byCustomerScope, scopedOwnerId } from '../../common/auth/scope';
import { audit } from '../../common/audit';
import { DB } from '../../common/db.module';
import { contextUser } from '../../common/request-context';
import { businessNo, tempNo } from '../../common/util';
import { Db, DbOrTx } from '../../db/client';
import {
  buyers, buyerTasks, customers, orderItems, orders, payments, settlementLines, settlementPayments, settlements, taskEvents,
} from '../../db/schema';
import { conflict, DomainError, notFound } from '../../domain/errors';
import { ACTIVE_TASK } from '../../domain/status';
import { allocate, jstRange } from './allocation';

type Kind = 'buyer_commission' | 'wholesale_statement';
type Status = 'draft' | 'confirmed' | 'partially_paid' | 'paid';

@Injectable()
export class SettlementsService {
  constructor(@Inject(DB) private readonly db: Db) {}

  // ---------- 生成 ----------

  /** 买手佣金：期间内已交货（入库）且尚未结算的任务，每个买手一张草稿 */
  async generateBuyerCommissions(from: string, to: string, buyerId?: number) {
    const [start, end] = jstRange(from, to);
    const delivered = this.db.select({ taskId: taskEvents.taskId, at: sql<Date>`max(${taskEvents.createdAt})`.as('at') })
      .from(taskEvents).where(eq(taskEvents.toStatus, 'delivered')).groupBy(taskEvents.taskId).as('delivered');
    const rows = await this.db.select({
      taskId: buyerTasks.id, taskNo: buyerTasks.taskNo, buyerId: buyerTasks.buyerId, commission: buyerTasks.commission,
      description: orderItems.description, deliveredAt: delivered.at,
    }).from(buyerTasks)
      .innerJoin(delivered, eq(delivered.taskId, buyerTasks.id))
      .innerJoin(orderItems, eq(orderItems.id, buyerTasks.orderItemId))
      .leftJoin(settlementLines, eq(settlementLines.taskId, buyerTasks.id))
      .where(and(
        eq(buyerTasks.status, 'delivered'), isNull(settlementLines.id),
        sql`${delivered.at} >= ${start.toISOString()} and ${delivered.at} < ${end.toISOString()}`,
        buyerId ? eq(buyerTasks.buyerId, buyerId) : undefined,
      )).orderBy(asc(buyerTasks.id));

    const byBuyer = new Map<number, typeof rows>();
    for (const r of rows) {
      if (!r.buyerId) continue;
      byBuyer.set(r.buyerId, [...(byBuyer.get(r.buyerId) ?? []), r]);
    }
    const created = [];
    for (const [bid, list] of byBuyer) {
      created.push(await this.createDraft('buyer_commission', { buyerId: bid }, from, to, list.map((r) => ({
        lineType: 'task', taskId: r.taskId, amount: r.commission,
        description: `${r.taskNo} ${r.description}（交货 ${new Date(r.deliveredAt).toISOString().slice(0, 10)}）`,
      }))));
    }
    return created;
  }

  /** 同行对账单：截至期末已全部发货、尚未出账、仍有未付金额的授信订单，每个客户一张草稿 */
  async generateWholesaleStatements(from: string, to: string, customerId?: number) {
    const [, end] = jstRange(from, to);
    const shippedAt = sql<Date>`(
      select max(s.shipped_at) from order_items oi
      join purchase_records pr on pr.order_item_id = oi.id
      join inbounds ib on ib.purchase_record_id = pr.id
      join shipment_items si on si.inbound_id = ib.id
      join shipments s on s.id = si.shipment_id
      where oi.order_id = ${orders.id})`;
    const rows = await this.db.select({
      orderId: orders.id, orderNo: orders.orderNo, customerId: orders.customerId,
      due: sql<string>`${orders.goodsAmount} + ${orders.shippingFee} - ${orders.paidJpy} - ${orders.shippingPaidJpy}`,
      shippedAt,
    }).from(orders)
      .innerJoin(customers, eq(customers.id, orders.customerId))
      .leftJoin(settlementLines, eq(settlementLines.orderId, orders.id))
      .where(and(
        eq(orders.payMode, 'credit'), eq(customers.type, 'wholesale'), isNull(settlementLines.id),
        inArray(orders.status, ['shipped', 'delivered', 'completed']),
        sql`${shippedAt} < ${end.toISOString()}`,
        customerId ? eq(orders.customerId, customerId) : undefined,
      )).orderBy(asc(orders.id));

    const byCustomer = new Map<number, typeof rows>();
    for (const r of rows) {
      if (Number(r.due) <= 0) continue;
      byCustomer.set(r.customerId, [...(byCustomer.get(r.customerId) ?? []), r]);
    }
    const created = [];
    for (const [cid, list] of byCustomer) {
      created.push(await this.createDraft('wholesale_statement', { customerId: cid }, from, to, list.map((r) => ({
        lineType: 'order', orderId: r.orderId, amount: Number(r.due),
        description: `${r.orderNo}（发货 ${new Date(r.shippedAt).toISOString().slice(0, 10)}）`,
      }))));
    }
    return created;
  }

  private async createDraft(kind: Kind, party: { buyerId?: number; customerId?: number }, from: string, to: string,
    lines: { lineType: string; taskId?: number; orderId?: number; amount: number; description: string }[]) {
    return this.db.transaction(async (tx) => {
      const [s] = await tx.insert(settlements).values({
        settlementNo: tempNo(), kind, ...party, periodFrom: from, periodTo: to,
        amount: lines.reduce((a, l) => a + l.amount, 0), createdBy: contextUser()?.id ?? null,
      }).returning();
      await tx.update(settlements).set({ settlementNo: businessNo(kind === 'buyer_commission' ? 'BC' : 'ST', s.id) }).where(eq(settlements.id, s.id));
      await tx.insert(settlementLines).values(lines.map((l) => ({ ...l, settlementId: s.id })));
      return this.get(s.id, tx);
    });
  }

  // ---------- 查询 ----------

  list(f: { kind?: Kind; status?: Status; buyerId?: number; customerId?: number }) {
    return this.db.select({
      ...getTableColumns(settlements), partyName: sql<string | null>`coalesce(${buyers.name}, ${customers.name})`,
      outstanding: sql<number>`(${settlements.amount} - ${settlements.paidAmount})::bigint`.mapWith(Number),
    }).from(settlements).leftJoin(buyers, eq(buyers.id, settlements.buyerId)).leftJoin(customers, eq(customers.id, settlements.customerId)).where(and(
      f.kind ? eq(settlements.kind, f.kind) : undefined, f.status ? eq(settlements.status, f.status) : undefined,
      f.buyerId ? eq(settlements.buyerId, f.buyerId) : undefined, f.customerId ? eq(settlements.customerId, f.customerId) : undefined,
      // 只有客服 / 客户经理身份的员工：只看自己负责客户的对账单，看不到买手佣金
      scopedOwnerId() === null ? undefined : and(eq(settlements.kind, 'wholesale_statement'), byCustomerScope(settlements.customerId)),
    )).orderBy(desc(settlements.id)).limit(500);
  }

  async get(id: number, db: DbOrTx = this.db) {
    const [s] = await db.select().from(settlements).where(eq(settlements.id, id));
    if (!s) throw notFound('结算单', id);
    if (scopedOwnerId() !== null) {
      if (!s.customerId) throw new DomainError('forbidden', '无权查看买手结算单', 403);
      const [c] = await db.select({ ownerId: customers.ownerId }).from(customers).where(eq(customers.id, s.customerId));
      assertCustomerVisible(c);
    }
    const lines = await db.select().from(settlementLines).where(eq(settlementLines.settlementId, id)).orderBy(asc(settlementLines.id));
    const pays = await db.select().from(settlementPayments).where(eq(settlementPayments.settlementId, id)).orderBy(asc(settlementPayments.id));
    let party: { name: string } | undefined;
    if (s.buyerId) [party] = await db.select({ name: buyers.name }).from(buyers).where(eq(buyers.id, s.buyerId));
    if (s.customerId) [party] = await db.select({ name: customers.name }).from(customers).where(eq(customers.id, s.customerId));
    return { ...s, partyName: party?.name ?? null, outstanding: s.amount - s.paidAmount, lines, payments: pays };
  }

  // ---------- 草稿编辑 ----------

  async addAdjustment(id: number, description: string, amount: number) {
    return this.db.transaction(async (tx) => {
      const s = await this.lockDraft(tx, id);
      await tx.insert(settlementLines).values({ settlementId: id, lineType: 'adjustment', description, amount });
      await tx.update(settlements).set({ amount: s.amount + amount }).where(eq(settlements.id, id));
      await audit(tx, 'settlement', id, 'adjustment', { description, amount });
      return this.get(id, tx);
    });
  }

  /** 从草稿移除一行（该任务 / 订单可进入下一次结算） */
  async removeLine(id: number, lineId: number) {
    return this.db.transaction(async (tx) => {
      const s = await this.lockDraft(tx, id);
      const [l] = await tx.delete(settlementLines).where(and(eq(settlementLines.id, lineId), eq(settlementLines.settlementId, id))).returning();
      if (!l) throw notFound('结算明细', lineId);
      await tx.update(settlements).set({ amount: s.amount - l.amount }).where(eq(settlements.id, id));
      return this.get(id, tx);
    });
  }

  /** 作废草稿：明细释放 */
  async voidDraft(id: number) {
    return this.db.transaction(async (tx) => {
      await this.lockDraft(tx, id);
      await tx.delete(settlements).where(eq(settlements.id, id));
      await audit(tx, 'settlement', id, 'voided');
      return { ok: true };
    });
  }

  async confirm(id: number, note?: string) {
    return this.db.transaction(async (tx) => {
      const s = await this.lockDraft(tx, id);
      if (s.amount <= 0) throw new DomainError('nothing_to_settle', '结算金额必须大于 0');
      await tx.update(settlements).set({ status: 'confirmed', note: note ?? s.note, confirmedBy: contextUser()?.id ?? null, confirmedAt: new Date() })
        .where(eq(settlements.id, id));
      await audit(tx, 'settlement', id, 'confirmed', { amount: s.amount });
      return this.get(id, tx);
    });
  }

  // ---------- 付款 / 收款 ----------

  /**
   * 买手佣金：登记付款。
   * 同行对账单：登记收款，并按订单顺序冲账（先商品款后邮费）；全部收齐后，调整项造成的差额也一并结平。
   */
  async pay(id: number, p: { amount: number; method: string; reference?: string; paidAt?: Date }) {
    return this.db.transaction(async (tx) => {
      const [s] = await tx.select().from(settlements).where(eq(settlements.id, id)).for('update');
      if (!s) throw notFound('结算单', id);
      if (!['confirmed', 'partially_paid'].includes(s.status)) throw conflict('invalid_status', '结算单需先确认');
      const outstanding = s.amount - s.paidAmount;
      if (p.amount > outstanding) throw new DomainError('overpaid', `超过未结金额 ¥${outstanding}`);
      const paidAt = p.paidAt ?? new Date();
      const paidAmount = s.paidAmount + p.amount;
      const fullyPaid = paidAmount === s.amount;

      let allocation: unknown = null;
      if (s.kind === 'wholesale_statement') {
        const lines = await tx.select({ orderId: settlementLines.orderId }).from(settlementLines)
          .where(and(eq(settlementLines.settlementId, id), eq(settlementLines.lineType, 'order'))).orderBy(asc(settlementLines.id));
        const ids = lines.map((l) => l.orderId!);
        const os = ids.length ? await tx.select().from(orders).where(inArray(orders.id, ids)).for('update') : [];
        const byId = new Map(os.map((o) => [o.id, o]));
        const balances = ids.map((oid) => {
          const o = byId.get(oid)!;
          return { orderId: oid, goodsDue: o.goodsAmount - o.paidJpy, shippingDue: o.shippingFee - o.shippingPaidJpy };
        });
        const { allocations } = allocate(p.amount, balances);
        const writeOffs: { orderId: number; goods: number; shipping: number }[] = [];
        if (fullyPaid) {
          // 收齐后：调整项（折扣等）导致订单仍有余额的，记为"对账调整"结平
          for (const b of balances) {
            const a = allocations.find((x) => x.orderId === b.orderId);
            const g = b.goodsDue - (a?.goods ?? 0), sh = b.shippingDue - (a?.shipping ?? 0);
            if (g > 0 || sh > 0) writeOffs.push({ orderId: b.orderId, goods: Math.max(g, 0), shipping: Math.max(sh, 0) });
          }
        }
        const apply = async (list: typeof allocations, method: string) => {
          for (const a of list) {
            if (a.goods > 0) await tx.insert(payments).values({ orderId: a.orderId, method, currency: 'JPY', amount: a.goods.toFixed(2), amountJpy: a.goods, purpose: 'goods', externalId: s.settlementNo, paidAt });
            if (a.shipping > 0) await tx.insert(payments).values({ orderId: a.orderId, method, currency: 'JPY', amount: a.shipping.toFixed(2), amountJpy: a.shipping, purpose: 'shipping', externalId: s.settlementNo, paidAt });
            await tx.update(orders).set({
              paidJpy: sql`${orders.paidJpy} + ${a.goods}`, shippingPaidJpy: sql`${orders.shippingPaidJpy} + ${a.shipping}`, updatedAt: new Date(),
            }).where(eq(orders.id, a.orderId));
          }
        };
        await apply(allocations, p.method);
        await apply(writeOffs, 'statement_adjustment');
        allocation = { allocations, writeOffs };
      }

      await tx.insert(settlementPayments).values({
        settlementId: id, amount: p.amount, method: p.method, reference: p.reference ?? null, paidAt, allocation, createdBy: contextUser()?.id ?? null,
      });
      await tx.update(settlements).set({ paidAmount, status: fullyPaid ? 'paid' : 'partially_paid', paidAt: fullyPaid ? paidAt : null })
        .where(eq(settlements.id, id));
      await audit(tx, 'settlement', id, fullyPaid ? 'paid' : 'partially_paid', { amount: p.amount, reference: p.reference });
      return this.get(id, tx);
    });
  }

  async exportCsv(id: number) {
    const s = await this.get(id);
    const esc = (v: unknown) => { const t = String(v ?? ''); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
    const title = s.kind === 'buyer_commission' ? '买手佣金结算单' : '对账单';
    const rows = [
      [title, s.settlementNo], [s.kind === 'buyer_commission' ? '买手' : '客户', s.partyName], ['期间', `${s.periodFrom} ~ ${s.periodTo}`], [],
      ['明细', '金额（日元）'], ...s.lines.map((l) => [l.description, l.amount]), [],
      ['合计', s.amount], ['已付', s.paidAmount], ['未结', s.outstanding],
    ];
    return { filename: `${s.settlementNo}.csv`, csv: '﻿' + rows.map((r) => r.map(esc).join(',')).join('\n') + '\n' };
  }

  // ---------- 买手端：我的收入 ----------

  async buyerEarnings(buyerId: number) {
    const [unsettled] = await this.db.select({ n: sql<string>`count(*)`, sum: sql<string>`coalesce(sum(${buyerTasks.commission}),0)` })
      .from(buyerTasks).leftJoin(settlementLines, eq(settlementLines.taskId, buyerTasks.id))
      .where(and(eq(buyerTasks.buyerId, buyerId), eq(buyerTasks.status, 'delivered'), isNull(settlementLines.id)));
    const [inProgress] = await this.db.select({ n: sql<string>`count(*)`, sum: sql<string>`coalesce(sum(${buyerTasks.commission}),0)` })
      .from(buyerTasks).where(and(eq(buyerTasks.buyerId, buyerId), inArray(buyerTasks.status, ACTIVE_TASK)));
    const statements = await this.db.select({
      id: settlements.id, settlementNo: settlements.settlementNo, periodFrom: settlements.periodFrom, periodTo: settlements.periodTo,
      amount: settlements.amount, paidAmount: settlements.paidAmount, status: settlements.status, paidAt: settlements.paidAt,
    }).from(settlements).where(and(eq(settlements.kind, 'buyer_commission'), eq(settlements.buyerId, buyerId), sql`${settlements.status} <> 'draft'`))
      .orderBy(desc(settlements.id));
    return {
      inProgress: { tasks: Number(inProgress.n), commission: Number(inProgress.sum) },   // 进行中任务的预计佣金
      unsettled: { tasks: Number(unsettled.n), commission: Number(unsettled.sum) },      // 已交货、待结算
      statements,
    };
  }

  async buyerStatement(buyerId: number, id: number) {
    const s = await this.get(id);
    if (s.kind !== 'buyer_commission' || s.buyerId !== buyerId || s.status === 'draft') throw notFound('结算单', id);
    return { ...s, payments: s.payments.map(({ allocation: _a, createdBy: _c, ...rest }) => rest) };
  }

  private async lockDraft(tx: DbOrTx, id: number) {
    const [s] = await tx.select().from(settlements).where(eq(settlements.id, id)).for('update');
    if (!s) throw notFound('结算单', id);
    if (s.status !== 'draft') throw conflict('not_draft', '只有草稿可以修改');
    return s;
  }
}
