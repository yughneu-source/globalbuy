/**
 * 报价与利润估算（纯函数）
 *
 *  客户单价   = 官网含税价 × 报价系数 + 稀缺溢价
 *  采购实付   = 官网含税价 × (1 − 渠道折扣)
 *  消费税退还 = 采购实付 × 10/110            ← 按实际支付金额退
 *  净利       = 客户单价 − (采购实付 − 退税) − 买手佣金 − 资金成本 − 质检成本 − 收款手续费
 *  净利率     = 净利 / 客户单价
 */
import { DomainError } from './errors';

export type CustomerType = 'retail' | 'wholesale' | 'overseas';

export interface PriceRuleLike {
  id: number;
  brandId: number | null;
  productId: number | null;
  skuId: number | null;
  customerType: CustomerType;
  customerLevel: string | null;
  priceFactor: number;
  scarcityPremium: number;
  minMargin: number | null;
  validFrom: string | null; // YYYY-MM-DD
  validTo: string | null;
}

export interface RuleContext {
  brandId: number;
  productId?: number | null;
  skuId?: number | null;
  customerType: CustomerType;
  customerLevel?: string | null;
  today: string; // YYYY-MM-DD
}

/** 选出最具体的有效规则：规格 > 款式 > 品牌；同层级时指定客户等级的优先 */
export function resolvePriceRule<T extends PriceRuleLike>(rules: T[], ctx: RuleContext): T | null {
  let best: T | null = null;
  let bestScore = -1;
  for (const r of rules) {
    if (r.customerType !== ctx.customerType) continue;
    if (r.validFrom && r.validFrom > ctx.today) continue;
    if (r.validTo && r.validTo < ctx.today) continue;
    if (r.customerLevel && r.customerLevel !== ctx.customerLevel) continue;
    let score: number;
    if (r.skuId != null) { if (r.skuId !== ctx.skuId) continue; score = 30; }
    else if (r.productId != null) { if (r.productId !== ctx.productId) continue; score = 20; }
    else if (r.brandId != null) { if (r.brandId !== ctx.brandId) continue; score = 10; }
    else continue;
    if (r.customerLevel) score += 5;
    if (score > bestScore) { best = r; bestScore = score; }
  }
  return best;
}

export function unitPrice(listPrice: number, factor: number, scarcityPremium = 0): number {
  if (!Number.isInteger(listPrice) || listPrice <= 0) throw new DomainError('invalid_price', '官网含税价必须是正整数（日元）');
  if (!(factor > 0)) throw new DomainError('invalid_factor', '报价系数必须大于 0');
  return Math.round(listPrice * factor) + scarcityPremium;
}

export const consumptionTaxOf = (taxIncluded: number) => Math.round((taxIncluded * 10) / 110);

export interface CostParams {
  channelDiscount: number;   // 0.05 = 商场折扣 5%
  commissionRate: number;    // 买手佣金（占采购实付）；A 类自动下单为 0
  capitalRate: number;       // 资金成本（占采购实付）
  qcRate: number;            // 质检包装（占采购实付）
  paymentFeeRate: number;    // 收款手续费（占客户单价）
}

export interface MarginBreakdown {
  revenue: number;
  purchasePaid: number;
  taxRefund: number;
  netCost: number;
  commission: number;
  otherCosts: number;
  profit: number;
  marginRate: number;
}

export function estimateMargin(listPrice: number, revenue: number, p: CostParams): MarginBreakdown {
  if (p.channelDiscount < 0 || p.channelDiscount >= 1) throw new DomainError('invalid_discount', '渠道折扣必须在 0 到 1 之间');
  const purchasePaid = Math.round(listPrice * (1 - p.channelDiscount));
  const taxRefund = consumptionTaxOf(purchasePaid);
  const netCost = purchasePaid - taxRefund;
  const commission = Math.round(purchasePaid * p.commissionRate);
  const otherCosts = Math.round(purchasePaid * (p.capitalRate + p.qcRate)) + Math.round(revenue * p.paymentFeeRate);
  const profit = revenue - netCost - commission - otherCosts;
  return {
    revenue, purchasePaid, taxRefund, netCost, commission, otherCosts, profit,
    marginRate: revenue > 0 ? Math.round((profit / revenue) * 10000) / 10000 : 0,
  };
}

export interface ChannelDiscountLike { channelId: number; discountRate: number; excluded: boolean; validFrom: string | null; validTo: string | null }

/** 选折扣最大的有效渠道（排除"不参加折扣"）；没有则视为无折扣 */
export function bestChannel<T extends ChannelDiscountLike>(list: T[], today: string): T | null {
  let best: T | null = null;
  for (const c of list) {
    if (c.excluded) continue;
    if (c.validFrom && c.validFrom > today) continue;
    if (c.validTo && c.validTo < today) continue;
    if (!best || c.discountRate > best.discountRate) best = c;
  }
  return best;
}
