import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, getTableColumns, inArray, isNull, or, SQL, sql } from 'drizzle-orm';
import { contextUser } from '../../common/request-context';
import { audit } from '../../common/audit';
import { APP_CONFIG, AppConfig } from '../../common/config';
import { DB } from '../../common/db.module';
import { businessNo, tempNo } from '../../common/util';
import { Db, DbOrTx } from '../../db/client';
import { buyers, buyerTasks, customers, inbounds, orderItems, orders, purchaseRecords, shipmentItems, shipments, warehouses } from '../../db/schema';
import { conflict, DomainError, notFound } from '../../domain/errors';
import { assertTaskTransition } from '../../domain/status';
import { logTask, recomputeLedger, setItemStatus } from '../workflow/workflow';

export interface InboundInput {
  purchaseRecordId: number; warehouseCode: string; qcStatus?: 'passed' | 'failed'; qcNote?: string; photos?: string[];
  qcChecklist?: Record<string, boolean>; // 质检清单：本体 / 防尘袋 / 盒子 / 保卡证书 / 小票 / 配件
}
export interface ShipmentInput {
  inboundIds: number[]; route: 'jp_direct' | 'cbec' | 'hk_transit'; warehouseCode: string; carrier: string;
  trackingNo?: string; exportDeclarationNo?: string; exportDocFiles?: string[]; insured?: boolean;
  toWarehouseCode?: string; // 香港中转：目的香港仓（不填用第一个香港仓）
}

/** 绑定了仓库的仓库员工（只有仓库岗位）只能操作自己的仓 */
function boundWarehouseId(): number | null {
  const u = contextUser();
  if (!u || u.type !== 'admin' || !u.warehouseId) return null;
  return u.roles?.every((r) => r === 'warehouse') ? u.warehouseId : null;
}
function assertWarehouseAccess(w: { id: number; name: string }) {
  const bound = boundWarehouseId();
  if (bound && bound !== w.id) throw new DomainError('wrong_warehouse_staff', `你只能操作所属仓库，不能操作 ${w.name}`, 403);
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
      assertWarehouseAccess(w);
      if (w.country !== 'JP') throw new DomainError('not_japan_warehouse', '采购入库只能进日本仓；香港仓通过中转单收货');
      const [ib] = await tx.insert(inbounds).values({
        purchaseRecordId: rec.id, warehouseId: w.id, barcode: tempNo(), qcStatus: input.qcStatus ?? 'passed',
        qcNote: input.qcNote ?? null, photos: input.photos ?? [], qcChecklist: input.qcChecklist ?? null,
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

  /**
   * 发货。
   *  - 从日本仓发：日本出口，出口人强制为本公司；登记出口许可书和运单号后退税台账变为可申报。
   *    香港中转（hk_transit）发往自营香港仓，商品仍算“已入库”，香港仓收货后再发给客户。
   *  - 从香港仓发：只能发已到香港仓的商品，不是日本出口，不影响退税台账。
   *  - 发给客户的那一段（直发或香港仓发出）：定金单尾款要付清。
   */
  async ship(input: ShipmentInput) {
    if (!input.inboundIds.length) throw new DomainError('empty_shipment', '至少选择一件已入库商品');
    return this.db.transaction(async (tx) => {
      const w = await this.warehouse(tx, input.warehouseCode);
      assertWarehouseAccess(w);
      const fromJapan = w.country === 'JP';
      const ibs = await tx.select({ ib: inbounds, rec: purchaseRecords }).from(inbounds)
        .innerJoin(purchaseRecords, eq(purchaseRecords.id, inbounds.purchaseRecordId))
        .where(inArray(inbounds.id, input.inboundIds));
      if (ibs.length !== new Set(input.inboundIds).size) throw notFound('入库记录', input.inboundIds.join(','));
      for (const { ib } of ibs) if (ib.qcStatus !== 'passed') throw conflict('qc_failed', `${ib.barcode} 质检未通过，不能发货`);

      const legs = await tx.select({ inboundId: shipmentItems.inboundId, s: shipments }).from(shipmentItems)
        .innerJoin(shipments, eq(shipments.id, shipmentItems.shipmentId)).where(inArray(shipmentItems.inboundId, input.inboundIds));
      let to: typeof warehouses.$inferSelect | undefined;
      if (fromJapan) {
        for (const { ib } of ibs) if (ib.warehouseId !== w.id) throw conflict('wrong_warehouse', `${ib.barcode} 不在 ${w.name}`);
        if (legs.length) throw conflict('already_shipped', '部分商品已发货');
        if (input.route === 'hk_transit') {
          const [hk] = await tx.select().from(warehouses)
            .where(input.toWarehouseCode ? eq(warehouses.code, input.toWarehouseCode) : eq(warehouses.country, 'HK')).orderBy(asc(warehouses.id)).limit(1);
          if (!hk || hk.country !== 'HK') throw new DomainError('no_hk_warehouse', '香港中转需要发往香港仓');
          to = hk;
        }
      } else {
        // 香港仓出库：必须是已收货的中转商品，且还没从这个仓发出过
        for (const { ib } of ibs) {
          const mine = legs.filter((l) => l.inboundId === ib.id);
          if (!mine.some((l) => l.s.toWarehouseId === w.id && l.s.receivedAt)) throw conflict('not_in_warehouse', `${ib.barcode} 还没到 ${w.name}`);
          if (mine.some((l) => l.s.fromWarehouseId === w.id)) throw conflict('already_shipped', `${ib.barcode} 已从 ${w.name} 发出`);
        }
      }
      if (!to) {
        // 发给客户：定金单尾款必须付清
        const unpaid = await tx.selectDistinct({ orderNo: orders.orderNo, due: sql<number>`${orders.goodsAmount} - ${orders.paidJpy}` })
          .from(orderItems).innerJoin(orders, eq(orders.id, orderItems.orderId))
          .where(and(inArray(orderItems.id, ibs.map((x) => x.rec.orderItemId)), eq(orders.payMode, 'deposit'), sql`${orders.paidJpy} < ${orders.goodsAmount}`));
        if (unpaid.length) throw conflict('balance_due', `尾款未付清，不能发货：${unpaid.map((u) => `${u.orderNo} 还差 ¥${Number(u.due).toLocaleString()}`).join('；')}`);
      }

      // 申报价值 = 这批商品的订单售价合计（必须如实申报，不允许手改）
      const [{ v: declaredValue }] = await tx.select({ v: sql<number>`coalesce(sum(${orderItems.unitPrice} * ${orderItems.qty}), 0)::bigint`.mapWith(Number) })
        .from(orderItems).where(inArray(orderItems.id, [...new Set(ibs.map((x) => x.rec.orderItemId))]));
      const [s] = await tx.insert(shipments).values({
        shipmentNo: tempNo(), route: input.route, fromWarehouseId: w.id, carrier: input.carrier,
        trackingNo: input.trackingNo ?? null, exporterName: this.cfg.companyName,
        isExport: fromJapan, toWarehouseId: to?.id ?? null,
        exportDeclarationNo: fromJapan ? input.exportDeclarationNo ?? null : null, exportDocFiles: fromJapan ? input.exportDocFiles ?? [] : [],
        declaredValue, insured: input.insured ?? false,
      }).returning();
      const [shipment] = await tx.update(shipments).set({ shipmentNo: businessNo(to ? 'T' : 'S', s.id) }).where(eq(shipments.id, s.id)).returning();
      await tx.insert(shipmentItems).values(input.inboundIds.map((inboundId) => ({ shipmentId: s.id, inboundId })));
      for (const { rec } of ibs) {
        if (!to) await setItemStatus(tx, rec.orderItemId, 'shipped'); // 发往香港仓的仍算已入库
        if (fromJapan) await recomputeLedger(tx, rec.id);
      }
      return shipment;
    });
  }

  /** 香港仓收货：核对中转发货单到货 */
  async receiveTransfer(shipmentId: number, note?: string) {
    return this.db.transaction(async (tx) => {
      const [s] = await tx.select().from(shipments).where(eq(shipments.id, shipmentId));
      if (!s || !s.toWarehouseId) throw notFound('中转发货单', shipmentId);
      const [w] = await tx.select().from(warehouses).where(eq(warehouses.id, s.toWarehouseId));
      assertWarehouseAccess(w);
      if (s.receivedAt) throw conflict('already_received', '该中转单已收货');
      const [row] = await tx.update(shipments).set({ receivedAt: new Date(), receivedBy: contextUser()?.id ?? null })
        .where(and(eq(shipments.id, shipmentId), isNull(shipments.receivedAt))).returning();
      await audit(tx, 'shipment', shipmentId, 'received', { warehouse: w.code, note });
      return row;
    });
  }

  /** 发往某个仓、还没收货的中转单 */
  async inTransit(warehouseCode: string) {
    const w = await this.warehouse(this.db, warehouseCode);
    assertWarehouseAccess(w);
    return this.db.select({
      ...getTableColumns(shipments), fromWarehouse: warehouses.code,
      itemCount: sql<number>`(select count(*)::int from shipment_items si where si.shipment_id = ${shipments.id})`,
    }).from(shipments).innerJoin(warehouses, eq(warehouses.id, shipments.fromWarehouseId))
      .where(and(eq(shipments.toWarehouseId, w.id), isNull(shipments.receivedAt))).orderBy(asc(shipments.shippedAt));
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

  /**
   * 待发货。日本仓：已入库、质检通过、还没发出；香港仓：中转已到货、还没从香港发出（即香港仓库存）。
   * 仓库员工绑定了仓库时只看自己的仓。
   */
  async pendingShipment(warehouseCode?: string) {
    const bound = boundWarehouseId();
    const code = warehouseCode ?? (bound ? (await this.db.select().from(warehouses).where(eq(warehouses.id, bound)))[0]?.code : undefined);
    const w = code ? await this.warehouse(this.db, code) : undefined;
    if (w) assertWarehouseAccess(w);
    const cols = {
      inbound: inbounds, orderId: orderItems.orderId, orderNo: orders.orderNo, route: orders.route, customerName: customers.name,
      description: orderItems.description, warehouse: warehouses.code,
      balanceDue: sql<number>`case when ${orders.payMode} = 'deposit' then greatest(${orders.goodsAmount} - ${orders.paidJpy}, 0) else 0 end`.mapWith(Number),
    };
    const base = (q: ReturnType<typeof this.db.select<typeof cols>>) => q.from(inbounds)
      .innerJoin(purchaseRecords, eq(purchaseRecords.id, inbounds.purchaseRecordId))
      .innerJoin(orderItems, eq(orderItems.id, purchaseRecords.orderItemId))
      .innerJoin(orders, eq(orders.id, orderItems.orderId))
      .innerJoin(customers, eq(customers.id, orders.customerId));
    const notShippedFrom = (whId: SQL) => sql`not exists (select 1 from shipment_items si join shipments s on s.id = si.shipment_id where si.inbound_id = ${inbounds.id} and s.from_warehouse_id = ${whId})`;
    if (w && w.country !== 'JP') {
      // 香港仓库存：到货的中转单里、还没从这个仓发出
      return base(this.db.select(cols))
        .innerJoin(warehouses, eq(warehouses.id, sql`${w.id}`))
        .where(and(eq(orderItems.status, 'inbound'), notShippedFrom(sql`${w.id}`),
          sql`exists (select 1 from shipment_items si join shipments s on s.id = si.shipment_id where si.inbound_id = ${inbounds.id} and s.to_warehouse_id = ${w.id} and s.received_at is not null)`));
    }
    return base(this.db.select(cols))
      .innerJoin(warehouses, eq(warehouses.id, inbounds.warehouseId))
      .where(and(eq(inbounds.qcStatus, 'passed'), eq(orderItems.status, 'inbound'), eq(warehouses.country, 'JP'), notShippedFrom(sql`${inbounds.warehouseId}`),
        w ? eq(warehouses.id, w.id) : undefined));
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

  /** 发货单列表；missingDocs = 缺运单号，或日本出口缺出口许可书 */
  listShipments(f: { missingDocs?: boolean }) {
    return this.db.select({
      ...getTableColumns(shipments),
      fromWarehouse: sql<string>`(select code from warehouses w where w.id = ${shipments.fromWarehouseId})`,
      toWarehouse: sql<string | null>`(select code from warehouses w where w.id = ${shipments.toWarehouseId})`,
      itemCount: sql<number>`(select count(*)::int from shipment_items si where si.shipment_id = ${shipments.id})`,
    }).from(shipments)
      .where(f.missingDocs ? or(and(eq(shipments.isExport, true), isNull(shipments.exportDeclarationNo)), isNull(shipments.trackingNo)) : undefined)
      .orderBy(desc(shipments.id)).limit(300);
  }

  listWarehouses() {
    return this.db.select().from(warehouses).orderBy(asc(warehouses.id));
  }
}
