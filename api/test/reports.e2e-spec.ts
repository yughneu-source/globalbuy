/** 财务报表：利润、应收账龄、退税到账、申报价值自动填 */
import { todayJst } from '../src/common/util';
import { buyerLogin, setup, TestCtx } from './helpers';

let t: TestCtx;
const tok: Record<string, string> = {};
const c: Record<string, number> = {};
const today = () => todayJst();

const staff = async (role: string) => {
  const email = `${role}@example.com`;
  await t.call('post', '/admin/users', t.rootToken, { name: role, email, roles: [role], password: 'Staffpass123' });
  tok[role] = (await t.call('post', '/auth/admin/login', null, { email, password: 'Staffpass123' })).token;
};

beforeAll(async () => {
  t = await setup();
  for (const r of ['cs', 'finance', 'wholesale_manager', 'warehouse']) await staff(r);
  const brands = await t.call('get', '/admin/brands', t.rootToken);
  const dior = brands.find((b: { nameEn: string }) => b.nameEn === 'Dior').id;
  c.sku = (await t.call('post', '/admin/products', t.rootToken, { brandId: dior, name: 'Book Tote 中号', skus: [{ listPrice: 500_000 }] })).skus[0].id;
  c.customer = (await t.call('post', '/admin/customers', t.rootToken, { type: 'wholesale', name: '上海某买手店', currency: 'JPY', creditLimit: 5_000_000 })).id;
  await t.call('post', '/admin/buyers', t.rootToken, { name: '买手甲', phone: '090-3000-0001', city: '东京', level: 3, perOrderLimit: 3_000_000 });
  tok.buyer = await buyerLogin(t, '090-3000-0001');

  const o = await t.call('post', '/admin/orders', tok.cs, { customerId: c.customer, payMode: 'credit', items: [{ skuId: c.sku, qty: 1 }] });
  c.order = o.id;
  c.price = o.items[0].unitPrice;
  if (o.status === 'quoting') await t.call('post', `/admin/orders/${o.id}/approve`, tok.finance, {});
  await t.call('post', `/admin/orders/${o.id}/confirm-credit`, tok.finance, {});
  const task = (await t.call('get', `/admin/orders/${o.id}`, t.rootToken)).tasks[0];
  await t.call('post', `/buyer/tasks/${task.id}/grab`, tok.buyer, {});
  await t.call('post', `/buyer/tasks/${task.id}/arrive`, tok.buyer, {});
  c.paid = Math.round(task.budget * 0.95);
  c.tax = Math.round((c.paid * 10) / 110);
  const rec = await t.call('post', `/buyer/tasks/${task.id}/receipt`, tok.buyer, {
    storeName: '百货店', paidAmount: c.paid, consumptionTax: c.tax, invoiceRegNo: 'T1234567890123',
  });
  await t.call('post', `/admin/purchase-records/${rec.id}/verify`, tok.finance, { approve: true });
  c.inbound = (await t.call('post', '/admin/inbounds', tok.warehouse, { purchaseRecordId: rec.id, warehouseCode: 'JP-TYO' })).id;
});
afterAll(async () => { await t?.close(); });

describe('发货', () => {
  it('申报价值不填时按订单售价合计', async () => {
    const s = await t.call('post', '/admin/shipments', tok.warehouse, {
      inboundIds: [c.inbound], route: 'jp_direct', warehouseCode: 'JP-TYO', carrier: 'DHL', trackingNo: 'DHL9', exportDeclarationNo: 'EXP9',
    });
    expect(s.declaredValue).toBe(c.price);
  });
});

describe('利润报表', () => {
  it('只有财务可看；按月 / 买手汇总，毛利 = 售价 − 实付 + 退税 − 佣金', async () => {
    await t.call('get', `/admin/reports/profit?from=${today()}&to=${today()}`, tok.cs, undefined, 403);
    await t.call('get', `/admin/reports/profit?from=${today()}&to=2000-01-01`, tok.finance, undefined, 400);
    const r = await t.call('get', `/admin/reports/profit?from=${today()}&to=${today()}&group=buyer`, tok.finance);
    expect(r.rows).toHaveLength(1);
    const row = r.rows[0];
    expect(row).toMatchObject({ label: '买手甲', orders: 1, items: 1, revenue: c.price, refunds: 0, cost: c.paid, taxRefund: c.tax });
    expect(row.commission).toBeGreaterThan(0);
    expect(row.grossProfit).toBe(c.price - c.paid + c.tax - row.commission);
    expect(r.total.grossProfit).toBe(row.grossProfit);
    const m = await t.call('get', `/admin/reports/profit?from=${today()}&to=${today()}&group=month`, tok.finance);
    expect(m.rows[0].key).toBe(today().slice(0, 7));
  });
});

describe('应收账龄', () => {
  it('发货后未出账 → 生成并确认对账单后进入 0–30 天', async () => {
    let a = await t.call('get', '/admin/reports/ar-aging', tok.wholesale_manager);
    expect(a.rows).toHaveLength(1);
    expect(a.rows[0]).toMatchObject({ customerName: '上海某买手店', unbilled: c.price, d0_30: 0, total: c.price, creditLimit: 5_000_000 });
    const [st] = await t.call('post', '/admin/settlements/wholesale-statements/generate', tok.finance, { from: today(), to: today() });
    a = await t.call('get', '/admin/reports/ar-aging', tok.finance);
    expect(a.rows[0]).toMatchObject({ unbilled: 0, draft: c.price });
    await t.call('post', `/admin/settlements/${st.id}/confirm`, tok.finance, {});
    a = await t.call('get', '/admin/reports/ar-aging', tok.finance);
    expect(a.rows[0]).toMatchObject({ draft: 0, d0_30: c.price, oldestDays: 0 });
    expect(a.rows[0].statements).toHaveLength(1);
    await t.call('post', `/admin/settlements/${st.id}/payments`, tok.finance, { amount: c.price, method: 'bank' });
    expect((await t.call('get', '/admin/reports/ar-aging', tok.finance)).rows).toEqual([]);
  });
});

describe('退税到账', () => {
  it('未申报不能登记 → 申报后登记到账，台账变为已到账，显示差额', async () => {
    const [p] = await t.call('get', '/admin/tax-ledger/periods', tok.finance);
    expect(p).toMatchObject({ ready: c.tax, filed: 0, received: 0, diff: null });
    const body = { period: p.period, amount: c.tax - 100, receivedAt: today(), reference: '税务署 还付' };
    expect((await t.call('post', '/admin/tax-ledger/refund-receipts', tok.finance, body, 400)).code).toBe('not_filed');
    await t.call('post', '/admin/tax-ledger/file', tok.finance, { period: p.period, filedAt: today() });
    await t.call('post', '/admin/tax-ledger/refund-receipts', tok.cs, body, 403);
    await t.call('post', '/admin/tax-ledger/refund-receipts', tok.finance, body);
    const [q] = await t.call('get', '/admin/tax-ledger/periods', tok.finance);
    expect(q).toMatchObject({ ready: 0, filed: c.tax, received: c.tax - 100, diff: -100, refundedAt: today() });
    expect(q.receipts).toHaveLength(1);
    expect((await t.call('get', `/admin/tax-ledger?period=${p.period}`, tok.finance))[0].status).toBe('refunded');
  });
});
