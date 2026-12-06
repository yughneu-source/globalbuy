import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, ilike, inArray, or, sql, SQL } from 'drizzle-orm';
import { DB } from '../../common/db.module';
import { todayJst } from '../../common/util';
import { Db } from '../../db/client';
import {
  brands, categories, customerAddresses, customers, demandRequests, inbounds, orderItems, orders, payments, priceRules, products,
  purchaseRecords, shipmentItems, shipments, skus, portalUsers } from '../../db/schema';
import { DomainError, notFound } from '../../domain/errors';
import { resolvePriceRule, unitPrice } from '../../domain/pricing';
import { DemandsService } from '../demands/demands.service';
import { OrdersService } from '../orders/orders.service';
import { PartiesService } from '../parties/parties.service';
import { SettlementsService } from '../settlements/settlements.service';

export interface ShopProductFilter {
  brandId?: number; categoryId?: number; tag?: string; q?: string; minPrice?: number; maxPrice?: number;
  sort?: 'new' | 'price_asc' | 'price_desc'; page?: number; pageSize?: number;
}
export interface ShopOrderInput {
  items: { skuId: number; qty: number }[]; addressId?: number; route?: 'jp_direct' | 'cbec' | 'hk_transit';
  payMode?: 'full' | 'credit'; remark?: string;
}
type Route = ShopOrderInput['route'];

/** 商城可见的款式：已上架、款式和品牌都启用 */
const VISIBLE = and(eq(products.listed, true), eq(products.active, true), eq(brands.active, true));
const minList = sql<number | null>`(select min(s.list_price) from skus s where s.product_id = ${products.id} and s.list_price > 0)`;
const maxList = sql<number | null>`(select max(s.list_price) from skus s where s.product_id = ${products.id} and s.list_price > 0)`;
/** 单表查询时 Drizzle 不带表名前缀，子查询里要写全 */
const ORDER_ID = sql.raw('"orders"."id"');
const toNum = (v: unknown) => (v === null || v === undefined ? null : Number(v));

const cardColumns = {
  id: products.id, name: products.name, nameZh: products.nameZh, series: products.series, brandId: products.brandId, brandName: brands.nameZh,
  brandNameEn: brands.nameEn, image: sql<string | null>`${products.images}[1]`, tags: products.tags,
  procurement: sql<'A' | 'B' | 'C'>`coalesce(${products.procurement}, ${brands.defaultProcurement})`,
  listPriceMin: minList.mapWith(toNum), listPriceMax: maxList.mapWith(toNum), listedAt: products.listedAt,
};

/**
 * 同行商城（客户自己登录使用）。
 * 只返回客户该看到的内容：官网价和按客户类型 / 等级算出的供货价；不返回渠道折扣、利润、买手等内部信息。
 */
@Injectable()
export class ShopService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly orders: OrdersService,
    private readonly parties: PartiesService,
    private readonly demands: DemandsService,
    private readonly settlements: SettlementsService,
  ) {}

  // ---------- 价格 ----------

  private async customer(id: number) {
    const [c] = await this.db.select().from(customers).where(eq(customers.id, id));
    if (!c) throw notFound('客户', id);
    return c;
  }

  /** 按客户类型 / 等级取报价规则，返回算价函数；没有规则时返回 null（需询价） */
  private async pricer(customerId: number) {
    const c = await this.customer(customerId);
    const rules = await this.db.select().from(priceRules).where(eq(priceRules.customerType, c.type));
    const today = todayJst();
    return (brandId: number, productId: number | null, skuId: number | null, listPrice: number | null) => {
      const rule = resolvePriceRule(rules, { brandId, productId, skuId, customerType: c.type, customerLevel: c.level, today });
      if (!rule) return null;
      return { factor: rule.priceFactor, price: listPrice ? unitPrice(listPrice, rule.priceFactor, rule.scarcityPremium) : null };
    };
  }

  /** 给商品卡片补上客户价格区间（按每个规格分别算价再取最小 / 最大） */
  private async withPrices<T extends { id: number; brandId: number; procurement: 'A' | 'B' | 'C' }>(customerId: number, rows: T[]) {
    if (!rows.length) return [];
    const price = await this.pricer(customerId);
    const skuRows = await this.db.select({ id: skus.id, productId: skus.productId, listPrice: skus.listPrice })
      .from(skus).where(inArray(skus.productId, rows.map((r) => r.id)));
    return rows.map(({ procurement, ...r }) => {
      const prices = skuRows.filter((s) => s.productId === r.id && s.listPrice)
        .map((s) => price(r.brandId, r.id, s.id, s.listPrice)?.price).filter((p): p is number => typeof p === 'number');
      return {
        ...r, skuCount: skuRows.filter((s) => s.productId === r.id).length,
        priceMin: prices.length ? Math.min(...prices) : null, priceMax: prices.length ? Math.max(...prices) : null,
        factor: price(r.brandId, r.id, null, null)?.factor ?? null,
        needsConfirm: procurement === 'C',   // 配货款：下单后需客服确认能否买到
      };
    });
  }

  // ---------- 浏览 ----------

  async home(customerId: number) {
    const [cats, brandList, hot, fresh] = await Promise.all([
      this.categories(), this.brands(customerId),
      this.db.select(cardColumns).from(products).innerJoin(brands, eq(brands.id, products.brandId))
        .where(and(VISIBLE, sql`'hot' = any(${products.tags})`)).orderBy(desc(products.listedAt)).limit(10),
      this.db.select(cardColumns).from(products).innerJoin(brands, eq(brands.id, products.brandId))
        .where(VISIBLE).orderBy(desc(products.listedAt), desc(products.id)).limit(10),
    ]);
    return { categories: cats, brands: brandList, hot: await this.withPrices(customerId, hot), fresh: await this.withPrices(customerId, fresh) };
  }

  /** 启用的分类树，带已上架款式数 */
  async categories() {
    const rows = await this.db.select().from(categories).where(eq(categories.active, true)).orderBy(asc(categories.sort), asc(categories.id));
    const counts = await this.db.select({ categoryId: products.categoryId, n: sql<number>`count(*)::int` }).from(products)
      .innerJoin(brands, eq(brands.id, products.brandId)).where(VISIBLE).groupBy(products.categoryId);
    const n = new Map(counts.map((c) => [c.categoryId, c.n]));
    return rows.filter((c) => c.parentId === null).map((t) => {
      const children = rows.filter((c) => c.parentId === t.id).map((c) => ({ id: c.id, name: c.name, count: n.get(c.id) ?? 0 }));
      return { id: t.id, name: t.name, count: children.reduce((s, c) => s + c.count, 0), children };
    });
  }

  /** 有上架商品的品牌，带款式数和该客户的品牌供货折扣 */
  async brands(customerId: number) {
    const price = await this.pricer(customerId);
    const rows = await this.db.select({
      id: brands.id, code: brands.code, nameZh: brands.nameZh, nameEn: brands.nameEn, category: brands.category,
      count: sql<number>`count(*)::int`,
    }).from(products).innerJoin(brands, eq(brands.id, products.brandId)).where(VISIBLE).groupBy(brands.id).orderBy(asc(brands.nameEn));
    return rows.map((b) => ({ ...b, factor: price(b.id, null, null, null)?.factor ?? null }));
  }

  async listProducts(customerId: number, f: ShopProductFilter) {
    const pageSize = Math.min(Math.max(f.pageSize ?? 24, 1), 60);
    const page = Math.max(f.page ?? 1, 1);
    const conds: (SQL | undefined)[] = [
      VISIBLE,
      f.brandId ? eq(products.brandId, f.brandId) : undefined,
      f.categoryId ? sql`${products.categoryId} in (select id from categories where active and (id = ${f.categoryId} or parent_id = ${f.categoryId}))` : undefined,
      f.tag ? sql`${f.tag} = any(${products.tags})` : undefined,
      f.q ? or(ilike(products.name, `%${f.q}%`), ilike(products.nameZh, `%${f.q}%`), ilike(products.modelNo, `%${f.q}%`), ilike(products.series, `%${f.q}%`),
        ilike(brands.nameZh, `%${f.q}%`), ilike(brands.nameEn, `%${f.q}%`)) : undefined,
      f.minPrice ? sql`${maxList} >= ${f.minPrice}` : undefined,
      f.maxPrice ? sql`${minList} <= ${f.maxPrice}` : undefined,
    ];
    const where = and(...conds);
    const order = f.sort === 'price_asc' ? [sql`${minList} asc nulls last`, desc(products.id)]
      : f.sort === 'price_desc' ? [sql`${minList} desc nulls last`, desc(products.id)]
        : [sql`${products.listedAt} desc nulls last`, desc(products.id)];
    const [{ total }] = await this.db.select({ total: sql<number>`count(*)::int` }).from(products)
      .innerJoin(brands, eq(brands.id, products.brandId)).where(where);
    const rows = await this.db.select(cardColumns).from(products).innerJoin(brands, eq(brands.id, products.brandId))
      .where(where).orderBy(...order).limit(pageSize).offset((page - 1) * pageSize);
    return { rows: await this.withPrices(customerId, rows), total, page, pageSize };
  }

  async getProduct(customerId: number, id: number) {
    const [p] = await this.db.select({
      product: products, brandName: brands.nameZh, brandNameEn: brands.nameEn, logisticsNote: brands.logisticsNote,
      defaultProcurement: brands.defaultProcurement, categoryName: categories.name, categoryParentId: categories.parentId,
    }).from(products).innerJoin(brands, eq(brands.id, products.brandId)).leftJoin(categories, eq(categories.id, products.categoryId))
      .where(and(eq(products.id, id), VISIBLE));
    if (!p) throw notFound('商品', id);
    const [parent] = p.categoryParentId ? await this.db.select({ id: categories.id, name: categories.name }).from(categories).where(eq(categories.id, p.categoryParentId)) : [];
    const price = await this.pricer(customerId);
    const skuRows = await this.db.select().from(skus).where(eq(skus.productId, id)).orderBy(asc(skus.id));
    const x = p.product;
    return {
      id: x.id, name: x.name, nameZh: x.nameZh, series: x.series, modelNo: x.modelNo, material: x.material, description: x.description, images: x.images,
      tags: x.tags, sourceUrl: x.sourceUrl, brandId: x.brandId, brandName: p.brandName, brandNameEn: p.brandNameEn,
      logisticsNote: p.logisticsNote, needsConfirm: (x.procurement ?? p.defaultProcurement) === 'C',
      category: x.categoryId ? { id: x.categoryId, name: p.categoryName, parent: parent ?? null } : null,
      factor: price(x.brandId, x.id, null, null)?.factor ?? null,
      skus: skuRows.map((s) => ({
        id: s.id, color: s.color, size: s.size, skuCode: s.skuCode, listPrice: s.listPrice, stockStatus: s.stockStatus,
        price: price(x.brandId, x.id, s.id, s.listPrice)?.price ?? null,
      })),
    };
  }

  // ---------- 账户 ----------

  async me(customerId: number, user?: { id: number; name: string; role: string }) {
    const c = await this.parties.getCustomer(customerId);
    const account = c.portalUsers.find((u) => u.id === user?.id);
    return {
      id: c.id, name: c.name, companyName: c.companyName, type: c.type, level: c.level, phone: c.phone, email: account?.email ?? null,
      user: account ? { id: account.id, name: account.name, email: account.email, role: account.role } : null,
      currency: c.currency, deposit: c.deposit, addresses: c.addresses, credit: await this.parties.creditUsage(customerId),
    };
  }

  addAddress(customerId: number, a: Omit<typeof customerAddresses.$inferInsert, 'customerId'>) {
    return this.parties.addAddress(customerId, a);
  }

  // ---------- 订单 ----------

  /**
   * 商城下单：价格一律由系统按报价规则计算（客户不能传价格）。
   * 授信客户在额度内直接进入采购；额度不够或利润需审核的订单停在待付款 / 待确认，由客户经理跟进。
   */
  async createOrder(customerId: number, input: ShopOrderInput, placedBy?: number) {
    const c = await this.customer(customerId);
    const merged = new Map<number, number>();
    for (const it of input.items) merged.set(it.skuId, (merged.get(it.skuId) ?? 0) + it.qty);
    const ids = [...merged.keys()];
    const rows = await this.db.select({ sku: skus, product: products }).from(skus)
      .innerJoin(products, eq(products.id, skus.productId)).innerJoin(brands, eq(brands.id, products.brandId))
      .where(and(inArray(skus.id, ids), VISIBLE));
    const price = await this.pricer(customerId);
    for (const id of ids) {
      const r = rows.find((x) => x.sku.id === id);
      if (!r) throw new DomainError('item_unavailable', '购物车里有商品已下架，请刷新后重试');
      const label = [r.product.nameZh ?? r.product.name, r.sku.color, r.sku.size].filter(Boolean).join(' · ');
      if (!r.sku.listPrice || !price(r.product.brandId, r.product.id, r.sku.id, r.sku.listPrice)?.price) {
        throw new DomainError('needs_inquiry', `"${label}"暂无报价，请先提交询价`);
      }
      if (merged.get(id)! > 99) throw new DomainError('qty_too_large', `"${label}"单次最多下 99 件，大批量请联系客户经理`);
    }
    const payMode = input.payMode ?? (c.type === 'wholesale' && c.creditLimit > 0 ? 'credit' : 'full');
    const order = await this.orders.create({
      customerId, channel: 'wholesale_portal', payMode, route: input.route, addressId: input.addressId, remark: input.remark, placedBy,
      items: ids.map((skuId) => ({ skuId, qty: merged.get(skuId)! })),
    });
    return this.afterCreate(customerId, order.id, order.status, payMode);
  }

  /** 授信订单：额度够就自动确认并开始采购 */
  private async afterCreate(customerId: number, orderId: number, status: string, payMode: string) {
    let notice: string | null = null;
    if (status === 'quoting') notice = '订单已提交，客户经理确认后会通知你';
    else if (payMode === 'credit') {
      try {
        await this.orders.confirmCredit(orderId);
        notice = '已使用授信额度，订单开始采购';
      } catch (e) {
        if (!(e instanceof DomainError) || e.code !== 'credit_exceeded') throw e;
        notice = '授信额度不足，订单已保存为待付款，请联系客户经理或先结清对账单';
      }
    } else notice = '订单已提交，请按客户经理提供的方式付款，到账后开始采购';
    return { ...(await this.getOrder(customerId, orderId)), notice };
  }

  listOrders(customerId: number, status?: string) {
    return this.db.select({
      id: orders.id, orderNo: orders.orderNo, status: orders.status, goodsAmount: orders.goodsAmount, shippingFee: orders.shippingFee,
      paidJpy: orders.paidJpy, payMode: orders.payMode, createdAt: orders.createdAt,
      itemCount: sql<number>`(select coalesce(sum(qty), 0)::int from order_items oi where oi.order_id = ${ORDER_ID} and oi.status <> 'cancelled')`,
      firstItem: sql<string | null>`(select description from order_items oi where oi.order_id = ${ORDER_ID} order by oi.id limit 1)`,
      image: sql<string | null>`(select p.images[1] from order_items oi join skus s on s.id = oi.sku_id join products p on p.id = s.product_id where oi.order_id = ${ORDER_ID} order by oi.id limit 1)`,
    }).from(orders).where(and(eq(orders.customerId, customerId), status ? sql`${orders.status} = ${status}` : undefined))
      .orderBy(desc(orders.id)).limit(200);
  }

  async getOrder(customerId: number, id: number) {
    const [o] = await this.db.select().from(orders).where(and(eq(orders.id, id), eq(orders.customerId, customerId)));
    if (!o) throw notFound('订单', id);
    const items = await this.db.select({
      id: orderItems.id, description: orderItems.description, qty: orderItems.qty, listPrice: orderItems.listPrice,
      unitPrice: orderItems.unitPrice, status: orderItems.status, brandName: brands.nameZh, productId: skus.productId,
      image: sql<string | null>`${products.images}[1]`,
    }).from(orderItems).innerJoin(brands, eq(brands.id, orderItems.brandId)).leftJoin(skus, eq(skus.id, orderItems.skuId))
      .leftJoin(products, eq(products.id, skus.productId)).where(eq(orderItems.orderId, id)).orderBy(asc(orderItems.id));
    const pays = await this.db.select({ id: payments.id, method: payments.method, amountJpy: payments.amountJpy, purpose: payments.purpose, paidAt: payments.paidAt })
      .from(payments).where(eq(payments.orderId, id)).orderBy(asc(payments.id));
    const ships = await this.db.selectDistinct({
      id: shipments.id, shipmentNo: shipments.shipmentNo, route: shipments.route, carrier: shipments.carrier,
      trackingNo: shipments.trackingNo, shippedAt: shipments.shippedAt, deliveredAt: shipments.deliveredAt,
    }).from(shipments).innerJoin(shipmentItems, eq(shipmentItems.shipmentId, shipments.id))
      .innerJoin(inbounds, eq(inbounds.id, shipmentItems.inboundId))
      .innerJoin(purchaseRecords, eq(purchaseRecords.id, inbounds.purchaseRecordId))
      .innerJoin(orderItems, eq(orderItems.id, purchaseRecords.orderItemId)).where(eq(orderItems.orderId, id));
    const [address] = o.addressId ? await this.db.select().from(customerAddresses).where(eq(customerAddresses.id, o.addressId)) : [];
    const [placer] = o.placedBy ? await this.db.select({ name: portalUsers.name }).from(portalUsers).where(eq(portalUsers.id, o.placedBy)) : [];
    return {
      placedByName: placer?.name ?? null,
      id: o.id, orderNo: o.orderNo, status: o.status, goodsAmount: o.goodsAmount, shippingFee: o.shippingFee, paidJpy: o.paidJpy,
      shippingPaidJpy: o.shippingPaidJpy, payMode: o.payMode, route: o.route, remark: o.remark, createdAt: o.createdAt,
      address: address ?? null, items, payments: pays, shipments: ships,
    };
  }

  async cancelOrder(customerId: number, id: number) {
    await this.getOrder(customerId, id);
    await this.orders.cancel(id, '客户在商城取消');
    return this.getOrder(customerId, id);
  }

  // ---------- 对账单 ----------

  listStatements(customerId: number) {
    return this.settlements.list({ kind: 'wholesale_statement', customerId })
      .then((rows) => rows.filter((s) => s.status !== 'draft').map(({ createdBy: _c, confirmedBy: _b, note: _n, buyerId: _i, partyName: _p, ...s }) => s));
  }

  async getStatement(customerId: number, id: number) {
    const s = await this.settlements.get(id);
    if (s.kind !== 'wholesale_statement' || s.customerId !== customerId || s.status === 'draft') throw notFound('对账单', id);
    const { createdBy: _c, confirmedBy: _b, note: _n, buyerId: _i, ...rest } = s;
    return {
      ...rest,
      lines: s.lines.map((l) => ({ id: l.id, lineType: l.lineType, orderId: l.orderId, description: l.description, amount: l.amount })),
      payments: s.payments.map((p) => ({ id: p.id, amount: p.amount, method: p.method, reference: p.reference, paidAt: p.paidAt })),
    };
  }

  // ---------- 询价（发图找货） ----------

  createDemand(customerId: number, d: { description: string; brandId?: number; images?: string[]; links?: string[]; qty?: number; maxPrice?: number }) {
    return this.demands.create({ ...d, customerId }).then((row) => this.demandView(row));
  }

  listDemands(customerId: number) {
    return this.db.select({
      id: demandRequests.id, requestNo: demandRequests.requestNo, description: demandRequests.description, brandName: brands.nameZh,
      images: demandRequests.images, links: demandRequests.links, qty: demandRequests.qty, maxPrice: demandRequests.maxPrice,
      status: demandRequests.status, listPrice: demandRequests.listPrice, unitPrice: demandRequests.unitPrice,
      quoteNote: demandRequests.quoteNote, quotedAt: demandRequests.quotedAt, orderId: demandRequests.orderId, createdAt: demandRequests.createdAt,
    }).from(demandRequests).leftJoin(brands, eq(brands.id, demandRequests.brandId))
      .where(eq(demandRequests.customerId, customerId)).orderBy(desc(demandRequests.id)).limit(200);
  }

  /** 接受报价 → 生成订单 */
  async acceptDemand(customerId: number, id: number, opts: { addressId?: number; route?: Route; payMode?: 'full' | 'credit' }) {
    const c = await this.customer(customerId);
    const payMode = opts.payMode ?? (c.type === 'wholesale' && c.creditLimit > 0 ? 'credit' : 'full');
    const order = await this.demands.convert(id, { ...opts, payMode }, { channel: 'wholesale_portal', customerId });
    return this.afterCreate(customerId, order.id, order.status, payMode);
  }

  private demandView(d: typeof demandRequests.$inferSelect) {
    return { id: d.id, requestNo: d.requestNo, description: d.description, qty: d.qty, maxPrice: d.maxPrice, status: d.status, createdAt: d.createdAt };
  }
}
