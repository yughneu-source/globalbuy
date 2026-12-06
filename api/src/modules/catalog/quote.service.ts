import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { APP_CONFIG, AppConfig } from '../../common/config';
import { DB } from '../../common/db.module';
import { todayJst } from '../../common/util';
import { Db, DbOrTx } from '../../db/client';
import { customers, priceRules } from '../../db/schema';
import { DomainError, notFound } from '../../domain/errors';
import { bestChannel, estimateMargin, MarginBreakdown, resolvePriceRule, unitPrice } from '../../domain/pricing';
import { CatalogService } from './catalog.service';

export interface QuoteInput {
  customerId: number;
  skuId?: number;
  brandId?: number;              // 无规格时（发图找货）直接给品牌 + 官网价
  listPrice?: number;
  unitPriceOverride?: number;    // 客服手工报价
  procurement?: 'A' | 'B' | 'C';
}

export interface Quote {
  brandId: number;
  skuId: number | null;
  description: string;
  listPrice: number;
  priceFactor: number;
  unitPrice: number;
  procurement: 'A' | 'B' | 'C';
  ruleId: number | null;
  minMargin: number | null;
  channel: { channelId: number; channelName: string; discountRate: number } | null;
  margin: MarginBreakdown;
  marginWarning: boolean;
}

@Injectable()
export class QuoteService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(APP_CONFIG) private readonly cfg: AppConfig,
    private readonly catalog: CatalogService,
  ) {}

  async quote(input: QuoteInput, db: DbOrTx = this.db): Promise<Quote> {
    const [customer] = await db.select().from(customers).where(eq(customers.id, input.customerId));
    if (!customer) throw notFound('客户', input.customerId);

    let brandId: number, productId: number | null = null, skuId: number | null = null;
    let listPrice: number | undefined = input.listPrice;
    let description = '';
    let procurement = input.procurement;
    if (input.skuId) {
      const { sku, product } = await this.catalog.getSku(input.skuId, db);
      brandId = product.brandId; productId = product.id; skuId = sku.id;
      listPrice = input.listPrice ?? sku.listPrice ?? undefined;
      description = [product.nameZh ?? product.name, sku.color, sku.size].filter(Boolean).join(' · ');
      procurement ??= product.procurement ?? undefined;
    } else if (input.brandId) {
      brandId = input.brandId;
    } else {
      throw new DomainError('missing_item', '需要 skuId，或 brandId + listPrice');
    }
    const brand = await this.catalog.getBrand(brandId, db);
    if (!description) description = brand.nameZh;
    procurement ??= brand.defaultProcurement;
    if (!listPrice) throw new DomainError('missing_list_price', '缺少日本官网含税价');

    const today = todayJst();
    const rules = await db.select().from(priceRules).where(eq(priceRules.brandId, brandId));
    const extra = productId ? await db.select().from(priceRules).where(eq(priceRules.productId, productId)) : [];
    const extraSku = skuId ? await db.select().from(priceRules).where(eq(priceRules.skuId, skuId)) : [];
    const rule = resolvePriceRule([...rules, ...extra, ...extraSku], {
      brandId, productId, skuId, customerType: customer.type, customerLevel: customer.level, today,
    });

    let price: number, factor: number;
    if (input.unitPriceOverride !== undefined) {
      price = input.unitPriceOverride;
      factor = Math.round((price / listPrice) * 10000) / 10000;
    } else if (rule) {
      factor = rule.priceFactor;
      price = unitPrice(listPrice, factor, rule.scarcityPremium);
    } else if (customer.type !== 'wholesale') {
      // 零售 / 海外没有单独规则时按默认上浮比例（官网含税价 × 1.10）
      factor = this.cfg.retailPriceFactor;
      price = unitPrice(listPrice, factor, 0);
    } else {
      throw new DomainError('no_price_rule', `${brand.nameZh} 尚未设置${customer.type === 'wholesale' ? '同行' : '零售'}报价规则，请手工报价`);
    }

    const ch = bestChannel(await this.catalog.brandDiscounts(brandId, db), today);
    const margin = estimateMargin(listPrice, price, {
      channelDiscount: ch?.discountRate ?? 0,
      commissionRate: procurement === 'A' ? 0 : 0.02,
      capitalRate: this.cfg.costCapitalRate,
      qcRate: this.cfg.costQcRate,
      paymentFeeRate: customer.type === 'wholesale' ? this.cfg.paymentFeeRateWholesale : this.cfg.paymentFeeRateRetail,
    });
    const minMargin = rule?.minMargin ?? (customer.type !== 'wholesale' && input.unitPriceOverride === undefined ? this.cfg.retailMinMargin : null);
    return {
      brandId, skuId, description, listPrice, priceFactor: factor, unitPrice: price, procurement,
      ruleId: rule?.id ?? null, minMargin,
      channel: ch ? { channelId: ch.channelId, channelName: ch.channelName, discountRate: ch.discountRate } : null,
      margin,
      marginWarning: minMargin !== null ? margin.marginRate < minMargin : margin.profit < 0,
    };
  }
}
