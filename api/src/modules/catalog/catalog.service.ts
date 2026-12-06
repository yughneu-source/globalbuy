import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, ilike, or } from 'drizzle-orm';
import { DB } from '../../common/db.module';
import { audit } from '../../common/audit';
import { Db, DbOrTx } from '../../db/client';
import {
  brands, channelBrandDiscounts, fxRates, priceRules, products, purchaseChannels, skuPriceHistory, skus,
} from '../../db/schema';
import { notFound } from '../../domain/errors';

export type NewProduct = typeof products.$inferInsert & { skus?: Omit<typeof skus.$inferInsert, 'productId'>[] };

@Injectable()
export class CatalogService {
  constructor(@Inject(DB) private readonly db: Db) {}

  // ---------- 品牌 ----------
  listBrands(q?: string) {
    const where = q ? or(ilike(brands.nameZh, `%${q}%`), ilike(brands.nameEn, `%${q}%`), eq(brands.code, q)) : undefined;
    return this.db.select().from(brands).where(where).orderBy(asc(brands.code));
  }

  async getBrand(id: number, db: DbOrTx = this.db) {
    const [b] = await db.select().from(brands).where(eq(brands.id, id));
    if (!b) throw notFound('品牌', id);
    return b;
  }

  async updateBrand(id: number, patch: Partial<typeof brands.$inferInsert>) {
    await this.getBrand(id);
    const [b] = await this.db.update(brands).set(patch).where(eq(brands.id, id)).returning();
    return b;
  }

  // ---------- 款式 / 规格 ----------
  async createProduct(input: NewProduct) {
    return this.db.transaction(async (tx) => {
      await this.getBrand(input.brandId, tx);
      const { skus: skuList = [], ...p } = input;
      const [product] = await tx.insert(products).values(p).returning();
      const created = skuList.length
        ? await tx.insert(skus).values(skuList.map((s) => ({ ...s, productId: product.id }))).returning()
        : [];
      for (const s of created) {
        if (s.listPrice) await tx.insert(skuPriceHistory).values({ skuId: s.id, listPrice: s.listPrice, source: 'manual' });
      }
      return { ...product, skus: created };
    });
  }

  listProducts(brandId?: number) {
    return this.db.query.products.findMany({
      where: brandId ? eq(products.brandId, brandId) : undefined,
      orderBy: desc(products.id),
      limit: 500,
    });
  }

  async getProduct(id: number) {
    const p = await this.db.query.products.findFirst({ where: eq(products.id, id) });
    if (!p) throw notFound('款式', id);
    const list = await this.db.select().from(skus).where(eq(skus.productId, id));
    return { ...p, skus: list };
  }

  async addSku(productId: number, s: Omit<typeof skus.$inferInsert, 'productId'>) {
    await this.getProduct(productId);
    const [sku] = await this.db.insert(skus).values({ ...s, productId }).returning();
    if (sku.listPrice) await this.db.insert(skuPriceHistory).values({ skuId: sku.id, listPrice: sku.listPrice, source: 'manual' });
    return sku;
  }

  async getSku(id: number, db: DbOrTx = this.db) {
    const [row] = await db.select({ sku: skus, product: products }).from(skus)
      .innerJoin(products, eq(products.id, skus.productId)).where(eq(skus.id, id));
    if (!row) throw notFound('规格', id);
    return row;
  }

  /** 改官网价：记录价格历史 */
  async updateSku(id: number, patch: Partial<typeof skus.$inferInsert>, source = 'manual') {
    const { sku: before } = await this.getSku(id);
    return this.db.transaction(async (tx) => {
      const [sku] = await tx.update(skus).set({ ...patch, lastCheckedAt: new Date() }).where(eq(skus.id, id)).returning();
      if (patch.listPrice && patch.listPrice !== before.listPrice) {
        await tx.insert(skuPriceHistory).values({ skuId: id, listPrice: patch.listPrice, source });
        await audit(tx, 'sku', id, 'list_price_changed', { from: before.listPrice, to: patch.listPrice });
      }
      return sku;
    });
  }

  // ---------- 报价规则 ----------
  listPriceRules(brandId?: number) {
    return this.db.select().from(priceRules).where(brandId ? eq(priceRules.brandId, brandId) : undefined).orderBy(asc(priceRules.id));
  }

  async createPriceRule(r: typeof priceRules.$inferInsert) {
    const [rule] = await this.db.insert(priceRules).values(r).returning();
    await audit(this.db, 'price_rule', rule.id, 'created', rule);
    return rule;
  }

  async updatePriceRule(id: number, patch: Partial<typeof priceRules.$inferInsert>) {
    const [rule] = await this.db.update(priceRules).set(patch).where(eq(priceRules.id, id)).returning();
    if (!rule) throw notFound('报价规则', id);
    await audit(this.db, 'price_rule', id, 'updated', patch);
    return rule;
  }

  async deletePriceRule(id: number) {
    const [rule] = await this.db.delete(priceRules).where(eq(priceRules.id, id)).returning();
    if (!rule) throw notFound('报价规则', id);
    await audit(this.db, 'price_rule', id, 'deleted', rule);
    return rule;
  }

  // ---------- 采购渠道 ----------
  listChannels() {
    return this.db.select().from(purchaseChannels).orderBy(asc(purchaseChannels.id));
  }

  async createChannel(c: typeof purchaseChannels.$inferInsert) {
    const [ch] = await this.db.insert(purchaseChannels).values(c).returning();
    return ch;
  }

  async setChannelDiscount(channelId: number, d: Omit<typeof channelBrandDiscounts.$inferInsert, 'channelId'>) {
    const [ch] = await this.db.select().from(purchaseChannels).where(eq(purchaseChannels.id, channelId));
    if (!ch) throw notFound('采购渠道', channelId);
    await this.getBrand(d.brandId);
    const [row] = await this.db.insert(channelBrandDiscounts).values({ ...d, channelId }).returning();
    await audit(this.db, 'channel_discount', row.id, 'created', row);
    return row;
  }

  brandDiscounts(brandId: number, db: DbOrTx = this.db) {
    return db.select({
      id: channelBrandDiscounts.id, channelId: channelBrandDiscounts.channelId, channelName: purchaseChannels.name,
      city: purchaseChannels.city, discountRate: channelBrandDiscounts.discountRate, excluded: channelBrandDiscounts.excluded,
      validFrom: channelBrandDiscounts.validFrom, validTo: channelBrandDiscounts.validTo,
    }).from(channelBrandDiscounts)
      .innerJoin(purchaseChannels, eq(purchaseChannels.id, channelBrandDiscounts.channelId))
      .where(and(eq(channelBrandDiscounts.brandId, brandId), eq(purchaseChannels.active, true)));
  }

  // ---------- 汇率 ----------
  async addFxRate(r: typeof fxRates.$inferInsert) {
    const [row] = await this.db.insert(fxRates).values(r).returning();
    return row;
  }

  /** 每个币种的最新汇率 */
  listFx() {
    return this.db.selectDistinctOn([fxRates.currency]).from(fxRates).orderBy(fxRates.currency, desc(fxRates.effectiveAt));
  }

  async latestFx(currency: string, db: DbOrTx = this.db) {
    if (currency === 'JPY') return null;
    const [row] = await db.select().from(fxRates).where(eq(fxRates.currency, currency)).orderBy(desc(fxRates.effectiveAt)).limit(1);
    if (!row) throw notFound('汇率', currency);
    return row;
  }
}
