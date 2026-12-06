import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, getTableColumns, ilike, inArray, or, sql } from 'drizzle-orm';
import { audit } from '../../common/audit';
import { assertCustomerVisible, blank, byCustomerScope, canSeeProfit, scopedOwnerId } from '../../common/auth/scope';
import { APP_CONFIG, AppConfig } from '../../common/config';
import { DB } from '../../common/db.module';
import { businessNo, tempNo } from '../../common/util';
import { Db, DbOrTx } from '../../db/client';
import {
  afterSales, buyers, buyerTasks, customerAddresses, customers, inbounds, orderItems, orders, payments, purchaseChannels, purchaseRecords, refunds, shipments, taxLedger,
} from '../../db/schema';
import { conflict, DomainError, notFound } from '../../domain/errors';
import { consumptionTaxOf } from '../../domain/pricing';
import { OrderStatus } from '../../domain/status';
import { CatalogService } from '../catalog/catalog.service';
import { QuoteInput, QuoteService } from '../catalog/quote.service';
import { DispatchService } from '../dispatch/dispatch.service';
import { PartiesService } from '../parties/parties.service';
import { refreshOrderStatus, syncRefund } from '../workflow/workflow';

export interface CreateOrderInput {
  customerId: number;
  channel: string;
  currency?: string;
  payMode?: 'full' | 'credit' | 'deposit';
  depositAmount?: number; // 定金模式可指定定金，不填按 DEPOSIT_RATE
  route?: 'jp_direct' | 'cbec' | 'hk_transit';
  addressId?: number;
  remark?: string;
  placedBy?: number; // 商城子账号
  items: (Omit<QuoteInput, 'customerId'> & { qty: number; description?: string; demandId?: number })[];
}

export interface PaymentInput {
  method: string;
  currency: string;
  amount: number;
  amountJpy: number;
  purpose?: 'goods' | 'shipping';
  externalId?: string;
}

@Injectable()
export class OrdersService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(APP_CONFIG) private readonly cfg: AppConfig,
    private readonly quotes: QuoteService,
    private readonly catalog: CatalogService,
    private readonly parties: PartiesService,
    private readonly dispatch: DispatchService,
  ) {}

  /** 建单；传入 tx 时在调用方事务内执行（如需求单转订单） */
  async create(input: CreateOrderInput, outerTx?: DbOrTx) {
    if (!input.items.length) throw new DomainError('empty_order', '订单至少需要一件商品');
    const run = <T>(fn: (tx: DbOrTx) => Promise<T>) => (outerTx ? fn(outerTx) : this.db.transaction(fn));
    return run(async (tx) => {
      const [c] = await tx.select().from(customers).where(eq(customers.id, input.customerId));
      if (!c) throw notFound('客户', input.customerId);
      assertCustomerVisible(c);
      const payMode = input.payMode ?? 'full';
      if (payMode === 'credit' && c.type !== 'wholesale') throw new DomainError('credit_not_allowed', '只有同行客户可以使用授信');
      if (input.addressId) {
        const [a] = await tx.select().from(customerAddresses).where(eq(customerAddresses.id, input.addressId));
        if (!a || a.customerId !== c.id) throw new DomainError('invalid_address', '收货地址不属于该客户');
      }
      const quoted = [];
      for (const it of input.items) {
        const q = await this.quotes.quote({ ...it, customerId: c.id }, tx);
        quoted.push({ ...q, qty: it.qty, description: it.description ?? q.description, demandId: it.demandId ?? null });
      }
      const goodsAmount = quoted.reduce((s, q) => s + q.unitPrice * q.qty, 0);
      const currency = (input.currency ?? c.currency).toUpperCase();
      const fx = await this.catalog.latestFx(currency, tx);
      const fxRate = fx ? Math.round(fx.jpyPerUnit * (1 - fx.markup) * 1e6) / 1e6 : null; // 客户汇率 = 牌价 × (1 − 加点)
      const needsReview = quoted.some((q) => q.marginWarning);
      let depositAmount = 0;
      if (payMode === 'deposit') {
        depositAmount = input.depositAmount ?? Math.round(goodsAmount * this.cfg.depositRate);
        if (depositAmount <= 0 || depositAmount >= goodsAmount) throw new DomainError('invalid_deposit', '定金需大于 0 且小于商品总额');
      } else if (input.depositAmount !== undefined) throw new DomainError('invalid_deposit', '只有定金付款方式才能设置定金');

      const [o] = await tx.insert(orders).values({
        orderNo: tempNo(), customerId: c.id, channel: input.channel, currency, fxRate, goodsAmount, payMode, depositAmount,
        route: input.route ?? null, addressId: input.addressId ?? null, remark: input.remark ?? null, placedBy: input.placedBy ?? null,
        needsReview, status: needsReview ? 'quoting' : 'pending_payment',
      }).returning();
      await tx.update(orders).set({ orderNo: businessNo(c.type === 'wholesale' ? 'W' : 'R', o.id) }).where(eq(orders.id, o.id));
      await tx.insert(orderItems).values(quoted.map((q) => ({
        orderId: o.id, skuId: q.skuId, brandId: q.brandId, demandId: q.demandId, description: q.description, qty: q.qty,
        listPrice: q.listPrice, priceFactor: q.priceFactor, unitPrice: q.unitPrice, procurement: q.procurement,
        estMargin: q.margin.marginRate, marginWarning: q.marginWarning,
      })));
      return this.get(o.id, tx);
    });
  }

  /** 订单列表：带客户名称、件数和首件商品，供后台列表显示 */
  list(f: { status?: OrderStatus; customerId?: number; q?: string }) {
    return this.db.select({
      id: orders.id, orderNo: orders.orderNo, status: orders.status, customerId: orders.customerId,
      customerName: customers.name, customerType: customers.type, channel: orders.channel, currency: orders.currency,
      goodsAmount: orders.goodsAmount, shippingFee: orders.shippingFee, paidJpy: orders.paidJpy, payMode: orders.payMode,
      route: orders.route, needsReview: orders.needsReview, createdAt: orders.createdAt,
      itemCount: sql<number>`(select coalesce(sum(qty), 0)::int from order_items oi where oi.order_id = ${orders.id} and oi.status <> 'cancelled')`,
      firstItem: sql<string | null>`(select description from order_items oi where oi.order_id = ${orders.id} order by oi.id limit 1)`,
    }).from(orders).innerJoin(customers, eq(customers.id, orders.customerId)).where(and(
      f.status ? eq(orders.status, f.status) : undefined,
      f.customerId ? eq(orders.customerId, f.customerId) : undefined,
      byCustomerScope(orders.customerId),
      f.q ? or(ilike(orders.orderNo, `%${f.q}%`), ilike(customers.name, `%${f.q}%`)) : undefined,
    )).orderBy(desc(orders.id)).limit(500);
  }

  async get(id: number, db: DbOrTx = this.db) {
    const [o] = await db.select().from(orders).where(eq(orders.id, id));
    if (!o) throw notFound('订单', id);
    const items = await db.select().from(orderItems).where(eq(orderItems.orderId, id));
    const itemIds = items.map((i) => i.id);
    const pays = await db.select().from(payments).where(eq(payments.orderId, id));
    const tasks = itemIds.length ? await db.select({
      ...getTableColumns(buyerTasks), buyerName: buyers.name, channelName: purchaseChannels.name,
    }).from(buyerTasks).leftJoin(buyers, eq(buyers.id, buyerTasks.buyerId)).leftJoin(purchaseChannels, eq(purchaseChannels.id, buyerTasks.channelId))
      .where(inArray(buyerTasks.orderItemId, itemIds)).orderBy(buyerTasks.id) : [];
    const records = itemIds.length ? await db.select().from(purchaseRecords).where(inArray(purchaseRecords.orderItemId, itemIds)) : [];
    const [customer] = await db.select({ id: customers.id, name: customers.name, type: customers.type, level: customers.level, ownerId: customers.ownerId })
      .from(customers).where(eq(customers.id, o.customerId));
    assertCustomerVisible(customer);
    const taxChain = await this.taxChain(db, records.map((r) => r.id));
    const refundRows = await db.select().from(refunds).where(eq(refunds.orderId, id)).orderBy(refunds.id);
    const cases = await db.select().from(afterSales).where(eq(afterSales.orderId, id)).orderBy(afterSales.id);
    const full = { ...o, customer, quoteAmount: this.toQuote(o.goodsAmount, o.fxRate), items, payments: pays, tasks, purchaseRecords: records, taxChain, refunds: refundRows, afterSales: cases };
    const afterSaleRefund = cases.filter((c) => c.status === 'resolved').reduce((s, c) => s + (c.refundAmount ?? 0), 0);
    if (canSeeProfit()) return { ...full, profit: this.profit(items, records, afterSaleRefund) };
    // 客服 / 客户经理 / 仓库：不显示采购成本、渠道、利润
    return {
      ...full, profit: null,
      items: items.map((i) => blank(i, ['estMargin'])),
      tasks: tasks.map((t) => blank(t, ['budget', 'commission', 'channelName', 'channelId'])),
      purchaseRecords: records.map((r) => blank(r, ['paidAmount', 'consumptionTax', 'channelId'])),
      taxChain: taxChain.map((r) => blank(r, ['paidAmount', 'taxAmount'])),
    };
  }

  /** 客服 / 客户经理只能操作自己负责（或公共池）客户的订单 */
  async assertVisible(orderId: number) {
    if (scopedOwnerId() === null) return;
    const [r] = await this.db.select({ ownerId: customers.ownerId }).from(orders)
      .innerJoin(customers, eq(customers.id, orders.customerId)).where(eq(orders.id, orderId));
    if (!r) throw notFound('订单', orderId);
    assertCustomerVisible(r);
  }

  async assertItemVisible(itemId: number) {
    if (scopedOwnerId() === null) return;
    const [r] = await this.db.select({ orderId: orderItems.orderId }).from(orderItems).where(eq(orderItems.id, itemId));
    if (!r) throw notFound('订单商品', itemId);
    await this.assertVisible(r.orderId);
  }

  /** 退税单据链：每张凭证对应的入库、发货、台账状态 */
  private async taxChain(db: DbOrTx, recordIds: number[]) {
    if (!recordIds.length) return [];
    return db.select({
      purchaseRecordId: purchaseRecords.id, orderItemId: purchaseRecords.orderItemId, invoiceRegNo: purchaseRecords.invoiceRegNo,
      verified: purchaseRecords.verified, flags: purchaseRecords.flags, paidAmount: purchaseRecords.paidAmount,
      inboundId: inbounds.id, barcode: inbounds.barcode, qcStatus: inbounds.qcStatus, photos: inbounds.photos,
      shipmentId: shipments.id, shipmentNo: shipments.shipmentNo, exportDeclarationNo: shipments.exportDeclarationNo,
      trackingNo: shipments.trackingNo, ledgerStatus: taxLedger.status, missingDocs: taxLedger.missingDocs,
      taxAmount: taxLedger.taxAmount, period: taxLedger.period,
    }).from(purchaseRecords)
      .leftJoin(inbounds, eq(inbounds.purchaseRecordId, purchaseRecords.id))
      .leftJoin(taxLedger, eq(taxLedger.purchaseRecordId, purchaseRecords.id))
      .leftJoin(shipments, eq(shipments.id, taxLedger.shipmentId))
      .where(inArray(purchaseRecords.id, recordIds)).orderBy(purchaseRecords.id);
  }

  private toQuote(jpy: number, fxRate: number | null) {
    return fxRate ? Math.round((jpy / fxRate) * 100) / 100 : jpy;
  }

  /** 预估利润（下单时）与实际利润（按已核验凭证：实付 − 退税） */
  private profit(items: (typeof orderItems.$inferSelect)[], records: (typeof purchaseRecords.$inferSelect)[], afterSaleRefund = 0) {
    const live = items.filter((i) => i.status !== 'cancelled');
    const revenue = live.reduce((s, i) => s + i.unitPrice * i.qty, 0) - afterSaleRefund;
    const estimated = Math.round(live.reduce((s, i) => s + (i.estMargin ?? 0) * i.unitPrice * i.qty, 0));
    const verified = records.filter((r) => r.verified && !r.flags.includes('returned_to_store')); // 退回门店的不算成本
    const boughtIds = new Set(verified.map((r) => r.orderItemId));
    const boughtRevenue = live.filter((i) => boughtIds.has(i.id)).reduce((s, i) => s + i.unitPrice * i.qty, 0) - afterSaleRefund;
    const paid = verified.reduce((s, r) => s + r.paidAmount, 0);
    const refund = verified.reduce((s, r) => s + consumptionTaxOf(r.paidAmount), 0);
    return {
      revenue, estimatedProfit: estimated,
      purchased: { revenue: boughtRevenue, purchasePaid: paid, taxRefund: refund, grossProfit: boughtRevenue - (paid - refund) },
    };
  }

  /** 利润低于下限的订单，需审核后才能收款 */
  async approve(id: number, note?: string) {
    return this.db.transaction(async (tx) => {
      const o = await this.lock(tx, id);
      if (o.status !== 'quoting') throw conflict('invalid_status', '只有待审核的订单可以审核');
      await tx.update(orders).set({ status: 'pending_payment', updatedAt: new Date() }).where(eq(orders.id, id));
      await audit(tx, 'order', id, 'approved', { note });
      return this.get(id, tx);
    });
  }

  async addPayment(id: number, p: PaymentInput) {
    return this.db.transaction(async (tx) => {
      const o = await this.lock(tx, id);
      const purpose = p.purpose ?? 'goods';
      // 定金单：开始采购后还可以继续收尾款，直到付清
      const balanceOpen = o.payMode === 'deposit' && ['paid', 'purchasing', 'purchased', 'inbound'].includes(o.status) && o.paidJpy < o.goodsAmount;
      if (purpose === 'goods' && o.status !== 'pending_payment' && !balanceOpen) throw conflict('invalid_status', '订单当前不在待付款状态');
      if (o.status === 'cancelled') throw conflict('invalid_status', '订单已取消');
      await tx.insert(payments).values({ ...p, purpose, amount: p.amount.toFixed(2), orderId: id });
      if (purpose === 'goods') {
        const paidJpy = o.paidJpy + p.amountJpy;
        await tx.update(orders).set({ paidJpy, updatedAt: new Date() }).where(eq(orders.id, id));
        const threshold = o.payMode === 'deposit' ? o.depositAmount : o.goodsAmount;
        if (o.status === 'pending_payment' && paidJpy >= threshold) await this.markPaid(tx, id);
      }
      return this.get(id, tx);
    });
  }

  /** 同行授信下单：检查可用额度后直接进入采购 */
  async confirmCredit(id: number) {
    return this.db.transaction(async (tx) => {
      const o = await this.lock(tx, id);
      if (o.payMode !== 'credit') throw new DomainError('not_credit_order', '该订单不是授信订单');
      if (o.status !== 'pending_payment') throw conflict('invalid_status', '订单当前不在待付款状态');
      const usage = await this.parties.creditUsage(o.customerId, tx);
      if (usage.available < o.goodsAmount - o.paidJpy) {
        throw new DomainError('credit_exceeded', `授信额度不足：可用 ¥${usage.available}，本单需 ¥${o.goodsAmount - o.paidJpy}`);
      }
      await this.markPaid(tx, id);
      await audit(tx, 'order', id, 'credit_confirmed', usage);
      return this.get(id, tx);
    });
  }

  private async markPaid(tx: DbOrTx, id: number) {
    await tx.update(orders).set({ status: 'paid', updatedAt: new Date() }).where(eq(orders.id, id));
    await this.dispatch.startProcurement(tx, id);
  }

  /** 取消整单：仅限尚未开始采购前；已收款的返回应退金额，由财务退款 */
  async cancel(id: number, reason: string) {
    return this.db.transaction(async (tx) => {
      const o = await this.lock(tx, id);
      if (!['quoting', 'pending_payment'].includes(o.status)) throw conflict('invalid_status', '订单已开始采购，请逐件取消');
      await tx.update(orders).set({ status: 'cancelled', updatedAt: new Date() }).where(eq(orders.id, id));
      await tx.update(orderItems).set({ status: 'cancelled' }).where(eq(orderItems.orderId, id));
      const refund = await syncRefund(tx, id, 'order_cancel', `取消订单：${reason}`);
      await audit(tx, 'order', id, 'cancelled', { reason, refund: refund?.amount ?? 0 });
      return { refund };
    });
  }

  /** 取消单件（如买不到）：只允许未买到的明细 */
  async cancelItem(itemId: number, reason: string) {
    return this.db.transaction(async (tx) => {
      const [item] = await tx.select().from(orderItems).where(eq(orderItems.id, itemId));
      if (!item) throw notFound('订单明细', itemId);
      if (!['pending', 'purchasing'].includes(item.status)) throw conflict('invalid_status', '已买到的商品不能取消');
      const active = await tx.select().from(buyerTasks).where(and(eq(buyerTasks.orderItemId, itemId),
        inArray(buyerTasks.status, ['accepted', 'arrived', 'paid_unverified', 'verified'])));
      if (active.length) throw conflict('task_active', `买手任务 ${active[0].taskNo} 进行中，不能取消`);
      await tx.update(buyerTasks).set({ status: 'cancelled' })
        .where(and(eq(buyerTasks.orderItemId, itemId), eq(buyerTasks.status, 'waiting_dispatch')));
      await tx.update(orderItems).set({ status: 'cancelled' }).where(eq(orderItems.id, itemId));
      const amountReduced = item.unitPrice * item.qty;
      // 应收商品金额同步减少（授信占用、对账单都以此为准）；已付超出部分生成待退款单，由财务退款
      await tx.update(orders).set({ goodsAmount: sql`${orders.goodsAmount} - ${amountReduced}`, updatedAt: new Date() }).where(eq(orders.id, item.orderId));
      const status = await refreshOrderStatus(tx, item.orderId);
      const refund = await syncRefund(tx, item.orderId, 'item_cancel', `取消：${item.description}（${reason}）`);
      await audit(tx, 'order_item', itemId, 'cancelled', { reason, amountReduced, refund: refund?.amount ?? 0 });
      return { orderStatus: status, amountReduced, refund };
    });
  }

  async setShippingFee(id: number, fee: number) {
    const [o] = await this.db.update(orders).set({ shippingFee: fee, updatedAt: new Date() }).where(eq(orders.id, id)).returning();
    if (!o) throw notFound('订单', id);
    return o;
  }

  async markDelivered(id: number) { return this.advance(id, 'shipped', 'delivered'); }
  async complete(id: number) { return this.advance(id, 'delivered', 'completed'); }

  private async advance(id: number, from: OrderStatus, to: OrderStatus) {
    return this.db.transaction(async (tx) => {
      const o = await this.lock(tx, id);
      if (o.status !== from) throw conflict('invalid_status', `订单需为 ${from} 状态`);
      await tx.update(orders).set({ status: to, updatedAt: new Date() }).where(eq(orders.id, id));
      return this.get(id, tx);
    });
  }

  private async lock(tx: DbOrTx, id: number) {
    const [o] = await tx.select().from(orders).where(eq(orders.id, id)).for('update');
    if (!o) throw notFound('订单', id);
    return o;
  }
}
