import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, getTableColumns, inArray, isNull, or, sql } from 'drizzle-orm';
import { audit } from '../../common/audit';
import { APP_CONFIG, AppConfig } from '../../common/config';
import { DB } from '../../common/db.module';
import { businessNo, tempNo } from '../../common/util';
import { Db, DbOrTx } from '../../db/client';
import { buyers, buyerTasks, customers, inbounds, orderItems, orders, purchaseRecords, shipmentItems, shipments, warehouses } from '../../db/schema';
import { conflict, DomainError, notFound } from '../../domain/errors';
import { assertTaskTransition } from '../../domain/status';
import { logTask, recomputeLedger, setItemStatus } from '../workflow/workflow';

export interface InboundInput { purchaseRecordId: number; warehouseCode: string; qcStatus?: 'passed' | 'failed'; qcNote?: string; photos?: string[] }
export interface ShipmentInput {
  inboundIds: number[]; route: 'jp_direct' | 'cbec' | 'hk_transit'; warehouseCode: string; carrier: string;
  trackingNo?: string; exportDeclarationNo?: string; exportDocFiles?: string[]; declaredValue?: number; insured?: boolean;
}

@Injectable()
export class FulfillmentService {
  constructor(@Inject(DB) private readonly db: Db, @Inject(APP_CONFIG) private readonly cfg: AppConfig) {}

  private async warehouse(db: DbOrTx, code: string) {
    const [w] = await db.select().from(warehouses).where(eq(warehouses.code, code));
    if (!w) throw notFound('仓库', code);
    return w;
  }

  /** 入库：凭证必须已核验；质检通过后明细变为已入库，买手任务变为已交货 */
  async receive(input: InboundInput) {
    return this.db.transaction(async (tx) => {
      const [rec] = await tx.select().from(purchaseRecords).where(eq(purchaseRecords.id, input.purchaseRecordId));
      if (!rec) throw notFound('采购凭证', input.purchaseRecordId);
      if (!rec.verified) throw conflict('receipt_not_verified', '凭证尚未核验，不能入库');
      const [exists] = await tx.select().from(inbounds).where(eq(inbounds.purchaseRecordId, rec.id));
      if (exists) throw conflict('already_received', `已入库（条码 ${exists.barcode}）`);
      const w = await this.warehouse(tx, input.warehouseCode);
      const [ib] = await tx.insert(inbounds).values({
        purchaseRecordId: rec.id, warehouseId: w.id, barcode: tempNo(), qcStatus: input.qcStatus ?? 'passed',
        qcNote: input.qcNote ?? null, photos: input.photos ?? [],
      }).returning();
      const [row] = await tx.update(inbounds).set({ barcode: businessNo('IB', ib.id) }).where(eq(inbounds.id, ib.id)).returning();
      if (rec.taskId) {
        const [t] = await tx.select().from(buyerTasks).where(eq(buyerTasks.id, rec.taskId));
        if (t && t.status === 'verified') {
          assertTaskTransition(t.status, 'delivered');
          await tx.update(buyerTasks).set({ status: 'delivered' }).where(eq(buyerTasks.id, t.id));
          await logTask(tx, t.id, t.status, 'delivered', { type: 'admin' }, `入库 ${row.barcode}`);
        }
      }
      if (row.qcStatus === 'passed') await setItemStatus(tx, rec.orderItemId, 'inbound');
      else await audit(tx, 'inbound', row.id, 'qc_failed', { note: input.qcNote });
      await recomputeLedger(tx, rec.id);
      return row;
    });
  }

  /** 发货：出口人强制为本公司；登记出口许可书编号和运单号后退税台账自动变为可申报 */
  async ship(input: ShipmentInput) {
    if (!input.inboundIds.length) throw new DomainError('empty_shipment', '至少选择一件已入库商品');
    return this.db.transaction(async (tx) => {
      const w = await this.warehouse(tx, input.warehouseCode);
      const ibs = await tx.select({ ib: inbounds, rec: purchaseRecords }).from(inbounds)
        .innerJoin(purchaseRecords, eq(purchaseRecords.id, inbounds.purchaseRecordId))
        .where(inArray(inbounds.id, input.inboundIds));
      if (ibs.length !== new Set(input.inboundIds).size) throw notFound('入库记录', input.inboundIds.join(','));
      for (const { ib } of ibs) {
        if (ib.qcStatus !== 'passed') throw conflict('qc_failed', `${ib.barcode} 质检未通过，不能发货`);
        if (ib.warehouseId !== w.id) throw conflict('wrong_warehouse', `${ib.barcode} 不在 ${w.name}`);
      }
      // 定金单：尾款付清才能发货
      const unpaid = await tx.selectDistinct({ orderNo: orders.orderNo, due: sql<number>`${orders.goodsAmount} - ${orders.paidJpy}` })
        .from(orderItems).innerJoin(orders, eq(orders.id, orderItems.orderId))
        .where(and(inArray(orderItems.id, ibs.map((x) => x.rec.orderItemId)), eq(orders.payMode, 'deposit'), sql`${orders.paidJpy} < ${orders.goodsAmount}`));
      if (unpaid.length) throw conflict('balance_due', `尾款未付清，不能发货：${unpaid.map((u) => `${u.orderNo} 还差 ¥${Number(u.due).toLocaleString()}`).join('；')}`);
      const shipped = await tx.select().from(shipmentItems).where(inArray(shipmentItems.inboundId, input.inboundIds));
      if (shipped.length) throw conflict('already_shipped', '部分商品已发货');

      const [s] = await tx.insert(shipments).values({
        shipmentNo: tempNo(), route: input.route, fromWarehouseId: w.id, carrier: input.carrier,
        trackingNo: input.trackingNo ?? null, exporterName: this.cfg.companyName,
        exportDeclarationNo: input.exportDeclarationNo ?? null, exportDocFiles: input.exportDocFiles ?? [],
        declaredValue: input.declaredValue ?? null, insured: input.insured ?? false,
      }).returning();
      const [shipment] = await tx.update(shipments).set({ shipmentNo: businessNo('S', s.id) }).where(eq(shipments.id, s.id)).returning();
      await tx.insert(shipmentItems).values(input.inboundIds.map((inboundId) => ({ shipmentId: s.id, inboundId })));
      for (const { rec } of ibs) {
        await setItemStatus(tx, rec.orderItemId, 'shipped');
        await recomputeLedger(tx, rec.id);
      }
      return shipment;
    });
  }

  /** 补录运单号 / 出口许可书 */
  async updateShipment(id: number, patch: { trackingNo?: string; exportDeclarationNo?: string; exportDocFiles?: string[]; deliveredAt?: Date }) {
    return this.db.transaction(async (tx) => {
      const [s] = await tx.update(shipments).set(patch).where(eq(shipments.id, id)).returning();
      if (!s) throw notFound('发货单', id);
      const recs = await tx.select({ id: inbounds.purchaseRecordId }).from(shipmentItems)
        .innerJoin(inbounds, eq(inbounds.id, shipmentItems.inboundId)).where(eq(shipmentItems.shipmentId, id));
      for (const r of recs) await recomputeLedger(tx, r.id);
      await audit(tx, 'shipment', id, 'updated', patch);
      return s;
    });
  }

  async getShipment(id: number) {
    const [s] = await this.db.select().from(shipments).where(eq(shipments.id, id));
    if (!s) throw notFound('发货单', id);
    const items = await this.db.select({ inbound: inbounds, description: orderItems.description, orderId: orderItems.orderId })
      .from(shipmentItems).innerJoin(inbounds, eq(inbounds.id, shipmentItems.inboundId))
      .innerJoin(purchaseRecords, eq(purchaseRecords.id, inbounds.purchaseRecordId))
      .innerJoin(orderItems, eq(orderItems.id, purchaseRecords.orderItemId))
      .where(eq(shipmentItems.shipmentId, id));
    return { ...s, items };
  }

  /** 待发货：已入库、质检通过、尚未发货 */
  async pendingShipment(warehouseCode?: string) {
    const rows = await this.db.select({
      inbound: inbounds, orderId: orderItems.orderId, orderNo: orders.orderNo, route: orders.route, customerName: customers.name,
      description: orderItems.description, warehouse: warehouses.code,
      balanceDue: sql<number>`case when ${orders.payMode} = 'deposit' then greatest(${orders.goodsAmount} - ${orders.paidJpy}, 0) else 0 end`.mapWith(Number),
    })
      .from(inbounds)
      .innerJoin(purchaseRecords, eq(purchaseRecords.id, inbounds.purchaseRecordId))
      .innerJoin(orderItems, eq(orderItems.id, purchaseRecords.orderItemId))
      .innerJoin(orders, eq(orders.id, orderItems.orderId))
      .innerJoin(customers, eq(customers.id, orders.customerId))
      .innerJoin(warehouses, eq(warehouses.id, inbounds.warehouseId))
      .where(and(eq(inbounds.qcStatus, 'passed'), eq(orderItems.status, 'inbound'), warehouseCode ? eq(warehouses.code, warehouseCode) : undefined));
    return rows;
  }

  /** 待入库：凭证已核验、尚未入库 */
  pendingInbound() {
    return this.db.select({
      purchaseRecordId: purchaseRecords.id, storeName: purchaseRecords.storeName, paidAmount: purchaseRecords.paidAmount,
      purchasedAt: purchaseRecords.purchasedAt, orderItemId: orderItems.id, orderId: orderItems.orderId, orderNo: orders.orderNo,
      description: orderItems.description, qty: orderItems.qty, taskNo: buyerTasks.taskNo, buyerName: buyers.name,
    }).from(purchaseRecords)
      .innerJoin(orderItems, eq(orderItems.id, purchaseRecords.orderItemId))
      .innerJoin(orders, eq(orders.id, orderItems.orderId))
      .leftJoin(buyerTasks, eq(buyerTasks.id, purchaseRecords.taskId))
      .leftJoin(buyers, eq(buyers.id, buyerTasks.buyerId))
      .leftJoin(inbounds, eq(inbounds.purchaseRecordId, purchaseRecords.id))
      .where(and(eq(purchaseRecords.verified, true), isNull(inbounds.id), eq(orderItems.status, 'purchased')))
      .orderBy(asc(purchaseRecords.purchasedAt));
  }

  /** 发货单列表；missingDocs = 缺出口许可书或运单号 */
  listShipments(f: { missingDocs?: boolean }) {
    return this.db.select({
      ...getTableColumns(shipments),
      itemCount: sql<number>`(select count(*)::int from shipment_items si where si.shipment_id = ${shipments.id})`,
    }).from(shipments)
      .where(f.missingDocs ? or(isNull(shipments.exportDeclarationNo), isNull(shipments.trackingNo)) : undefined)
      .orderBy(desc(shipments.id)).limit(300);
  }

  listWarehouses() {
    return this.db.select().from(warehouses).orderBy(asc(warehouses.id));
  }
}
