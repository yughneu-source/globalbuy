/**
 * 端到端：在独立的临时数据库里跑完整业务流程（使用真实登录令牌）
 *   同行授信下单 → 自动派单 → 抢单 / 指派 → 到店 → 小票 → 核验 → 入库 → 发货 → 退税台账可申报 → 导出 → 申报
 * 需要 TEST_DATABASE_URL 指向一个有建库权限的 PostgreSQL（默认 postgres://globalbuy:globalbuy@localhost:5432/postgres）
 */
import { buyerLogin, setup, TestCtx } from './helpers';

let t: TestCtx;
const buyerTokens: Record<number, string> = {};
const tokenOf = (buyerId?: number) => (buyerId ? buyerTokens[buyerId] : t.rootToken);
const http = () => t.http();
const api = (p: string) => `/api${p}`;
const post = (p: string, body: unknown, expectStatus = 201, buyerId?: number) => t.call('post', p, tokenOf(buyerId), body, expectStatus);
const get = (p: string, buyerId?: number) => t.call('get', p, tokenOf(buyerId));
const staffToken = async (role: string) => {
  const email = `${role}@example.com`;
  await t.call('post', '/admin/users', t.rootToken, { name: role, email, roles: [role], password: 'Staffpass123' });
  return (await t.call('post', '/auth/admin/login', null, { email, password: 'Staffpass123' })).token as string;
};

beforeAll(async () => { t = await setup(); });
afterAll(async () => { await t?.close(); });

const brandId = async (nameEn: string) => {
  const list = await get(`/admin/brands?q=${encodeURIComponent(nameEn)}`);
  const b = list.find((x: { nameEn: string }) => x.nameEn === nameEn);
  if (!b) throw new Error(`brand ${nameEn} not seeded`);
  return b.id as number;
};

describe('GlobalBuy M1 业务流程', () => {
  const ctx: Record<string, number> = {};

  it('准备：品牌已导入、建客户 / 渠道 / 商品 / 买手', async () => {
    const brands = await get('/admin/brands');
    expect(brands).toHaveLength(92);
    ctx.cartier = await brandId('Cartier');
    ctx.dior = await brandId('Dior');
    ctx.prada = await brandId('Prada');
    ctx.hermes = await brandId('Hermès');

    const rules = await get(`/admin/price-rules?brandId=${ctx.dior}`);
    expect(rules[0]).toMatchObject({ customerType: 'wholesale', priceFactor: 0.9 });

    ctx.wholesale = (await post('/admin/customers', { type: 'wholesale', name: '上海某买手店', currency: 'JPY', creditLimit: 20_000_000 })).id;
    ctx.retail = (await post('/admin/customers', { type: 'retail', name: '零售客户A', currency: 'CNY' })).id;
    await post('/admin/fx-rates', { currency: 'CNY', jpyPerUnit: 21, markup: 0.01 });

    const tka = await post('/admin/channels', { name: '高岛屋 日本桥店', kind: 'department_store', city: '东京' });
    const isetan = await post('/admin/channels', { name: '伊势丹 新宿店', kind: 'department_store', city: '东京' });
    await post(`/admin/channels/${tka.id}/discounts`, { brandId: ctx.cartier, discountRate: 0.08 });
    await post(`/admin/channels/${isetan.id}/discounts`, { brandId: ctx.dior, discountRate: 0.05 });
    await post(`/admin/channels/${isetan.id}/discounts`, { brandId: ctx.prada, discountRate: 0.1, excluded: true });
    ctx.tka = tka.id;

    const love = await post('/admin/products', { brandId: ctx.cartier, name: 'LOVE 手镯', modelNo: 'CRB6067417', skus: [{ color: '黄金', size: '17', listPrice: 1_000_000 }] });
    const tote = await post('/admin/products', { brandId: ctx.dior, name: 'Book Tote 中号', modelNo: 'M1296', skus: [{ color: 'Oblique', listPrice: 500_000 }] });
    const reed = await post('/admin/products', { brandId: ctx.prada, name: 'Re-Edition 2005', modelNo: '1BH204', skus: [{ color: '黑色', listPrice: 250_000 }] });
    ctx.loveSku = love.skus[0].id; ctx.toteSku = tote.skus[0].id; ctx.reedSku = reed.skus[0].id;

    ctx.novice = (await post('/admin/buyers', { name: '新手买手', phone: '090-0000-0001', city: '东京' })).id;
    ctx.regular = (await post('/admin/buyers', { name: '熟练买手', phone: '090-0000-0002', city: '东京', level: 3, perOrderLimit: 1_500_000, commissionRate: 0.02 })).id;
    ctx.senior = (await post('/admin/buyers', { name: '资深买手', phone: '090-0000-0003', city: '东京', level: 5, perOrderLimit: 3_000_000, commissionRate: 0.02 })).id;
    buyerTokens[ctx.novice] = await buyerLogin(t, '090-0000-0001');
    buyerTokens[ctx.regular] = await buyerLogin(t, '090 0000 0002'); // 手机号格式不同也能登录
    buyerTokens[ctx.senior] = await buyerLogin(t, '09000000003');
  });

  it('报价试算：9 折 + 商场折扣 5% 小幅盈利；无折扣渠道的 9 折品牌触发利润预警', async () => {
    const dior = await post('/admin/quote', { customerId: ctx.wholesale, skuId: ctx.toteSku });
    expect(dior).toMatchObject({ unitPrice: 450_000, priceFactor: 0.9, marginWarning: false });
    expect(dior.channel.discountRate).toBe(0.05);
    expect(dior.margin.purchasePaid).toBe(475_000);

    const prada = await post('/admin/quote', { customerId: ctx.wholesale, skuId: ctx.reedSku });
    expect(prada.channel).toBeNull(); // 唯一的渠道"不参加折扣"
    expect(prada.marginWarning).toBe(true);
    expect(prada.margin.profit).toBeLessThan(0);

    // 零售没有单独的上浮规则 → 默认官网含税价 × 1.10
    const retail = await post('/admin/quote', { customerId: ctx.retail, skuId: ctx.loveSku });
    expect(retail).toMatchObject({ priceFactor: 1.1, unitPrice: 1_100_000, ruleId: null, minMargin: 0.05 });
  });

  it('同行授信订单：下单 → 授信确认 → 自动生成 B 类任务', async () => {
    const o = await post('/admin/orders', {
      customerId: ctx.wholesale, payMode: 'credit', route: 'hk_transit',
      items: [{ skuId: ctx.loveSku, qty: 1 }, { skuId: ctx.toteSku, qty: 1 }],
    });
    expect(o.status).toBe('pending_payment');
    expect(o.goodsAmount).toBe(1_450_000);
    expect(o.orderNo).toMatch(/^W-\d{6}\d{5}$/);
    ctx.order = o.id;
    ctx.loveItem = o.items.find((i: { skuId: number }) => i.skuId === ctx.loveSku).id;
    ctx.toteItem = o.items.find((i: { skuId: number }) => i.skuId === ctx.toteSku).id;

    const paid = await post(`/admin/orders/${ctx.order}/confirm-credit`, {});
    expect(paid.status).toBe('purchasing');
    expect(paid.tasks).toHaveLength(2);
    expect(paid.tasks.every((t: { status: string; mode: string }) => t.status === 'waiting_dispatch' && t.mode === 'grab')).toBe(true);
    const credit = await get(`/admin/customers/${ctx.wholesale}/credit`);
    expect(credit.used).toBe(1_450_000);
    ctx.loveTask = paid.tasks.find((t: { orderItemId: number }) => t.orderItemId === ctx.loveItem).id;
    ctx.toteTask = paid.tasks.find((t: { orderItemId: number }) => t.orderItemId === ctx.toteItem).id;
  });

  it('抢单：新手看不到超额度任务；只能一人抢到', async () => {
    const hall = await get('/buyer/hall', ctx.novice);
    expect(hall.map((t: { id: number }) => t.id)).not.toContain(ctx.loveTask); // 预算 100 万 > 新手额度 30 万
    expect(hall.map((t: { id: number }) => t.id)).not.toContain(ctx.toteTask); // 50 万 > 30 万

    const regularHall = await get('/buyer/hall', ctx.regular);
    const loveInHall = regularHall.find((t: { id: number }) => t.id === ctx.loveTask);
    expect(loveInHall.channelName).toBe('高岛屋 日本桥店');

    const won = await post(`/buyer/tasks/${ctx.loveTask}/grab`, {}, 201, ctx.regular);
    expect(won).toMatchObject({ status: 'accepted', buyerId: ctx.regular, commission: 20_000 });
    const again = await post(`/buyer/tasks/${ctx.loveTask}/grab`, {}, 409, ctx.senior);
    expect(again.code).toBe('already_taken');
    // 别人的任务看不到
    await post(`/buyer/tasks/${ctx.loveTask}/arrive`, {}, 404, ctx.senior);
  });

  it('小票：登记号错误会被标记且不能核验通过；驳回后重新上传再核验', async () => {
    await post(`/buyer/tasks/${ctx.loveTask}/arrive`, { lat: 35.68, lng: 139.77 }, 201, ctx.regular);
    const bad = await post(`/buyer/tasks/${ctx.loveTask}/receipt`, { storeName: 'カルティエ 日本橋高島屋', paidAmount: 920_000, consumptionTax: 83_636, invoiceRegNo: 'T123' }, 201, ctx.regular);
    expect(bad.flags).toEqual(['invalid_invoice_reg_no']);
    const pending = await get('/admin/purchase-records/pending');
    expect(pending.map((p: { record: { id: number } }) => p.record.id)).toContain(bad.id);

    const refused = await post(`/admin/purchase-records/${bad.id}/verify`, { approve: true }, 400);
    expect(refused.code).toBe('invalid_invoice_reg_no');
    await post(`/admin/purchase-records/${bad.id}/verify`, { approve: false, note: '登记号不完整' });

    const good = await post(`/buyer/tasks/${ctx.loveTask}/receipt`, { storeName: 'カルティエ 日本橋高島屋', paidAmount: 920_000, consumptionTax: 83_636, invoiceRegNo: 'T1234567890123' }, 201, ctx.regular);
    expect(good.flags).toEqual([]);
    await post(`/admin/purchase-records/${good.id}/verify`, { approve: true });
    ctx.loveRecord = good.id;

    const ledger = await get('/admin/tax-ledger?status=pending_docs');
    const entry = ledger.find((l: { purchaseRecordId: number }) => l.purchaseRecordId === good.id);
    expect(entry).toMatchObject({ taxAmount: 83_636, missingDocs: ['inbound', 'export', 'tracking'] });
  });

  it('指派 → 买不到 → 重新派单 → 改为员工直接登记购买', async () => {
    await post(`/admin/tasks/${ctx.toteTask}/assign`, { buyerId: ctx.senior });
    await post(`/buyer/tasks/${ctx.toteTask}/fail`, { reason: '门店缺货' }, 201, ctx.senior);
    let o = await get(`/admin/orders/${ctx.order}`);
    expect(o.items.find((i: { id: number }) => i.id === ctx.toteItem).status).toBe('pending');
    expect(o.status).toBe('paid');

    await post(`/admin/order-items/${ctx.toteItem}/redispatch`, {});
    const dup = await post(`/admin/order-items/${ctx.toteItem}/redispatch`, {}, 409);
    expect(dup.code).toBe('task_exists');

    // 员工代买：采购主管登记，必须由另一位同事核验（职责分离）
    const lead = await staffToken('purchase_lead');
    const fin = await staffToken('finance');
    const receipt = { storeName: 'ディオール 伊勢丹新宿店', paidAmount: 475_000, consumptionTax: 43_182, invoiceRegNo: 'T9876543210123' };
    const rec = await t.call('post', `/admin/order-items/${ctx.toteItem}/purchase-records`, lead, receipt);
    expect(rec).toMatchObject({ verified: false, registeredBy: expect.any(Number) });
    await t.call('post', `/admin/order-items/${ctx.toteItem}/purchase-records`, lead, receipt, 409); // 已有凭证待核验
    o = await get(`/admin/orders/${ctx.order}`);
    expect(o.items.find((i: { id: number }) => i.id === ctx.toteItem).status).toBe('purchasing');
    const pending = await get('/admin/purchase-records/pending');
    expect(pending.find((p: { record: { id: number } }) => p.record.id === rec.id)).toMatchObject({ registeredByName: 'purchase_lead' });
    const selfVerify = await t.call('post', `/admin/purchase-records/${rec.id}/verify`, lead, { approve: true }, 403);
    expect(selfVerify.code).toBe('self_verify');
    await t.call('post', `/admin/purchase-records/${rec.id}/verify`, fin, { approve: true });
    ctx.toteRecord = rec.id;
    o = await get(`/admin/orders/${ctx.order}`);
    expect(o.status).toBe('purchased');
    expect(o.tasks.filter((t: { status: string }) => t.status === 'cancelled')).toHaveLength(1); // 等待派单的任务被取消
    expect(o.profit.purchased).toEqual({
      revenue: 1_450_000, purchasePaid: 1_395_000, taxRefund: 83_636 + 43_182, grossProfit: 1_450_000 - (1_395_000 - 126_818),
    });
  });

  it('入库 → 发货（先缺单据）→ 补录出口许可书和运单 → 台账可申报 → 导出 → 申报', async () => {
    const ib1 = await post('/admin/inbounds', { purchaseRecordId: ctx.loveRecord, warehouseCode: 'JP-TYO', photos: ['a.jpg'] });
    const ib2 = await post('/admin/inbounds', { purchaseRecordId: ctx.toteRecord, warehouseCode: 'JP-TYO' });
    expect(ib1.barcode).toMatch(/^IB-/);
    await post('/admin/inbounds', { purchaseRecordId: ctx.loveRecord, warehouseCode: 'JP-TYO' }, 409);

    let o = await get(`/admin/orders/${ctx.order}`);
    expect(o.status).toBe('inbound');
    expect(o.tasks.find((t: { id: number }) => t.id === ctx.loveTask).status).toBe('delivered');

    const s = await post('/admin/shipments', { inboundIds: [ib1.id, ib2.id], route: 'hk_transit', warehouseCode: 'JP-TYO', carrier: 'DHL', insured: true });
    expect(s.exporterName).toBe('株式会社テスト');
    expect(s).toMatchObject({ isExport: true, shipmentNo: expect.stringMatching(/^T-/) }); // 发往自营香港仓的中转单
    await post('/admin/shipments', { inboundIds: [ib1.id], route: 'hk_transit', warehouseCode: 'JP-TYO', carrier: 'DHL' }, 409);
    ctx.ib1 = ib1.id; ctx.ib2 = ib2.id; ctx.transfer = s.id;

    o = await get(`/admin/orders/${ctx.order}`);
    expect(o.status).toBe('inbound'); // 还在自己的香港仓，没发给客户
    expect(await get('/admin/inbounds/pending-shipment?warehouse=JP-TYO')).toEqual([]);
    let pending = await get('/admin/tax-ledger?status=pending_docs');
    expect(pending.every((l: { missingDocs: string[] }) => l.missingDocs.join() === 'export,tracking')).toBe(true);

    await t.call('patch', `/admin/shipments/${s.id}`, t.rootToken, { trackingNo: '1234567890', exportDeclarationNo: 'EXP-2026-0001' });
    pending = await get('/admin/tax-ledger?status=pending_docs');
    expect(pending).toHaveLength(0);

    const ready = await get('/admin/tax-ledger?status=ready');
    expect(ready).toHaveLength(2);
    const period = ready[0].period;
    expect(period).toMatch(/^\d{4}-\d{2}$/);
    const summary = await get(`/admin/tax-ledger/summary?period=${period}`);
    expect(summary).toEqual([{ status: 'ready', count: 2, amount: 126_818 }]);

    const csv = await http().get(api(`/admin/tax-ledger/export?period=${period}`)).set('Authorization', `Bearer ${t.rootToken}`);
    expect(csv.status).toBe(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    const lines = csv.text.trim().split('\n');
    expect(lines).toHaveLength(3);
    expect(lines[1]).toContain('EXP-2026-0001');

    const filed = await post('/admin/tax-ledger/file', { period, filedAt: '2027-01-31' });
    expect(filed).toEqual({ count: 2, totalTax: 126_818 });

    // 香港仓：收货前不能发；收货后发给客户（不是日本出口，不动退税台账）
    const transit = await get('/admin/shipments/in-transit?warehouse=HK-01');
    expect(transit.map((x: { id: number }) => x.id)).toEqual([ctx.transfer]);
    expect(await get('/admin/inbounds/pending-shipment?warehouse=HK-01')).toEqual([]);
    await post('/admin/shipments', { inboundIds: [ctx.ib1], route: 'hk_transit', warehouseCode: 'HK-01', carrier: 'SF' }, 409);

    // 绑定东京仓的仓库员工不能操作香港仓
    const tyo = (await get('/admin/warehouses')).find((w: { code: string }) => w.code === 'JP-TYO');
    await post('/admin/users', { name: '东京仓员工', email: 'tyo@example.com', roles: ['warehouse'], password: 'TyoStaff2026!', warehouseId: tyo.id });
    const tyoToken = (await t.call('post', '/auth/admin/login', null, { email: 'tyo@example.com', password: 'TyoStaff2026!' })).token;
    const denied = await t.call('post', `/admin/shipments/${ctx.transfer}/receive`, tyoToken, {}, 403);
    expect(denied.code).toBe('wrong_warehouse_staff');
    await t.call('get', '/admin/shipments/in-transit?warehouse=HK-01', tyoToken, undefined, 403);

    const rcv = await post(`/admin/shipments/${ctx.transfer}/receive`, { note: '箱子完好' });
    expect(rcv.receivedAt).toBeTruthy();
    await post(`/admin/shipments/${ctx.transfer}/receive`, {}, 409);
    expect(await get('/admin/shipments/in-transit?warehouse=HK-01')).toEqual([]);
    const hkStock = await get('/admin/inbounds/pending-shipment?warehouse=HK-01');
    expect(hkStock.map((x: { inbound: { id: number } }) => x.inbound.id).sort()).toEqual([ctx.ib1, ctx.ib2].sort());

    const out = await post('/admin/shipments', { inboundIds: [ctx.ib1, ctx.ib2], route: 'hk_transit', warehouseCode: 'HK-01', carrier: 'SF', trackingNo: 'SF100' });
    expect(out).toMatchObject({ isExport: false, exportDeclarationNo: null, shipmentNo: expect.stringMatching(/^S-/) });
    await post('/admin/shipments', { inboundIds: [ctx.ib1], route: 'hk_transit', warehouseCode: 'HK-01', carrier: 'SF' }, 409);
    expect((await get(`/admin/orders/${ctx.order}`)).status).toBe('shipped');
    expect(await get('/admin/inbounds/pending-shipment?warehouse=HK-01')).toEqual([]);
    const filedNow = await get('/admin/tax-ledger?status=filed');
    expect(filedNow).toHaveLength(2);
    expect(filedNow.every((l: { exportDeclarationNo: string }) => l.exportDeclarationNo === 'EXP-2026-0001')).toBe(true); // 台账仍挂在日本出口的那张单上

    await post(`/admin/orders/${ctx.order}/delivered`, {});
    const done = await post(`/admin/orders/${ctx.order}/complete`, {});
    expect(done.status).toBe('completed');
  });

  it('利润低于下限的订单需审核后才能收款', async () => {
    const o = await post('/admin/orders', { customerId: ctx.wholesale, items: [{ skuId: ctx.reedSku, qty: 1 }] });
    expect(o).toMatchObject({ status: 'quoting', needsReview: true });
    expect(o.items[0].marginWarning).toBe(true);
    await post(`/admin/orders/${o.id}/payments`, { method: 'bank', currency: 'JPY', amount: 225_000, amountJpy: 225_000 }, 409);
    const approved = await post(`/admin/orders/${o.id}/approve`, { note: '老客户，接受微亏' });
    expect(approved.status).toBe('pending_payment');
    const cancelled = await post(`/admin/orders/${o.id}/cancel`, { reason: '客户改单' });
    expect(cancelled.refund).toBeNull();
  });

  it('零售 C 类：手工报价 + 人民币 → 微信收款 → 定向派单只能给资深买手 → 超时自动改派并扣分', async () => {
    const o = await post('/admin/orders', {
      customerId: ctx.retail, items: [{ brandId: ctx.hermes, listPrice: 462_000, unitPriceOverride: 520_000, qty: 1, description: '爱马仕 Picotin 18' }],
    });
    expect(o.currency).toBe('CNY');
    expect(o.fxRate).toBeCloseTo(20.79, 2); // 21 × (1 − 1%)
    expect(o.quoteAmount).toBeCloseTo(520_000 / 20.79, 1);
    expect(o.items[0].procurement).toBe('C');

    const paid = await post(`/admin/orders/${o.id}/payments`, { method: 'wechat', currency: 'CNY', amount: 25_012.03, amountJpy: 520_000 });
    expect(paid.status).toBe('purchasing');
    const task = paid.tasks[0];
    expect(task.mode).toBe('directed');
    expect((await get('/buyer/hall', ctx.senior)).map((t: { id: number }) => t.id)).not.toContain(task.id); // 定向任务不进大厅

    const refused = await post(`/admin/tasks/${task.id}/assign`, { buyerId: ctx.novice }, 400);
    expect(refused.code).toBe('senior_required');
    await post(`/admin/tasks/${task.id}/assign`, { buyerId: ctx.senior, deadline: new Date(Date.now() - 60_000).toISOString() });

    const r = await post('/admin/tasks/process-timeouts', {});
    expect(r).toHaveLength(1);
    expect(r[0].taskId).toBe(task.id);
    const tasks = await get(`/admin/tasks?buyerId=${ctx.senior}&status=timeout`);
    expect(tasks.map((t: { id: number }) => t.id)).toContain(task.id);
    const senior = await get(`/admin/buyers/${ctx.senior}`);
    expect(senior.creditScore).toBe(95);
    const after = await get(`/admin/orders/${o.id}`);
    const next = after.tasks.find((t: { id: number }) => t.id === r[0].newTaskId);
    expect(next).toMatchObject({ status: 'waiting_dispatch', mode: 'directed' });
  });

  it('授信额度不足时拒绝', async () => {
    const small = await post('/admin/customers', { type: 'wholesale', name: '小同行', currency: 'JPY', creditLimit: 100_000 });
    const o = await post('/admin/orders', { customerId: small.id, payMode: 'credit', items: [{ skuId: ctx.toteSku, qty: 1 }] });
    const res = await post(`/admin/orders/${o.id}/confirm-credit`, {}, 400);
    expect(res.code).toBe('credit_exceeded');
    const retailCredit = await post('/admin/orders', { customerId: ctx.retail, payMode: 'credit', items: [{ skuId: ctx.toteSku, unitPriceOverride: 600_000, qty: 1 }] }, 400);
    expect(retailCredit.code).toBe('credit_not_allowed');
  });

  it('零售定金单：付够定金开始采购，尾款付清才能发货', async () => {
    const yen = (amountJpy: number) => ({ method: 'bank', currency: 'JPY', amount: amountJpy, amountJpy });
    await post('/admin/orders', { customerId: ctx.retail, payMode: 'full', depositAmount: 100_000, items: [{ skuId: ctx.toteSku, qty: 1 }] }, 400);
    const o = await post('/admin/orders', { customerId: ctx.retail, payMode: 'deposit', currency: 'JPY', items: [{ skuId: ctx.toteSku, qty: 1 }] });
    expect(o).toMatchObject({ status: 'pending_payment', payMode: 'deposit', goodsAmount: 550_000, depositAmount: 165_000 }); // 50 万 × 1.10，定金 30%
    await post(`/admin/orders/${o.id}/payments`, yen(100_000));
    expect((await get(`/admin/orders/${o.id}`)).status).toBe('pending_payment');
    await post(`/admin/orders/${o.id}/payments`, yen(65_000));
    const paid = await get(`/admin/orders/${o.id}`);
    expect(['paid', 'purchasing']).toContain(paid.status);
    expect(paid.tasks.length).toBeGreaterThan(0);                                 // 已开始采购

    const item = paid.items[0];
    const rec = await post(`/admin/order-items/${item.id}/purchase-records`, { storeName: 'ディオール 銀座', paidAmount: 500_000, consumptionTax: 45_455, invoiceRegNo: 'T1234567890123' });
    await post(`/admin/purchase-records/${rec.id}/verify`, { approve: true });   // 超级管理员可核验自己登记的（留审计）
    const ib = await post('/admin/inbounds', { purchaseRecordId: rec.id, warehouseCode: 'JP-TYO' });
    const pending = await get('/admin/inbounds/pending-shipment?warehouse=JP-TYO');
    expect(pending.find((r: { inbound: { id: number } }) => r.inbound.id === ib.id)).toMatchObject({ balanceDue: 385_000 });
    const blocked = await post('/admin/shipments', { inboundIds: [ib.id], route: 'jp_direct', warehouseCode: 'JP-TYO', carrier: 'EMS' }, 409);
    expect(blocked.code).toBe('balance_due');
    await post(`/admin/orders/${o.id}/payments`, yen(385_000));                 // 尾款
    await post(`/admin/orders/${o.id}/payments`, yen(1), 409);                    // 已付清，不再收货款
    await post('/admin/shipments', { inboundIds: [ib.id], route: 'jp_direct', warehouseCode: 'JP-TYO', carrier: 'EMS' });
  });
});
