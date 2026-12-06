/** 同行对账单收款冲账（纯函数）：按顺序先冲商品款、再冲邮费 */
export interface OrderBalance { orderId: number; goodsDue: number; shippingDue: number }
export interface Allocation { orderId: number; goods: number; shipping: number }

export function allocate(amount: number, balances: OrderBalance[]): { allocations: Allocation[]; leftover: number } {
  let left = amount;
  const allocations: Allocation[] = [];
  for (const b of balances) {
    if (left <= 0) break;
    const goods = Math.min(left, Math.max(b.goodsDue, 0));
    left -= goods;
    const shipping = Math.min(left, Math.max(b.shippingDue, 0));
    left -= shipping;
    if (goods > 0 || shipping > 0) allocations.push({ orderId: b.orderId, goods, shipping });
  }
  return { allocations, leftover: left };
}

/** 日本时间的日期区间 → [开始, 结束) 时间戳 */
export function jstRange(from: string, to: string): [Date, Date] {
  const start = new Date(`${from}T00:00:00+09:00`);
  const end = new Date(new Date(`${to}T00:00:00+09:00`).getTime() + 24 * 3600 * 1000);
  return [start, end];
}
