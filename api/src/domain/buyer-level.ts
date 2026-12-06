/**
 * 买手等级 1–5。新建买手或调整等级时，没有单独指定的单笔额度、佣金比例按等级默认值填。
 * 4 级以上才能接定向任务（配货 / 稀缺款，C 类采购）。
 */
export const BUYER_LEVELS = [1, 2, 3, 4, 5] as const;
export type BuyerLevel = (typeof BUYER_LEVELS)[number];

export const DIRECTED_MIN_LEVEL = 4;

export const LEVEL_DEFAULTS: Record<BuyerLevel, { perOrderLimit: number; commissionRate: number }> = {
  1: { perOrderLimit: 300_000, commissionRate: 0.02 },
  2: { perOrderLimit: 500_000, commissionRate: 0.0225 },
  3: { perOrderLimit: 1_000_000, commissionRate: 0.025 },
  4: { perOrderLimit: 2_000_000, commissionRate: 0.0275 },
  5: { perOrderLimit: 3_000_000, commissionRate: 0.03 },
};

/** 按等级补齐未指定的额度和佣金 */
export function withLevelDefaults<T extends { level?: number; perOrderLimit?: number; commissionRate?: number }>(b: T): T {
  if (b.level === undefined) return b;
  const d = LEVEL_DEFAULTS[b.level as BuyerLevel];
  return { ...b, perOrderLimit: b.perOrderLimit ?? d.perOrderLimit, commissionRate: b.commissionRate ?? d.commissionRate };
}
