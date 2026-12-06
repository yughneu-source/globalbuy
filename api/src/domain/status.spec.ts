import { canTaskTransition, deriveOrderStatus } from './status';

describe('deriveOrderStatus', () => {
  it('取最慢的明细', () => {
    expect(deriveOrderStatus('paid', ['pending', 'purchased'])).toBe('paid');
    expect(deriveOrderStatus('purchasing', ['purchasing', 'inbound'])).toBe('purchasing');
    expect(deriveOrderStatus('purchasing', ['inbound', 'shipped'])).toBe('inbound');
    expect(deriveOrderStatus('inbound', ['shipped', 'cancelled'])).toBe('shipped');
  });
  it('全部取消 → cancelled', () => {
    expect(deriveOrderStatus('purchasing', ['cancelled'])).toBe('cancelled');
  });
  it('付款前与签收后不由明细推导', () => {
    expect(deriveOrderStatus('pending_payment', ['purchased'])).toBe('pending_payment');
    expect(deriveOrderStatus('delivered', ['shipped'])).toBe('delivered');
  });
});

describe('task transitions', () => {
  it('正常流程', () => {
    expect(canTaskTransition('waiting_dispatch', 'accepted')).toBe(true);
    expect(canTaskTransition('accepted', 'arrived')).toBe(true);
    expect(canTaskTransition('arrived', 'paid_unverified')).toBe(true);
    expect(canTaskTransition('paid_unverified', 'verified')).toBe(true);
    expect(canTaskTransition('verified', 'delivered')).toBe(true);
  });
  it('非法流转', () => {
    expect(canTaskTransition('waiting_dispatch', 'verified')).toBe(false);
    expect(canTaskTransition('verified', 'timeout')).toBe(false);
    expect(canTaskTransition('delivered', 'accepted')).toBe(false);
  });
});
