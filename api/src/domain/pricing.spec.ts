import { bestChannel, consumptionTaxOf, estimateMargin, PriceRuleLike, resolvePriceRule, unitPrice } from './pricing';

const base: Omit<PriceRuleLike, 'id'> = {
  brandId: null, productId: null, skuId: null, customerType: 'wholesale', customerLevel: null,
  priceFactor: 1, scarcityPremium: 0, minMargin: null, validFrom: null, validTo: null,
};
const ctx = { brandId: 1, productId: 10, skuId: 100, customerType: 'wholesale' as const, today: '2026-12-06' };

describe('resolvePriceRule', () => {
  it('规格 > 款式 > 品牌', () => {
    const rules = [
      { ...base, id: 1, brandId: 1, priceFactor: 0.9 },
      { ...base, id: 2, productId: 10, priceFactor: 0.95 },
      { ...base, id: 3, skuId: 100, priceFactor: 1 },
    ];
    expect(resolvePriceRule(rules, ctx)?.id).toBe(3);
    expect(resolvePriceRule(rules.slice(0, 2), ctx)?.id).toBe(2);
    expect(resolvePriceRule(rules.slice(0, 1), ctx)?.id).toBe(1);
  });
  it('忽略其他客户类型、过期规则和不匹配的等级', () => {
    const rules = [
      { ...base, id: 1, brandId: 1, customerType: 'retail' as const },
      { ...base, id: 2, brandId: 1, validTo: '2026-11-30' },
      { ...base, id: 3, brandId: 1, customerLevel: 'vip' },
    ];
    expect(resolvePriceRule(rules, ctx)).toBeNull();
    expect(resolvePriceRule(rules, { ...ctx, customerLevel: 'vip' })?.id).toBe(3);
  });
  it('同层级时指定等级的规则优先', () => {
    const rules = [
      { ...base, id: 1, brandId: 1 },
      { ...base, id: 2, brandId: 1, customerLevel: 'vip' },
    ];
    expect(resolvePriceRule(rules, { ...ctx, customerLevel: 'vip' })?.id).toBe(2);
  });
});

describe('unitPrice', () => {
  it('9 折 / 原价 / 上浮 + 稀缺溢价', () => {
    expect(unitPrice(500000, 0.9)).toBe(450000);
    expect(unitPrice(1000000, 1)).toBe(1000000);
    expect(unitPrice(100000, 1.05, 20000)).toBe(125000);
  });
  it('拒绝非法价格', () => {
    expect(() => unitPrice(0, 1)).toThrow();
    expect(() => unitPrice(100, 0)).toThrow();
  });
});

describe('estimateMargin（与 docs/06 测算一致）', () => {
  const wholesale = { commissionRate: 0.02, capitalRate: 0.005, qcRate: 0.005, paymentFeeRate: 0 };
  it('消费税按实付 10/110', () => {
    expect(consumptionTaxOf(110000)).toBe(10000);
  });
  it('原价品牌、商场折扣 8%', () => {
    const m = estimateMargin(1000000, 1000000, { ...wholesale, channelDiscount: 0.08 });
    expect(m.purchasePaid).toBe(920000);
    expect(m.taxRefund).toBe(83636);
    expect(m.netCost).toBe(836364);
    expect(m.profit).toBe(1000000 - 836364 - 18400 - 9200);
    expect(m.marginRate).toBeCloseTo(0.136, 3);
  });
  it('9 折品牌、无折扣 → 亏损', () => {
    const m = estimateMargin(100000, 90000, { ...wholesale, channelDiscount: 0 });
    expect(m.profit).toBeLessThan(0);
  });
  it('9 折品牌、折扣 5% → 小幅盈利', () => {
    const m = estimateMargin(100000, 90000, { ...wholesale, channelDiscount: 0.05 });
    expect(m.profit).toBeGreaterThan(0);
    expect(m.marginRate).toBeLessThan(0.02);
  });
});

describe('bestChannel', () => {
  it('取最大折扣，排除不参加折扣和过期', () => {
    const list = [
      { channelId: 1, discountRate: 0.05, excluded: false, validFrom: null, validTo: null },
      { channelId: 2, discountRate: 0.1, excluded: true, validFrom: null, validTo: null },
      { channelId: 3, discountRate: 0.08, excluded: false, validFrom: null, validTo: '2026-01-01' },
    ];
    expect(bestChannel(list, '2026-12-06')?.channelId).toBe(1);
    expect(bestChannel([], '2026-12-06')).toBeNull();
  });
});
