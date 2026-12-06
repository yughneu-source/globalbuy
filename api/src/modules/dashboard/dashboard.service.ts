import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, gte, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import { canSeeProfit, customerScope, hasRole } from '../../common/auth/scope';
import { contextUser } from '../../common/request-context';
import { APP_CONFIG, AppConfig } from '../../common/config';
import { DB } from '../../common/db.module';
import { todayJst } from '../../common/util';
import { Db } from '../../db/client';
import {
  afterSales, buyers, buyerTasks, settlements, customerFollowups, creditRequests, refunds, customers, demandRequests, inbounds, orderItems, orders, purchaseRecords, shipments, taxLedger,
} from '../../db/schema';
import { periodOf } from '../../domain/tax';
import { jstRange } from '../settlements/allocation';

const n = (v: unknown) => Number(v ?? 0);

/** 工作台：今日数字 + 需要马上处理的事项 */
@Injectable()
export class DashboardService {
  constructor(@Inject(DB) private readonly db: Db, @Inject(APP_CONFIG) private readonly cfg: AppConfig) {}

  async summary(now = new Date()) {
    const today = todayJst(now);
    const [start] = jstRange(today, today);
    const period = periodOf(now);

    const byType = await this.db.select({ type: customers.type, count: sql<number>`count(*)::int` })
      .from(orders).innerJoin(customers, eq(customers.id, orders.customerId))
      .where(gte(orders.createdAt, start)).groupBy(customers.type);

    const [tasks] = await this.db.select({
      waiting: sql<number>`count(*) filter (where ${buyerTasks.status} = 'waiting_dispatch')::int`,
      waitingDirected: sql<number>`count(*) filter (where ${buyerTasks.status} = 'waiting_dispatch' and ${buyerTasks.mode} = 'directed')::int`,
      overdue: sql<number>`count(*) filter (where ${buyerTasks.status} in ('accepted','arrived') and ${buyerTasks.deadline} < now())::int`,
      timeoutToday: sql<number>`count(*) filter (where ${buyerTasks.status} = 'timeout' and ${buyerTasks.createdAt} >= ${start})::int`,
      onDutyBuyers: sql<number>`count(distinct ${buyerTasks.buyerId}) filter (where ${buyerTasks.status} in ('accepted','arrived','paid_unverified'))::int`,
    }).from(buyerTasks);

    const [receipts] = await this.db.select({
      pending: sql<number>`count(*)::int`,
      flagged: sql<number>`count(*) filter (where cardinality(coalesce(${purchaseRecords.flags}, '{}')) > 0)::int`,
    }).from(purchaseRecords)
      .where(and(eq(purchaseRecords.verified, false), sql`not ('rejected' = any(coalesce(${purchaseRecords.flags}, '{}')))`));

    const [inb] = await this.db.select({ pending: sql<number>`count(*)::int` }).from(purchaseRecords)
      .innerJoin(orderItems, eq(orderItems.id, purchaseRecords.orderItemId))
      .leftJoin(inbounds, eq(inbounds.purchaseRecordId, purchaseRecords.id))
      .where(and(eq(purchaseRecords.verified, true), isNull(inbounds.id), eq(orderItems.status, 'purchased')));
    const [inbToday] = await this.db.select({ count: sql<number>`count(*)::int` }).from(inbounds).where(gte(inbounds.receivedAt, start));

    // 退税：当期已出口的（可申报 / 已申报）+ 尚未出口、缺单据的在途
    const tax = await this.db.select({
      status: taxLedger.status,
      missingExport: sql<boolean>`'export' = any(coalesce(${taxLedger.missingDocs}, '{}'))`,
      amount: sql<number>`coalesce(sum(${taxLedger.taxAmount}), 0)::bigint`,
    }).from(taxLedger)
      .where(or(eq(taxLedger.period, period), eq(taxLedger.status, 'pending_docs')))
      .groupBy(taxLedger.status, sql`2`);
    const sumWhere = (f: (r: (typeof tax)[number]) => boolean) => tax.filter(f).reduce((s, r) => s + n(r.amount), 0);
    const taxReady = sumWhere((r) => r.status === 'ready' || r.status === 'filed' || r.status === 'refunded');
    const taxMissingExport = sumWhere((r) => r.status === 'pending_docs' && r.missingExport);
    const taxMissingOther = sumWhere((r) => r.status === 'pending_docs' && !r.missingExport);

    const proc = await this.db.select({ procurement: orderItems.procurement, count: sql<number>`count(*)::int` })
      .from(orderItems).innerJoin(orders, eq(orders.id, orderItems.orderId))
      .where(and(gte(orders.createdAt, start), sql`${orderItems.status} <> 'cancelled'`)).groupBy(orderItems.procurement);
    const [bs] = await this.db.select({
      active: sql<number>`count(*) filter (where ${buyers.status} = 'active')::int`,
    }).from(buyers);
    const [rev] = await this.db.select({ count: sql<number>`count(*)::int` }).from(orders).where(eq(orders.status, 'quoting'));
    const [dem] = await this.db.select({ count: sql<number>`count(*)::int` }).from(demandRequests)
      .where(inArray(demandRequests.status, ['open', 'quoted']));

    return {
      date: today, period,
      todayOrders: {
        total: byType.reduce((s, r) => s + r.count, 0),
        wholesale: byType.find((r) => r.type === 'wholesale')?.count ?? 0,
        retail: byType.find((r) => r.type === 'retail')?.count ?? 0,
        overseas: byType.find((r) => r.type === 'overseas')?.count ?? 0,
      },
      tasks, receipts, inbound: { pending: inb.pending, today: inbToday.count },
      tax: { ready: taxReady, missingExport: taxMissingExport, missingOther: taxMissingOther, total: taxReady + taxMissingExport + taxMissingOther },
      procurementToday: Object.fromEntries(['A', 'B', 'C'].map((k) => [k, proc.find((p) => p.procurement === k)?.count ?? 0])),
      buyers: { active: bs.active, onDuty: tasks.onDutyBuyers },
      ordersToReview: rev.count, openDemands: dem.count,
      actions: await this.actions(),
    };
  }

  /** 待办数量（顶栏提醒用，按当前员工的角色） */
  async todo() {
    const list = await this.actions();
    const byKind: Record<string, number> = {};
    for (const a of list) byKind[a.kind] = (byKind[a.kind] ?? 0) + 1;
    return { count: list.length, byKind };
  }

  /** 需要马上处理：超时任务、凭证有标记、C 类待定向、利润待审核、授信待审批、发货缺出口单据 */
  private async actions() {
    const overdue = await this.db.select({
      id: buyerTasks.id, no: buyerTasks.taskNo, description: orderItems.description, buyerName: buyers.name, deadline: buyerTasks.deadline,
    }).from(buyerTasks).innerJoin(orderItems, eq(orderItems.id, buyerTasks.orderItemId)).leftJoin(buyers, eq(buyers.id, buyerTasks.buyerId))
      .where(and(inArray(buyerTasks.status, ['accepted', 'arrived']), lt(buyerTasks.deadline, sql`now()`))).orderBy(asc(buyerTasks.deadline)).limit(10);

    const flagged = await this.db.select({
      id: purchaseRecords.id, no: buyerTasks.taskNo, description: orderItems.description, flags: purchaseRecords.flags,
      paidAmount: purchaseRecords.paidAmount, budget: buyerTasks.budget,
    }).from(purchaseRecords).innerJoin(orderItems, eq(orderItems.id, purchaseRecords.orderItemId))
      .leftJoin(buyerTasks, eq(buyerTasks.id, purchaseRecords.taskId))
      .where(and(eq(purchaseRecords.verified, false), sql`cardinality(coalesce(${purchaseRecords.flags}, '{}')) > 0`,
        sql`not ('rejected' = any(${purchaseRecords.flags}))`)).orderBy(asc(purchaseRecords.id)).limit(10);

    const directed = await this.db.select({ id: buyerTasks.id, no: buyerTasks.taskNo, description: orderItems.description, budget: buyerTasks.budget })
      .from(buyerTasks).innerJoin(orderItems, eq(orderItems.id, buyerTasks.orderItemId))
      .where(and(eq(buyerTasks.status, 'waiting_dispatch'), eq(buyerTasks.mode, 'directed'))).orderBy(asc(buyerTasks.id)).limit(10);

    const review = await this.db.select({
      id: orders.id, no: orders.orderNo, customerName: customers.name,
      description: sql<string>`(select description from order_items oi where oi.order_id = ${orders.id} order by oi.id limit 1)`,
      margin: sql<number | null>`(select min(est_margin)::float from order_items oi where oi.order_id = ${orders.id} and oi.margin_warning)`,
    }).from(orders).innerJoin(customers, eq(customers.id, orders.customerId)).where(and(eq(orders.status, 'quoting'), customerScope(customers.ownerId))).orderBy(asc(orders.id)).limit(10);

    // 待审批的授信申请（只给财务 / 超级管理员看）
    const credit = hasRole(contextUser(), 'finance') ? await this.db.select({
      id: creditRequests.id, customerName: customers.name, currentLimit: creditRequests.currentLimit, requestedLimit: creditRequests.requestedLimit,
    }).from(creditRequests).innerJoin(customers, eq(customers.id, creditRequests.customerId))
      .where(eq(creditRequests.status, 'pending')).orderBy(asc(creditRequests.id)).limit(10) : [];

    const u = contextUser();
    const refundRows = hasRole(u, 'finance') ? await this.db.select({ id: refunds.id, no: refunds.refundNo, amount: refunds.amount, reason: refunds.reason, customerName: customers.name })
      .from(refunds).innerJoin(orders, eq(orders.id, refunds.orderId)).innerJoin(customers, eq(customers.id, orders.customerId))
      .where(eq(refunds.status, 'pending')).orderBy(asc(refunds.id)).limit(10) : [];
    const caseStatus = hasRole(u, 'finance') ? 'open' : hasRole(u, 'warehouse') ? 'awaiting_return' : null;
    const cases = caseStatus ? await this.db.select({ id: afterSales.id, no: afterSales.caseNo, type: afterSales.type, status: afterSales.status, description: afterSales.description, customerName: customers.name })
      .from(afterSales).innerJoin(orders, eq(orders.id, afterSales.orderId)).innerJoin(customers, eq(customers.id, orders.customerId))
      .where(hasRole(u, 'finance') && hasRole(u, 'warehouse') ? inArray(afterSales.status, ['open', 'awaiting_return']) : eq(afterSales.status, caseStatus))
      .orderBy(asc(afterSales.id)).limit(10) : [];
    const qc = hasRole(u, 'purchase_lead') ? await this.db.select({ id: inbounds.id, no: inbounds.barcode, description: orderItems.description, note: inbounds.qcNote })
      .from(inbounds).innerJoin(purchaseRecords, eq(purchaseRecords.id, inbounds.purchaseRecordId)).innerJoin(orderItems, eq(orderItems.id, purchaseRecords.orderItemId))
      .where(and(eq(inbounds.qcStatus, 'failed'), isNull(inbounds.qcResolution))).orderBy(asc(inbounds.id)).limit(10) : [];

    const docs = await this.db.select({
      id: shipments.id, no: shipments.shipmentNo, shippedAt: shipments.shippedAt,
      missingExport: sql<boolean>`${shipments.exportDeclarationNo} is null`, missingTracking: sql<boolean>`${shipments.trackingNo} is null`,
      itemCount: sql<number>`(select count(*)::int from shipment_items si where si.shipment_id = ${shipments.id})`,
    }).from(shipments).where(and(eq(shipments.isExport, true), or(isNull(shipments.exportDeclarationNo), isNull(shipments.trackingNo)))).orderBy(asc(shipments.shippedAt)).limit(10);

    // 授信快用完 / 对账单逾期（财务、客户经理；客户经理只看自己的客户）
    const ar = hasRole(u, 'finance', 'wholesale_manager');
    const used = sql<number>`coalesce((select sum(o.goods_amount - o.paid_jpy) from orders o where o.customer_id = ${customers.id} and o.pay_mode = 'credit'
      and o.status in ('paid', 'purchasing', 'purchased', 'inbound', 'shipped', 'delivered', 'completed') and o.goods_amount > o.paid_jpy), 0)::bigint`.mapWith(Number);
    const creditHigh = ar ? await this.db.select({ id: customers.id, name: sql<string>`coalesce(${customers.companyName}, ${customers.name})`, limit: customers.creditLimit, used })
      .from(customers).where(and(sql`${customers.creditLimit} > 0`, sql`${used} >= ${customers.creditLimit} * ${this.cfg.creditAlertRatio}::numeric`, customerScope(customers.ownerId)))
      .orderBy(asc(customers.id)).limit(10) : [];
    const overdueBefore = new Date(Date.parse(todayJst()) - this.cfg.statementOverdueDays * 86400000).toISOString().slice(0, 10);
    const stmts = ar ? await this.db.select({
      id: settlements.id, no: settlements.settlementNo, customerName: sql<string>`coalesce(${customers.companyName}, ${customers.name})`,
      periodTo: settlements.periodTo, outstanding: sql<number>`(${settlements.amount} - ${settlements.paidAmount})::bigint`.mapWith(Number),
    }).from(settlements).innerJoin(customers, eq(customers.id, settlements.customerId))
      .where(and(eq(settlements.kind, 'wholesale_statement'), inArray(settlements.status, ['confirmed', 'partially_paid']),
        lt(settlements.periodTo, overdueBefore), customerScope(customers.ownerId)))
      .orderBy(asc(settlements.periodTo)).limit(10) : [];
    // 抢单任务长时间没人接（采购主管）
    const unclaimed = hasRole(u, 'purchase_lead') ? await this.db.select({ id: buyerTasks.id, no: buyerTasks.taskNo, description: orderItems.description, createdAt: buyerTasks.createdAt })
      .from(buyerTasks).innerJoin(orderItems, eq(orderItems.id, buyerTasks.orderItemId))
      .where(and(eq(buyerTasks.status, 'waiting_dispatch'), eq(buyerTasks.mode, 'grab'),
        lt(buyerTasks.createdAt, new Date(Date.now() - this.cfg.taskUnclaimedMinutes * 60000))))
      .orderBy(asc(buyerTasks.id)).limit(10) : [];

    // 到期的客户跟进（只提醒记录人自己）
    const follow = u?.type === 'admin' ? await this.db.select({
      id: customerFollowups.id, customerId: customers.id, customerName: sql<string>`coalesce(${customers.companyName}, ${customers.name})`,
      content: customerFollowups.content, nextAt: customerFollowups.nextAt,
    }).from(customerFollowups).innerJoin(customers, eq(customers.id, customerFollowups.customerId))
      .where(and(eq(customerFollowups.createdBy, u.id), isNull(customerFollowups.doneAt), sql`${customerFollowups.nextAt} <= ${todayJst()}`))
      .orderBy(asc(customerFollowups.nextAt)).limit(10) : [];

    const profit = canSeeProfit();
    return [
      ...overdue.map((r) => ({ kind: 'task_overdue' as const, refId: r.id, no: r.no, description: r.description, buyerName: r.buyerName, deadline: r.deadline })),
      ...flagged.map((r) => ({ kind: 'receipt_flagged' as const, refId: r.id, no: r.no, description: r.description, flags: r.flags, diff: r.budget ? r.paidAmount - r.budget : null })),
      ...directed.map((r) => ({ kind: 'directed_waiting' as const, refId: r.id, no: r.no, description: r.description, budget: r.budget })),
      ...review.map((r) => ({ kind: 'order_review' as const, refId: r.id, no: r.no, description: r.description, customerName: r.customerName, margin: profit ? r.margin : null })),
      ...credit.map((r) => ({ kind: 'credit_request' as const, refId: r.id, no: `#${r.id}`, customerName: r.customerName, currentLimit: r.currentLimit, requestedLimit: r.requestedLimit })),
      ...qc.map((r) => ({ kind: 'qc_failed' as const, refId: r.id, no: r.no, description: r.description, note: r.note })),
      ...cases.map((r) => ({ kind: 'after_sale' as const, refId: r.id, no: r.no, type: r.type, status: r.status, description: r.description, customerName: r.customerName })),
      ...refundRows.map((r) => ({ kind: 'refund_pending' as const, refId: r.id, no: r.no, amount: r.amount, reason: r.reason, customerName: r.customerName })),
      ...creditHigh.map((r) => ({ kind: 'credit_high' as const, refId: r.id, no: null, customerName: r.name, used: r.used, limit: r.limit })),
      ...stmts.map((r) => ({ kind: 'statement_overdue' as const, refId: r.id, no: r.no, customerName: r.customerName, outstanding: r.outstanding,
        days: Math.round((Date.parse(todayJst()) - Date.parse(r.periodTo)) / 86400000) })),
      ...unclaimed.map((r) => ({ kind: 'task_unclaimed' as const, refId: r.id, no: r.no, description: r.description, createdAt: r.createdAt })),
      ...follow.map((r) => ({ kind: 'followup_due' as const, refId: r.id, customerId: r.customerId, no: null, customerName: r.customerName, content: r.content, nextAt: r.nextAt })),
      ...docs.map((r) => ({ kind: 'shipment_docs' as const, refId: r.id, no: r.no, shippedAt: r.shippedAt, missingExport: r.missingExport, missingTracking: r.missingTracking, itemCount: r.itemCount })),
    ];
  }
}
