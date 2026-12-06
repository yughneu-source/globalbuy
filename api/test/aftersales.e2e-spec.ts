/** 售后、退款、质检不合格 端到端测试 */
import { buyerLogin, setup, TestCtx } from './helpers';

let t: TestCtx;
const tok: Record<string, string> = {};
const c: Record<string, number> = {};

const staff = async (role: string) => {
  const email = `${role}@example.com`;
  await t.call('post', '/admin/users', t.rootToken, { name: role, email, roles: [role], password: 'Staffpass123' });
  tok[role] = (await t.call('post', '/auth/admin/login', null, { email, password: 'Staffpass123' })).token;
};

/** 抢单 → 小票 → 核验，返回凭证 id */
async function buy(taskId: number) {
  const task = (await t.call('get', '/admin/tasks', t.rootToken)).find((x: { id: number }) => x.id === taskId);
  await t.call('post', `/buyer/tasks/${taskId}/grab`, tok.buyer, {});
  await t.call('post', `/buyer/tasks/${taskId}/arrive`, tok.buyer, {});
  const paid = Math.round(task.budget * 0.95);
  const rec = await t.call('post', `/buyer/tasks/${taskId}/receipt`, tok.buyer, {
    storeName: '百货店', paidAmount: paid, consumptionTax: Math.round((paid * 10) / 110), invoiceRegNo: 'T1234567890123',
  });
  await t.call('post', `/admin/purchase-records/${rec.id}/verify`, tok.finance, { approve: true });
  return rec.id as number;
}
const order = (id: number) => t.call('get', `/admin/orders/${id}`, t.rootToken);
const waiting = async (orderId: number, itemId: number) =>
  (await order(orderId)).tasks.find((x: { orderItemId: number; status: string }) => x.orderItemId === itemId && x.status === 'waiting_dispatch').id as number;

beforeAll(async () => {
  t = await setup();
  for (const r of ['cs', 'finance', 'purchase_lead', 'warehouse']) await staff(r);
  const brands = await t.call('get', '/admin/brands', t.rootToken);
  const dior = brands.find((b: { nameEn: string }) => b.nameEn === 'Dior').id;
  const cartier = brands.find((b: { nameEn: string }) => b.nameEn === 'Cartier').id;
  c.toteSku = (await t.call('post', '/admin/products', t.rootToken, { brandId: dior, name: 'Book Tote 中号', skus: [{ listPrice: 500_000 }] })).skus[0].id;
  c.loveSku = (await t.call('post', '/admin/products', t.rootToken, { brandId: cartier, name: 'LOVE 手镯', skus: [{ listPrice: 1_000_000 }] })).skus[0].id;
  c.customer = (await t.call('post', '/admin/customers', t.rootToken, { type: 'wholesale', name: '广州某店', currency: 'JPY' })).id;
  await t.call('post', '/admin/buyers', t.rootToken, { name: '买手甲', phone: '090-2000-0001', city: '东京', level: 5, perOrderLimit: 3_000_000 });
  tok.buyer = await buyerLogin(t, '090-2000-0001');

  // 银行转账全款的两件订单
  const o = await t.call('post', '/admin/orders', tok.cs, { customerId: c.customer, items: [{ skuId: c.toteSku, qty: 1 }, { skuId: c.loveSku, qty: 1 }] });
  c.order = o.id;
  c.tote = o.items.find((i: { skuId: number }) => i.skuId === c.toteSku).id;
  c.love = o.items.find((i: { skuId: number }) => i.skuId === c.loveSku).id;
  c.goods = o.goodsAmount;
  if (o.status === 'quoting') await t.call('post', `/admin/orders/${o.id}/approve`, tok.finance, {});
  await t.call('post', `/admin/orders/${o.id}/payments`, tok.finance, { method: 'bank', currency: 'JPY', amount: c.goods, amountJpy: c.goods });
});
afterAll(async () => { await t?.close(); });

describe('退款单', () => {
  it('已付款订单取消一件 → 自动生成待退款单 → 财务退款后实收减少', async () => {
    const loveAmount = (await order(c.order)).items.find((i: { id: number }) => i.id === c.love).unitPrice;
    const r = await t.call('post', `/admin/order-items/${c.love}/cancel`, tok.cs, { reason: '客户改单' });
    expect(r.refund).toMatchObject({ status: 'pending', amount: loveAmount, source: 'item_cancel', refundNo: expect.stringMatching(/^RF-/) });
    // 重复取消不会重复生成
    expect((await t.call('get', '/admin/refunds?status=pending', tok.finance))).toHaveLength(1);
    await t.call('post', `/admin/refunds/${r.refund.id}/pay`, tok.cs, { method: 'bank' }, 403);
    const paid = await t.call('post', `/admin/refunds/${r.refund.id}/pay`, tok.finance, { method: 'bank', reference: '振込 0001' });
    expect(paid.status).toBe('paid');
    await t.call('post', `/admin/refunds/${r.refund.id}/pay`, tok.finance, { method: 'bank' }, 409);
    const o = await order(c.order);
    expect(o.paidJpy).toBe(c.goods - loveAmount);
    expect(o.paidJpy).toBe(o.goodsAmount);
    expect(o.refunds).toHaveLength(1);
  });
});

describe('质检不合格', () => {
  it('入库质检不合格（带清单）→ 采购主管选择退回门店重买 → 旧凭证退税作废 → 新任务', async () => {
    const rec = await buy(await waiting(c.order, c.tote));
    const ib = await t.call('post', '/admin/inbounds', tok.warehouse, {
      purchaseRecordId: rec, warehouseCode: 'JP-TYO', qcStatus: 'failed', qcNote: '五金划痕',
      qcChecklist: { body: false, dustBag: true, box: true, card: true, receipt: true },
    });
    expect(ib.qcChecklist).toMatchObject({ body: false });
    const list = await t.call('get', '/admin/inbounds/qc-failed', tok.purchase_lead);
    expect(list.map((x: { inbound: { id: number } }) => x.inbound.id)).toEqual([ib.id]);
    await t.call('post', `/admin/inbounds/${ib.id}/qc-resolve`, tok.cs, { action: 'repurchase', note: 'x' }, 403);
    const r = await t.call('post', `/admin/inbounds/${ib.id}/qc-resolve`, tok.purchase_lead, { action: 'repurchase', note: '门店同意退货，重新买一只' });
    expect(r.task).toMatchObject({ status: 'waiting_dispatch' });
    await t.call('post', `/admin/inbounds/${ib.id}/qc-resolve`, tok.purchase_lead, { action: 'release', note: 'x' }, 409);
    expect(await t.call('get', '/admin/inbounds/qc-failed', tok.purchase_lead)).toEqual([]);
    const ledger = await t.call('get', '/admin/tax-ledger', tok.finance);
    expect(ledger.find((l: { purchaseRecordId: number }) => l.purchaseRecordId === rec).status).toBe('rejected');

    // 重买的这只合格入库，利润只算新凭证
    const rec2 = await buy(r.task.id);
    c.ib = (await t.call('post', '/admin/inbounds', tok.warehouse, { purchaseRecordId: rec2, warehouseCode: 'JP-TYO', qcChecklist: { body: true, box: true } })).id;
    const o = await order(c.order);
    expect(o.status).toBe('inbound');
    expect(o.profit.purchased.purchasePaid).toBe(Math.round(500_000 * 0.95));
    c.rec2 = rec2;
  });
});

describe('售后单', () => {
  it('发货后：无理由退货默认不接受；运输损坏 → 财务部分退款', async () => {
    await t.call('post', '/admin/shipments', tok.warehouse, { inboundIds: [c.ib], route: 'jp_direct', warehouseCode: 'JP-TYO', carrier: 'EMS', trackingNo: 'EM1' });
    const no = await t.call('post', '/admin/after-sales', tok.cs, { orderId: c.order, orderItemId: c.tote, type: 'customer_return', description: '不喜欢' }, 400);
    expect(no.code).toBe('no_reason_return_disabled');
    const a = await t.call('post', '/admin/after-sales', tok.cs, { orderId: c.order, orderItemId: c.tote, type: 'damaged', description: '外盒压坏', photos: ['box.jpg'] });
    expect(a).toMatchObject({ status: 'open', caseNo: expect.stringMatching(/^AS-/) });
    await t.call('post', '/admin/after-sales', tok.cs, { orderId: c.order, orderItemId: c.tote, type: 'damaged', description: '重复' }, 409);
    await t.call('post', `/admin/after-sales/${a.id}/decide`, tok.cs, { approve: true, resolution: 'partial_refund', refundAmount: 50_000 }, 403);
    const d = await t.call('post', `/admin/after-sales/${a.id}/decide`, tok.finance, { approve: true, resolution: 'partial_refund', refundAmount: 50_000, note: '补偿外盒' });
    expect(d).toMatchObject({ status: 'resolved', refundAmount: 50_000 });
    const o = await order(c.order);
    expect(o.goodsAmount).toBe(450_000 - 50_000);
    expect(o.refunds.find((r: { afterSaleId: number }) => r.afterSaleId === a.id)).toMatchObject({ status: 'pending', amount: 50_000 });
    expect(o.profit.revenue).toBe(400_000);
  });

  it('发错货：全额退款需退货 → 仓库收到退货后退款，未申报的退税作废', async () => {
    const a = await t.call('post', '/admin/after-sales', tok.cs, { orderId: c.order, orderItemId: c.tote, type: 'wrong_item', description: '颜色发错' });
    await t.call('post', `/admin/after-sales/${a.id}/decide`, tok.finance, { approve: true, resolution: 'refund', refundAmount: 500_000, needsReturn: true }, 400);
    const d = await t.call('post', `/admin/after-sales/${a.id}/decide`, tok.finance, { approve: true, resolution: 'refund', needsReturn: true });
    expect(d).toMatchObject({ status: 'awaiting_return', refundAmount: 400_000 }); // 已部分退过 5 万
    expect((await order(c.order)).goodsAmount).toBe(400_000); // 收到退货前不动
    await t.call('post', `/admin/after-sales/${a.id}/receive-return`, tok.cs, {}, 403);
    const r = await t.call('post', `/admin/after-sales/${a.id}/receive-return`, tok.warehouse, { note: '已收到' });
    expect(r).toMatchObject({ status: 'resolved', taxNote: expect.stringContaining('作废') });
    const o = await order(c.order);
    expect(o.goodsAmount).toBe(0);
    expect(o.refunds.filter((x: { status: string }) => x.status === 'pending').reduce((s: number, x: { amount: number }) => s + x.amount, 0)).toBe(450_000);
    const ledger = await t.call('get', '/admin/tax-ledger', tok.finance);
    expect(ledger.find((l: { purchaseRecordId: number }) => l.purchaseRecordId === c.rec2).status).toBe('rejected');
  });

  it('驳回售后；财务不退款需写原因', async () => {
    const a = await t.call('post', '/admin/after-sales', tok.cs, { orderId: c.order, type: 'other', description: '客户要求发票' });
    const d = await t.call('post', `/admin/after-sales/${a.id}/decide`, tok.finance, { approve: false, note: '不属于售后' });
    expect(d.status).toBe('rejected');
    const pending = await t.call('get', '/admin/refunds?status=pending', tok.finance);
    await t.call('post', `/admin/refunds/${pending[0].id}/reject`, tok.finance, {}, 400);
    expect((await t.call('post', `/admin/refunds/${pending[0].id}/reject`, tok.finance, { note: '客户同意转下次货款' })).status).toBe('rejected');
    const list = await t.call('get', '/admin/after-sales', tok.cs);
    expect(list).toHaveLength(3);
  });
});
