/**
 * 财务报表：
 *  - 利润：按采购凭证（已核验、未退回门店）的购买日计入当期；收入 = 售价 − 该件售后退款，
 *    成本 = 实付（含税）− 退税（台账作废的不算退税）+ 买手佣金。物流费另算（向客户收取的运费不计入）。
 *  - 应收账龄：同行授信订单。未出账（未进对账单）按发货与否区分；已出账的对账单按账期结束日算账龄。
 */
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, gte, inArray, isNull, lt, ne, sql } from 'drizzle-orm';
import { customerScope } from '../../common/auth/scope';
import { DB } from '../../common/db.module';
import { todayJst } from '../../common/util';
import { Db } from '../../db/client';
import {
  adminUsers, brands, buyers, buyerTasks, customers, orderItems, orders, purchaseChannels, purchaseRecords, settlementLines, settlements, taxLedger,
} from '../../db/schema';
import { jstRange } from '../settlements/allocation';

export type ProfitGroup = 'month' | 'brand' | 'customer' | 'buyer' | 'channel';

interface Agg { key: string; label: string; orders: Set<number>; items: number; revenue: number; refunds: number; cost: number; taxRefund: number; commission: number }

@Injectable()
export class ReportsService {
  constructor(@Inject(DB) private readonly db: Db) {}

  async profit(from: string, to: string, group: ProfitGroup) {
    const [start, end] = jstRange(from, to);
    const itemRefund = sql<number>`coalesce((select sum(a.refund_amount) from after_sales a
      where a.order_item_id = ${orderItems.id} and a.status in ('awaiting_return', 'resolved')), 0)::bigint`.mapWith(Number);
    const rows = await this.db.select({
      orderId: orders.id, itemId: orderItems.id, revenue: sql<number>`(${orderItems.unitPrice} * ${orderItems.qty})::bigint`.mapWith(Number),
      refund: itemRefund, paid: purchaseRecords.paidAmount,
      taxRefund: sql<number>`(case when ${taxLedger.status} = 'rejected' then 0 else coalesce(${taxLedger.taxAmount}, ${purchaseRecords.consumptionTax}) end)::bigint`.mapWith(Number),
      commission: sql<number>`coalesce(${buyerTasks.commission}, 0)::bigint`.mapWith(Number),
      month: sql<string>`to_char(${purchaseRecords.purchasedAt} at time zone 'Asia/Tokyo', 'YYYY-MM')`,
      brandId: brands.id, brandName: brands.nameZh, customerId: customers.id, customerName: sql<string>`coalesce(${customers.companyName}, ${customers.name})`,
      buyerId: buyers.id, buyerName: buyers.name, channelId: purchaseChannels.id, channelName: purchaseChannels.name,
    }).from(purchaseRecords)
      .innerJoin(orderItems, eq(orderItems.id, purchaseRecords.orderItemId))
      .innerJoin(orders, eq(orders.id, orderItems.orderId))
      .innerJoin(customers, eq(customers.id, orders.customerId))
      .innerJoin(brands, eq(brands.id, orderItems.brandId))
      .leftJoin(buyerTasks, eq(buyerTasks.id, purchaseRecords.taskId))
      .leftJoin(buyers, eq(buyers.id, buyerTasks.buyerId))
      .leftJoin(purchaseChannels, eq(purchaseChannels.id, purchaseRecords.channelId))
      .leftJoin(taxLedger, eq(taxLedger.purchaseRecordId, purchaseRecords.id))
      .where(and(
        eq(purchaseRecords.verified, true), sql`not ('returned_to_store' = any(${purchaseRecords.flags}))`,
        ne(orderItems.status, 'cancelled'), gte(purchaseRecords.purchasedAt, start), lt(purchaseRecords.purchasedAt, end),
      ));

    const keyOf = (r: (typeof rows)[number]): [string, string] => {
      switch (group) {
        case 'month': return [r.month, r.month];
        case 'brand': return [String(r.brandId), r.brandName];
        case 'customer': return [String(r.customerId), r.customerName];
        case 'buyer': return r.buyerId ? [String(r.buyerId), r.buyerName!] : ['-', '员工登记 / 官网下单'];
        case 'channel': return r.channelId ? [String(r.channelId), r.channelName!] : ['-', '未指定渠道'];
      }
    };
    const map = new Map<string, Agg>();
    const total: Agg = { key: 'total', label: '合计', orders: new Set(), items: 0, revenue: 0, refunds: 0, cost: 0, taxRefund: 0, commission: 0 };
    for (const r of rows) {
      const [key, label] = keyOf(r);
      const a = map.get(key) ?? { key, label, orders: new Set<number>(), items: 0, revenue: 0, refunds: 0, cost: 0, taxRefund: 0, commission: 0 };
      map.set(key, a);
      for (const t of [a, total]) {
        t.orders.add(r.orderId); t.items += 1; t.revenue += r.revenue; t.refunds += r.refund;
        t.cost += r.paid; t.taxRefund += r.taxRefund; t.commission += r.commission;
      }
    }
    const out = (a: Agg) => {
      const net = a.revenue - a.refunds;
      const grossProfit = net - a.cost + a.taxRefund - a.commission;
      return {
        key: a.key, label: a.label, orders: a.orders.size, items: a.items, revenue: a.revenue, refunds: a.refunds, cost: a.cost,
        taxRefund: a.taxRefund, commission: a.commission, grossProfit, margin: net > 0 ? Math.round((grossProfit / net) * 10000) / 10000 : null,
      };
    };
    const list = [...map.values()].map(out);
    list.sort(group === 'month' ? (x, y) => x.key.localeCompare(y.key) : (x, y) => y.grossProfit - x.grossProfit);
    return { from, to, group, rows: list, total: out(total) };
  }

  /** 应收账龄（同行授信） */
  async arAging(today = todayJst()) {
    const scope = customerScope(customers.ownerId);
    const due = sql<number>`(${orders.goodsAmount} + ${orders.shippingFee} - ${orders.paidJpy} - ${orders.shippingPaidJpy})::bigint`.mapWith(Number);
    const unbilled = await this.db.select({ customerId: orders.customerId, status: orders.status, due }).from(orders)
      .innerJoin(customers, eq(customers.id, orders.customerId))
      .leftJoin(settlementLines, eq(settlementLines.orderId, orders.id))
      .where(and(eq(orders.payMode, 'credit'), isNull(settlementLines.id), sql`${orders.status} not in ('cancelled', 'quoting')`, scope));
    const stmts = await this.db.select({
      id: settlements.id, settlementNo: settlements.settlementNo, customerId: settlements.customerId, status: settlements.status,
      periodTo: settlements.periodTo, outstanding: sql<number>`(${settlements.amount} - ${settlements.paidAmount})::bigint`.mapWith(Number),
    }).from(settlements).innerJoin(customers, eq(customers.id, settlements.customerId))
      .where(and(eq(settlements.kind, 'wholesale_statement'), inArray(settlements.status, ['draft', 'confirmed', 'partially_paid']), scope))
      .orderBy(asc(settlements.periodTo));
    const ids = [...new Set([...unbilled.map((u) => u.customerId), ...stmts.map((s) => s.customerId!)])];
    if (!ids.length) return { today, rows: [], total: null };
    const cs = await this.db.select({
      id: customers.id, name: sql<string>`coalesce(${customers.companyName}, ${customers.name})`, creditLimit: customers.creditLimit, ownerName: adminUsers.name,
    }).from(customers).leftJoin(adminUsers, eq(adminUsers.id, customers.ownerId)).where(inArray(customers.id, ids));

    const days = (d: string) => Math.round((Date.parse(today) - Date.parse(d)) / 86400000);
    const blank = () => ({ inProgress: 0, unbilled: 0, draft: 0, d0_30: 0, d31_60: 0, d61_90: 0, d90: 0, total: 0, oldestDays: null as number | null });
    const totals = blank();
    const rows = cs.map((c) => {
      const r = blank();
      for (const u of unbilled.filter((x) => x.customerId === c.id && x.due > 0)) {
        if (['shipped', 'delivered', 'completed'].includes(u.status)) r.unbilled += u.due; else r.inProgress += u.due;
      }
      const statements = stmts.filter((s) => s.customerId === c.id && s.outstanding > 0).map((s) => ({ ...s, days: days(s.periodTo) }));
      for (const s of statements) {
        if (s.status === 'draft') { r.draft += s.outstanding; continue; }
        const k = s.days <= 30 ? 'd0_30' : s.days <= 60 ? 'd31_60' : s.days <= 90 ? 'd61_90' : 'd90';
        r[k] += s.outstanding;
        r.oldestDays = Math.max(r.oldestDays ?? 0, s.days);
      }
      r.total = r.inProgress + r.unbilled + r.draft + r.d0_30 + r.d31_60 + r.d61_90 + r.d90;
      for (const k of Object.keys(totals) as (keyof typeof totals)[]) {
        if (k === 'oldestDays') totals.oldestDays = Math.max(totals.oldestDays ?? 0, r.oldestDays ?? 0) || null;
        else totals[k] += r[k];
      }
      return { customerId: c.id, customerName: c.name, ownerName: c.ownerName, creditLimit: c.creditLimit, ...r,
        creditUsage: c.creditLimit > 0 ? Math.round((r.total / c.creditLimit) * 10000) / 10000 : null,
        statements: statements.filter((s) => s.status !== 'draft') };
    }).filter((r) => r.total > 0).sort((a, b) => b.total - a.total);
    return { today, rows, total: totals };
  }
}
