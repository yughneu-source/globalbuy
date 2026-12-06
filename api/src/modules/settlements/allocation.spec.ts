import { allocate, jstRange } from './allocation';

describe('allocate', () => {
  const balances = [
    { orderId: 1, goodsDue: 100, shippingDue: 10 },
    { orderId: 2, goodsDue: 200, shippingDue: 0 },
  ];
  it('先冲最早订单的商品款，再冲邮费，再到下一单', () => {
    expect(allocate(150, balances)).toEqual({
      allocations: [{ orderId: 1, goods: 100, shipping: 10 }, { orderId: 2, goods: 40, shipping: 0 }], leftover: 0,
    });
  });
  it('多付的部分留作余额（用于调整项）', () => {
    expect(allocate(400, balances).leftover).toBe(90);
  });
  it('已付清的订单跳过', () => {
    const r = allocate(50, [{ orderId: 9, goodsDue: 0, shippingDue: 0 }, ...balances]);
    expect(r.allocations).toEqual([{ orderId: 1, goods: 50, shipping: 0 }]);
  });
});

describe('jstRange', () => {
  it('按日本时间切日', () => {
    const [s, e] = jstRange('2026-12-01', '2026-12-31');
    expect(s.toISOString()).toBe('2026-11-30T15:00:00.000Z');
    expect(e.toISOString()).toBe('2026-12-31T15:00:00.000Z');
  });
});
