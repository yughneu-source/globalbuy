/** 跨模块共用的状态维护函数（均在调用方的事务内执行） */
import { and, eq, sql } from 'drizzle-orm';
import { businessNo, tempNo } from '../../common/util';
import { DbOrTx } from '../../db/client';
import { inbounds, orderItems, orders, purchaseRecords, refunds, shipmentItems, shipments, taskEvents, taxLedger } from '../../db/schema';
import { deriveOrderStatus, OrderStatus, TaskStatus } from '../../domain/status';
import { missingDocs, periodOf } from '../../domain/tax';
import { contextUser } from '../../common/request-context';

/** 根据明细重新推导订单状态 */
export async function refreshOrderStatus(db: DbOrTx, orderId: number): Promise<OrderStatus> {
  const [o] = await db.select({ status: orders.status }).from(orders).where(eq(orders.id, orderId));
  const items = await db.select({ status: orderItems.status }).from(orderItems).where(eq(orderItems.orderId, orderId));
  const next = deriveOrderStatus(o.status, items.map((i) => i.status));
  if (next !== o.status) await db.update(orders).set({ status: next, updatedAt: new Date() }).where(eq(orders.id, orderId));
  return next;
}

export async function setItemStatus(db: DbOrTx, itemId: number, status: typeof orderItems.$inferSelect['status']) {
  const [item] = await db.update(orderItems).set({ status }).where(eq(orderItems.id, itemId)).returning();
  await refreshOrderStatus(db, item.orderId);
  return item;
}

export async function logTask(db: DbOrTx, taskId: number, from: TaskStatus | null, to: TaskStatus, actor: { type: string; id?: number | null }, note?: string) {
  const actorId = actor.id ?? (actor.type === 'admin' ? contextUser()?.id : undefined) ?? null;
  await db.insert(taskEvents).values({ taskId, fromStatus: from, toStatus: to, actorType: actor.type, actorId, note: note ?? null });
}

/**
 * 重算一条采购凭证的退税台账：单据齐全 → ready（申报期 = 出口月份）；缺单据 → pending_docs。
 * 已申报 / 已退税 / 被拒的不再变动。
 */
export async function recomputeLedger(db: DbOrTx, purchaseRecordId: number) {
  const [entry] = await db.select().from(taxLedger).where(eq(taxLedger.purchaseRecordId, purchaseRecordId));
  if (!entry || !['pending_docs', 'ready'].includes(entry.status)) return entry;
  const [rec] = await db.select().from(purchaseRecords).where(eq(purchaseRecords.id, purchaseRecordId));
  const [ib] = await db.select().from(inbounds).where(eq(inbounds.purchaseRecordId, purchaseRecordId));
  const [sh] = ib
    ? await db.select({ s: shipments }).from(shipmentItems).innerJoin(shipments, eq(shipments.id, shipmentItems.shipmentId))
      .where(and(eq(shipmentItems.inboundId, ib.id), eq(shipments.isExport, true)))
    : [];
  const missing = missingDocs({
    receiptVerified: rec.verified, hasInbound: !!ib,
    exportDeclarationNo: sh?.s.exportDeclarationNo, trackingNo: sh?.s.trackingNo,
  });
  const [updated] = await db.update(taxLedger).set({
    missingDocs: missing,
    status: missing.length === 0 ? 'ready' : 'pending_docs',
    shipmentId: sh?.s.id ?? null,
    period: sh ? periodOf(sh.s.shippedAt) : null,
  }).where(eq(taxLedger.id, entry.id)).returning();
  return updated;
}

/**
 * 退款：订单已收货款超过应收（取消、售后减价后）的部分生成一张待退款单，由财务执行。
 * 已有待退款单的金额会扣除，避免重复。授信单没有实收，不会产生退款。
 */
export async function syncRefund(db: DbOrTx, orderId: number, source: string, reason: string, afterSaleId?: number) {
  const [o] = await db.select().from(orders).where(eq(orders.id, orderId));
  const [{ pending }] = await db.select({ pending: sql<number>`coalesce(sum(${refunds.amount}), 0)::bigint`.mapWith(Number) })
    .from(refunds).where(and(eq(refunds.orderId, orderId), eq(refunds.status, 'pending')));
  const goods = o.status === 'cancelled' ? 0 : o.goodsAmount;
  const amount = o.paidJpy - goods - pending;
  if (amount <= 0) return null;
  const [r] = await db.insert(refunds).values({
    refundNo: tempNo(), orderId, source, amount, reason, afterSaleId: afterSaleId ?? null, requestedBy: contextUser()?.type === 'admin' ? contextUser()!.id : null,
  }).returning();
  const [row] = await db.update(refunds).set({ refundNo: businessNo('RF', r.id) }).where(eq(refunds.id, r.id)).returning();
  return row;
}
