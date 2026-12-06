import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, getTableColumns, inArray, isNull, sql } from 'drizzle-orm';
import { audit } from '../../common/audit';
import { assertCustomerVisible, customerScope } from '../../common/auth/scope';
import { APP_CONFIG, AppConfig } from '../../common/config';
import { DB } from '../../common/db.module';
import { contextUser } from '../../common/request-context';
import { businessNo, tempNo } from '../../common/util';
import { Db, DbOrTx } from '../../db/client';
import {
  afterSales, buyerTasks, customers, inbounds, orderItems, orders, purchaseRecords, refunds, taxLedger, warehouses,
} from '../../db/schema';
import { conflict, DomainError, notFound } from '../../domain/errors';
import { DispatchService } from '../dispatch/dispatch.service';
import { refreshOrderStatus, syncRefund } from '../workflow/workflow';

export type AfterSaleType = 'qc_issue' | 'damaged' | 'wrong_item' | 'customer_return' | 'other';
export const AFTER_SALE_TYPES: AfterSaleType[] = ['qc_issue', 'damaged', 'wrong_item', 'customer_return', 'other'];
export interface AfterSaleInput { orderId: number; orderItemId?: number; type: AfterSaleType; description: string; photos?: string[] }
export interface DecisionInput {
  approve: boolean; resolution?: 'refund' | 'partial_refund' | 'reship' | 'none'; refundAmount?: number; needsReturn?: boolean; note?: string;
}
export type QcAction = 'release' | 'repurchase' | 'cancel';

const me = () => { const u = contextUser(); return u?.type === 'admin' ? u.id : null; };

/**
 * 售后、退款、质检异常。
 *  - 售后单：客服 / 客户经理发起 → 财务决定（全额退 / 部分退 / 补发 / 不处理，是否需要退货）→ 需要退货的仓库收到后才退款。
 *  - 退款单：取消订单、取消单件、售后减价后，已收货款超过应收的部分自动生成，财务执行或驳回。
 *  - 质检不合格：采购主管决定客户同意照发 / 退回门店重买 / 退回门店并取消。
 */
@Injectable()
export class AfterSalesService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(APP_CONFIG) private readonly cfg: AppConfig,
    private readonly dispatch: DispatchService,
  ) {}

  // ---------- 售后单 ----------

  async create(input: AfterSaleInput) {
    return this.db.transaction(async (tx) => {
      const o = await this.visibleOrder(tx, input.orderId);
      if (input.type === 'customer_return' && !this.cfg.acceptNoReasonReturns) {
        throw new DomainError('no_reason_return_disabled', '目前不接受无理由退货；质量问题、运输损坏、发错货请选对应类型');
      }
      if (!['inbound', 'shipped', 'delivered', 'completed'].includes(o.status) && input.type !== 'other') {
        throw conflict('invalid_status', '商品入库或发货后才能发起售后；未买到的请直接取消');
      }
      if (input.orderItemId) {
        const [it] = await tx.select().from(orderItems).where(and(eq(orderItems.id, input.orderItemId), eq(orderItems.orderId, o.id)));
        if (!it) throw notFound('订单商品', input.orderItemId);
        if (it.status === 'cancelled') throw conflict('item_cancelled', '该商品已取消');
        const [open] = await tx.select({ caseNo: afterSales.caseNo }).from(afterSales)
          .where(and(eq(afterSales.orderItemId, it.id), inArray(afterSales.status, ['open', 'awaiting_return'])));
        if (open) throw conflict('case_open', `该商品已有处理中的售后单 ${open.caseNo}`);
      }
      const [c] = await tx.insert(afterSales).values({
        caseNo: tempNo(), orderId: o.id, orderItemId: input.orderItemId ?? null, type: input.type,
        description: input.description, photos: input.photos ?? [], createdBy: me(),
      }).returning();
      const [row] = await tx.update(afterSales).set({ caseNo: businessNo('AS', c.id) }).where(eq(afterSales.id, c.id)).returning();
      await audit(tx, 'after_sale', c.id, 'created', { type: input.type, orderId: o.id });
      return row;
    });
  }

  /** 财务决定处理方式 */
  async decide(id: number, d: DecisionInput) {
    return this.db.transaction(async (tx) => {
      const c = await this.lockCase(tx, id);
      if (c.status !== 'open') throw conflict('invalid_status', '售后单已处理');
      const base = { decidedBy: me(), decidedAt: new Date(), decisionNote: d.note ?? null };
      if (!d.approve) {
        const [row] = await tx.update(afterSales).set({ ...base, status: 'rejected', resolution: 'none', resolvedAt: new Date() }).where(eq(afterSales.id, id)).returning();
        await audit(tx, 'after_sale', id, 'rejected', { note: d.note });
        return row;
      }
      const resolution = d.resolution ?? 'none';
      let amount: number | null = null;
      if (resolution === 'refund' || resolution === 'partial_refund') {
        const cap = await this.refundCap(tx, c);
        amount = resolution === 'refund' && !d.refundAmount ? cap : d.refundAmount ?? 0;
        if (amount <= 0) throw new DomainError('invalid_amount', '请填写退款金额');
        if (amount > cap) throw new DomainError('invalid_amount', `退款金额不能超过 ¥${cap.toLocaleString()}`);
      }
      const needsReturn = !!d.needsReturn && !!c.orderItemId;
      const [row] = await tx.update(afterSales).set({
        ...base, resolution, refundAmount: amount, needsReturn, status: needsReturn ? 'awaiting_return' : 'resolved',
        resolvedAt: needsReturn ? null : new Date(),
      }).where(eq(afterSales.id, id)).returning();
      if (!needsReturn) await this.applyRefund(tx, row);
      await audit(tx, 'after_sale', id, 'approved', { resolution, amount, needsReturn });
      return row;
    });
  }

  /** 仓库收到客户退回的商品：退款生效；没申报的退税台账作废（商品回到日本，不算出口） */
  async receiveReturn(id: number, note?: string) {
    return this.db.transaction(async (tx) => {
      const c = await this.lockCase(tx, id);
      if (c.status !== 'awaiting_return') throw conflict('invalid_status', '该售后单不在等待退货状态');
      const recs = c.orderItemId ? await tx.select({ id: purchaseRecords.id }).from(purchaseRecords)
        .where(and(eq(purchaseRecords.orderItemId, c.orderItemId), eq(purchaseRecords.verified, true))) : [];
      let taxNote: string | null = null;
      for (const r of recs) {
        const [l] = await tx.select().from(taxLedger).where(eq(taxLedger.purchaseRecordId, r.id));
        if (!l) continue;
        if (l.status === 'pending_docs' || l.status === 'ready') {
          await tx.update(taxLedger).set({ status: 'rejected' }).where(eq(taxLedger.id, l.id));
          taxNote = `退税台账已作废（¥${l.taxAmount.toLocaleString()}）`;
        } else if (l.status === 'filed' || l.status === 'refunded') {
          taxNote = `该商品已申报退税（${l.period}），退货需与税理士做更正申报`;
        }
      }
      const [row] = await tx.update(afterSales).set({ status: 'resolved', returnedAt: new Date(), resolvedAt: new Date(), taxNote })
        .where(eq(afterSales.id, id)).returning();
      await this.applyRefund(tx, row);
      await audit(tx, 'after_sale', id, 'return_received', { note, taxNote });
      return row;
    });
  }

  async list(f: { status?: string; orderId?: number }) {
    return this.db.select({
      ...getTableColumns(afterSales), orderNo: orders.orderNo, customerName: customers.name, itemDescription: orderItems.description,
    }).from(afterSales).innerJoin(orders, eq(orders.id, afterSales.orderId)).innerJoin(customers, eq(customers.id, orders.customerId))
      .leftJoin(orderItems, eq(orderItems.id, afterSales.orderItemId))
      .where(and(
        f.status ? eq(afterSales.status, f.status as 'open') : undefined,
        f.orderId ? eq(afterSales.orderId, f.orderId) : undefined,
        customerScope(customers.ownerId),
      )).orderBy(desc(afterSales.id)).limit(300);
  }

  /** 退款上限：该商品（或整单）的应收金额 − 已退 / 待退 */
  private async refundCap(tx: DbOrTx, c: typeof afterSales.$inferSelect) {
    const [o] = await tx.select().from(orders).where(eq(orders.id, c.orderId));
    if (!c.orderItemId) return o.goodsAmount;
    const [it] = await tx.select().from(orderItems).where(eq(orderItems.id, c.orderItemId));
    const [{ used }] = await tx.select({ used: sql<number>`coalesce(sum(${afterSales.refundAmount}), 0)::bigint`.mapWith(Number) }).from(afterSales)
      .where(and(eq(afterSales.orderItemId, c.orderItemId), inArray(afterSales.status, ['awaiting_return', 'resolved'])));
    return Math.min(it.unitPrice * it.qty - used, o.goodsAmount);
  }

  /** 退款金额从应收里扣掉（授信占用、对账单同步）；已实收超出的部分生成待退款单 */
  private async applyRefund(tx: DbOrTx, c: typeof afterSales.$inferSelect) {
    if (!c.refundAmount) return;
    await tx.update(orders).set({ goodsAmount: sql`${orders.goodsAmount} - ${c.refundAmount}`, updatedAt: new Date() }).where(eq(orders.id, c.orderId));
    await syncRefund(tx, c.orderId, 'after_sale', `售后 ${c.caseNo}`, c.id);
  }

  private async lockCase(tx: DbOrTx, id: number) {
    const [c] = await tx.select().from(afterSales).where(eq(afterSales.id, id)).for('update');
    if (!c) throw notFound('售后单', id);
    await this.visibleOrder(tx, c.orderId);
    return c;
  }

  private async visibleOrder(tx: DbOrTx, orderId: number) {
    const [r] = await tx.select({ o: orders, ownerId: customers.ownerId }).from(orders)
      .innerJoin(customers, eq(customers.id, orders.customerId)).where(eq(orders.id, orderId));
    if (!r) throw notFound('订单', orderId);
    assertCustomerVisible(r);
    return r.o;
  }

  // ---------- 退款单 ----------

  listRefunds(status?: string) {
    return this.db.select({
      ...getTableColumns(refunds), orderNo: orders.orderNo, currency: orders.currency, fxRate: orders.fxRate,
      customerName: customers.name, customerType: customers.type, caseNo: afterSales.caseNo,
    }).from(refunds).innerJoin(orders, eq(orders.id, refunds.orderId)).innerJoin(customers, eq(customers.id, orders.customerId))
      .leftJoin(afterSales, eq(afterSales.id, refunds.afterSaleId))
      .where(and(status ? eq(refunds.status, status as 'pending') : undefined, customerScope(customers.ownerId)))
      .orderBy(desc(refunds.id)).limit(300);
  }

  /** 财务执行退款：订单实收相应减少 */
  async payRefund(id: number, p: { method: string; reference?: string; note?: string }) {
    return this.db.transaction(async (tx) => {
      const [r] = await tx.select().from(refunds).where(eq(refunds.id, id)).for('update');
      if (!r) throw notFound('退款单', id);
      if (r.status !== 'pending') throw conflict('invalid_status', '退款单已处理');
      const [row] = await tx.update(refunds).set({ status: 'paid', method: p.method, reference: p.reference ?? null, note: p.note ?? null, decidedBy: me(), decidedAt: new Date() })
        .where(eq(refunds.id, id)).returning();
      await tx.update(orders).set({ paidJpy: sql`${orders.paidJpy} - ${r.amount}`, updatedAt: new Date() }).where(eq(orders.id, r.orderId));
      await audit(tx, 'refund', id, 'paid', { amount: r.amount, method: p.method, reference: p.reference });
      return row;
    });
  }

  /** 不退（如客户同意转为下次货款）：留下原因 */
  async rejectRefund(id: number, note: string) {
    return this.db.transaction(async (tx) => {
      const [r] = await tx.select().from(refunds).where(eq(refunds.id, id)).for('update');
      if (!r) throw notFound('退款单', id);
      if (r.status !== 'pending') throw conflict('invalid_status', '退款单已处理');
      const [row] = await tx.update(refunds).set({ status: 'rejected', note, decidedBy: me(), decidedAt: new Date() }).where(eq(refunds.id, id)).returning();
      await audit(tx, 'refund', id, 'rejected', { note });
      return row;
    });
  }

  // ---------- 质检不合格 ----------

  qcFailed() {
    return this.db.select({
      inbound: inbounds, warehouse: warehouses.code, orderId: orders.id, orderNo: orders.orderNo, customerName: customers.name,
      orderItemId: orderItems.id, description: orderItems.description, storeName: purchaseRecords.storeName,
    }).from(inbounds).innerJoin(purchaseRecords, eq(purchaseRecords.id, inbounds.purchaseRecordId))
      .innerJoin(orderItems, eq(orderItems.id, purchaseRecords.orderItemId)).innerJoin(orders, eq(orders.id, orderItems.orderId))
      .innerJoin(customers, eq(customers.id, orders.customerId)).innerJoin(warehouses, eq(warehouses.id, inbounds.warehouseId))
      .where(and(eq(inbounds.qcStatus, 'failed'), isNull(inbounds.qcResolution))).orderBy(inbounds.receivedAt);
  }

  /**
   * 采购主管处理质检不合格：
   *  - release：客户同意照发 → 视为质检通过
   *  - repurchase：退回门店（门店退款到公司卡）→ 该凭证作废、退税台账作废 → 重新派单
   *  - cancel：退回门店并取消该商品 → 应收减少，已收款的生成退款单
   */
  async resolveQc(inboundId: number, action: QcAction, note: string) {
    const result = await this.db.transaction(async (tx) => {
      const [ib] = await tx.select().from(inbounds).where(eq(inbounds.id, inboundId)).for('update');
      if (!ib) throw notFound('入库记录', inboundId);
      if (ib.qcStatus !== 'failed' || ib.qcResolution) throw conflict('invalid_status', '该商品不是待处理的质检不合格');
      const [rec] = await tx.select().from(purchaseRecords).where(eq(purchaseRecords.id, ib.purchaseRecordId));
      const resolved = { qcResolvedBy: me(), qcResolvedAt: new Date(), qcNote: [ib.qcNote, `处理：${note}`].filter(Boolean).join('；') };
      if (action === 'release') {
        await tx.update(inbounds).set({ ...resolved, qcStatus: 'passed', qcResolution: 'released' }).where(eq(inbounds.id, ib.id));
      } else {
        // 退回门店：这张凭证不再用于退税
        await tx.update(inbounds).set({ ...resolved, qcResolution: action === 'cancel' ? 'cancelled' : 'returned' }).where(eq(inbounds.id, ib.id));
        await tx.update(purchaseRecords).set({ flags: sql`array_append(${purchaseRecords.flags}, 'returned_to_store')` }).where(eq(purchaseRecords.id, rec.id));
        await tx.update(taxLedger).set({ status: 'rejected' }).where(and(eq(taxLedger.purchaseRecordId, rec.id), inArray(taxLedger.status, ['pending_docs', 'ready'])));
        const [item] = await tx.select().from(orderItems).where(eq(orderItems.id, rec.orderItemId));
        if (action === 'cancel') {
          await tx.update(orderItems).set({ status: 'cancelled' }).where(eq(orderItems.id, item.id));
          await tx.update(buyerTasks).set({ status: 'cancelled' }).where(and(eq(buyerTasks.orderItemId, item.id), eq(buyerTasks.status, 'waiting_dispatch')));
          await tx.update(orders).set({ goodsAmount: sql`${orders.goodsAmount} - ${item.unitPrice * item.qty}`, updatedAt: new Date() }).where(eq(orders.id, item.orderId));
          await refreshOrderStatus(tx, item.orderId);
          await syncRefund(tx, item.orderId, 'qc_cancel', `质检不合格取消：${item.description}`);
        } else {
          // 官网单（A 类）由员工重新下单登记，商品回到"采购中"；其他重新派买手任务
          await tx.update(orderItems).set({ status: item.procurement === 'A' ? 'purchasing' : 'pending' }).where(eq(orderItems.id, item.id));
          await refreshOrderStatus(tx, item.orderId);
        }
        await audit(tx, 'inbound', ib.id, `qc_${action}`, { note });
        return { itemId: rec.orderItemId, procurement: item.procurement };
      }
      await audit(tx, 'inbound', ib.id, `qc_${action}`, { note });
      return { itemId: rec.orderItemId, procurement: null };
    });
    // 重买：派新的采购任务（失败时商品停在"待采购"，可在派单看板手动派）
    const task = action === 'repurchase' && result.procurement !== 'A' ? await this.dispatch.redispatch(result.itemId) : null;
    return { action, task };
  }
}
