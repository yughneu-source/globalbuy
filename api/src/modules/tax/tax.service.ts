import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { audit } from '../../common/audit';
import { DB } from '../../common/db.module';
import { Db } from '../../db/client';
import { contextUser } from '../../common/request-context';
import { inbounds, orderItems, orders, purchaseRecords, shipments, taxLedger, taxRefundReceipts } from '../../db/schema';
import { DomainError } from '../../domain/errors';

type TaxStatus = 'pending_docs' | 'ready' | 'filed' | 'refunded' | 'rejected';

@Injectable()
export class TaxService {
  constructor(@Inject(DB) private readonly db: Db) {}

  private view() {
    return this.db.select({
      id: taxLedger.id, status: taxLedger.status, period: taxLedger.period, taxAmount: taxLedger.taxAmount,
      missingDocs: taxLedger.missingDocs, purchaseRecordId: purchaseRecords.id, storeName: purchaseRecords.storeName,
      paidAmount: purchaseRecords.paidAmount, invoiceRegNo: purchaseRecords.invoiceRegNo, purchasedAt: purchaseRecords.purchasedAt,
      description: orderItems.description, orderNo: orders.orderNo, barcode: inbounds.barcode,
      shipmentNo: shipments.shipmentNo, exportDeclarationNo: shipments.exportDeclarationNo,
      trackingNo: shipments.trackingNo, carrier: shipments.carrier, shippedAt: shipments.shippedAt,
    }).from(taxLedger)
      .innerJoin(purchaseRecords, eq(purchaseRecords.id, taxLedger.purchaseRecordId))
      .innerJoin(orderItems, eq(orderItems.id, purchaseRecords.orderItemId))
      .innerJoin(orders, eq(orders.id, orderItems.orderId))
      .leftJoin(inbounds, eq(inbounds.purchaseRecordId, purchaseRecords.id))
      .leftJoin(shipments, eq(shipments.id, taxLedger.shipmentId));
  }

  list(f: { period?: string; status?: TaxStatus }) {
    return this.view().where(and(
      f.period ? eq(taxLedger.period, f.period) : undefined,
      f.status ? eq(taxLedger.status, f.status) : undefined,
    )).orderBy(asc(taxLedger.id));
  }

  /** 汇总：按状态统计金额；pending_docs 不区分期间（尚未出口） */
  async summary(period?: string) {
    const rows = await this.db.select({
      status: taxLedger.status, count: sql<string>`count(*)`, amount: sql<string>`coalesce(sum(${taxLedger.taxAmount}),0)`,
    }).from(taxLedger)
      .where(period ? sql`${taxLedger.period} = ${period} or ${taxLedger.status} = 'pending_docs'` : undefined)
      .groupBy(taxLedger.status);
    return rows.map((r) => ({ status: r.status, count: Number(r.count), amount: Number(r.amount) }));
  }

  /** 导出当期可申报明细（CSV，给税理士） */
  async exportCsv(period: string) {
    const rows = await this.list({ period, status: 'ready' });
    const header = ['订单号', '商品', '购买店铺', '购买日', '实付(含税)', '消费税', '登记号', '入库条码', '发货单', '承运商', '运单号', '出口许可书编号', '出口日'];
    const esc = (v: unknown) => {
      const s = v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? '');
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = rows.map((r) => [r.orderNo, r.description, r.storeName, r.purchasedAt, r.paidAmount, r.taxAmount, r.invoiceRegNo,
      r.barcode, r.shipmentNo, r.carrier, r.trackingNo, r.exportDeclarationNo, r.shippedAt].map(esc).join(','));
    const total = rows.reduce((s, r) => s + r.taxAmount, 0);
    return { csv: '﻿' + [header.join(','), ...lines].join('\n') + '\n', count: rows.length, totalTax: total };
  }

  /** 标记当期已申报 */
  async markFiled(period: string, filedAt: string) {
    const rows = await this.db.update(taxLedger).set({ status: 'filed', filedAt })
      .where(and(eq(taxLedger.period, period), eq(taxLedger.status, 'ready'))).returning();
    if (!rows.length) throw new DomainError('nothing_to_file', `${period} 没有可申报的记录`);
    await audit(this.db, 'tax_period', Number(period.replace('-', '')), 'filed', { count: rows.length, filedAt });
    return { count: rows.length, totalTax: rows.reduce((s, r) => s + r.taxAmount, 0) };
  }

  /** 按申报期汇总：可申报 / 已申报 / 已到账，以及到账金额与申报金额的差额 */
  async periods() {
    const rows = await this.db.select({
      period: taxLedger.period,
      pending: sql<number>`coalesce(sum(${taxLedger.taxAmount}) filter (where ${taxLedger.status} = 'pending_docs'), 0)::bigint`.mapWith(Number),
      ready: sql<number>`coalesce(sum(${taxLedger.taxAmount}) filter (where ${taxLedger.status} = 'ready'), 0)::bigint`.mapWith(Number),
      filed: sql<number>`coalesce(sum(${taxLedger.taxAmount}) filter (where ${taxLedger.status} in ('filed', 'refunded')), 0)::bigint`.mapWith(Number),
      rejected: sql<number>`coalesce(sum(${taxLedger.taxAmount}) filter (where ${taxLedger.status} = 'rejected'), 0)::bigint`.mapWith(Number),
      filedAt: sql<string | null>`max(${taxLedger.filedAt})::text`,
      refundedAt: sql<string | null>`max(${taxLedger.refundedAt})::text`,
    }).from(taxLedger).where(isNotNull(taxLedger.period)).groupBy(taxLedger.period).orderBy(desc(taxLedger.period));
    const receipts = await this.db.select().from(taxRefundReceipts).orderBy(asc(taxRefundReceipts.receivedAt));
    return rows.map((r) => {
      const mine = receipts.filter((x) => x.period === r.period);
      const received = mine.reduce((s, x) => s + x.amount, 0);
      return { ...r, received, diff: mine.length ? received - r.filed : null, receipts: mine };
    });
  }

  /** 登记退税到账：该期已申报的记录全部变为"已到账"；金额和申报不一致时在汇总里显示差额 */
  async addRefundReceipt(b: { period: string; amount: number; receivedAt: string; reference?: string; note?: string }) {
    return this.db.transaction(async (tx) => {
      const filed = await tx.select({ id: taxLedger.id }).from(taxLedger)
        .where(and(eq(taxLedger.period, b.period), inArray(taxLedger.status, ['filed', 'refunded'])));
      if (!filed.length) throw new DomainError('not_filed', `${b.period} 还没有申报，不能登记到账`);
      const u = contextUser();
      const [row] = await tx.insert(taxRefundReceipts).values({
        period: b.period, amount: b.amount, receivedAt: b.receivedAt, reference: b.reference ?? null, note: b.note ?? null,
        createdBy: u?.type === 'admin' ? u.id : null,
      }).returning();
      const updated = await tx.update(taxLedger).set({ status: 'refunded', refundedAt: b.receivedAt })
        .where(and(eq(taxLedger.period, b.period), eq(taxLedger.status, 'filed'))).returning({ id: taxLedger.id });
      await audit(tx, 'tax_period', Number(b.period.replace('-', '')), 'refund_received', { amount: b.amount, receivedAt: b.receivedAt, count: updated.length });
      return row;
    });
  }
}
