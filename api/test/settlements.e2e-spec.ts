/** 需求单、买手佣金结算、同行对账单 端到端测试 */
import { Client } from 'pg';
import { buyerLogin, setup, TestCtx } from './helpers';

let t: TestCtx;
const tok: Record<string, string> = {};
const c: Record<string, number> = {};
const today = () => new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);

async function sql(q: string, params: unknown[] = []) {
  const u = new URL(process.env.TEST_DATABASE_URL ?? 'postgres://globalbuy:globalbuy@localhost:5432/postgres');
  u.pathname = `/${t.dbName}`;
  const cl = new Client({ connectionString: u.toString() });
  await cl.connect();
  try { return (await cl.query(q, params)).rows; } finally { await cl.end(); }
}

const staff = async (role: string) => {
  const email = `${role}@example.com`;
  await t.call('post', '/admin/users', t.rootToken, { name: role, email, roles: [role], password: 'Staffpass123' });
  tok[role] = (await t.call('post', '/auth/admin/login', null, { email, password: 'Staffpass123' })).token;
};

/** 让一个已付款订单的 B 类明细走完：抢单 → 到店 → 小票 → 核验 → 入库，返回入库 id */
async function buyAndReceive(orderId: number, paidRatio = 0.95) {
  const o = await t.call('get', `/admin/orders/${orderId}`, t.rootToken);
  const ids: number[] = [];
  for (const task of o.tasks.filter((x: { status: string }) => x.status === 'waiting_dispatch')) {
    await t.call('post', `/buyer/tasks/${task.id}/grab`, tok.buyer, {});
    await t.call('post', `/buyer/tasks/${task.id}/arrive`, tok.buyer, {});
    const paid = Math.round(task.budget * paidRatio);
    const rec = await t.call('post', `/buyer/tasks/${task.id}/receipt`, tok.buyer, {
      storeName: '百货店', paidAmount: paid, consumptionTax: Math.round((paid * 10) / 110), invoiceRegNo: 'T1234567890123',
    });
    await t.call('post', `/admin/purchase-records/${rec.id}/verify`, tok.finance, { approve: true });
    const ib = await t.call('post', '/admin/inbounds', t.rootToken, { purchaseRecordId: rec.id, warehouseCode: 'JP-TYO' });
    ids.push(ib.id);
  }
  return ids;
}

beforeAll(async () => {
  t = await setup();
  for (const r of ['cs', 'finance', 'purchase_lead', 'wholesale_manager', 'warehouse']) await staff(r);
  const brands = await t.call('get', '/admin/brands', t.rootToken);
  c.dior = brands.find((b: { nameEn: string }) => b.nameEn === 'Dior').id;
  c.cartier = brands.find((b: { nameEn: string }) => b.nameEn === 'Cartier').id;
  const ch = await t.call('post', '/admin/channels', t.rootToken, { name: '伊势丹 新宿店', kind: 'department_store', city: '东京' });
  await t.call('post', `/admin/channels/${ch.id}/discounts`, t.rootToken, { brandId: c.dior, discountRate: 0.05 });
  c.toteSku = (await t.call('post', '/admin/products', t.rootToken, { brandId: c.dior, name: 'Book Tote 中号', skus: [{ listPrice: 500_000 }] })).skus[0].id;
  c.loveSku = (await t.call('post', '/admin/products', t.rootToken, { brandId: c.cartier, name: 'LOVE 手镯', skus: [{ listPrice: 1_000_000 }] })).skus[0].id;
  c.customer = (await t.call('post', '/admin/customers', t.rootToken, { type: 'wholesale', name: '上海某买手店', currency: 'JPY', creditLimit: 5_000_000 })).id;
  c.buyer = (await t.call('post', '/admin/buyers', t.rootToken, { name: '买手甲', phone: '090-1000-0001', city: '东京', level: 3, perOrderLimit: 2_000_000, commissionRate: 0.02 })).id;
  tok.buyer = await buyerLogin(t, '090-1000-0001');
});
afterAll(async () => { await t?.close(); });

describe('需求单（发图找货）', () => {
  it('客服录入 → 认领 → 报价（超出客户最高价时提示）→ 转订单', async () => {
    const d = await t.call('post', '/admin/demands', tok.cs, {
      customerId: c.customer, brandId: c.dior, description: '客户发图：迪奥托特包 中号 刺绣款', images: ['wx-1.jpg'], maxPrice: 440_000,
    });
    expect(d).toMatchObject({ status: 'open', requestNo: expect.stringMatching(/^D-/) });
    const claimed = await t.call('post', `/admin/demands/${d.id}/claim`, tok.cs, {});
    expect(claimed.assigneeId).not.toBeNull();
    const mine = await t.call('get', '/admin/demands?mine=1', tok.cs);
    expect(mine.map((x: { id: number }) => x.id)).toContain(d.id);

    const q = await t.call('post', `/admin/demands/${d.id}/quote`, tok.cs, { skuId: c.toteSku, note: '伊势丹有货' });
    expect(q.demand).toMatchObject({ status: 'quoted', unitPrice: 450_000, listPrice: 500_000 });
    expect(q.overMaxPrice).toBe(true);
    expect(q.quote).toMatchObject({ channel: null, margin: null }); // 客服看不到采购渠道和利润

    await t.call('post', `/admin/demands/${d.id}/convert`, tok.warehouse, { payMode: 'credit' }, 403);
    const order = await t.call('post', `/admin/demands/${d.id}/convert`, tok.cs, { payMode: 'credit', route: 'hk_transit' });
    expect(order).toMatchObject({ status: 'pending_payment', goodsAmount: 450_000, remark: `需求单 ${d.requestNo}` });
    expect(order.items[0].demandId).toBe(d.id);
    c.order1 = order.id;
    const after = await t.call('get', `/admin/demands/${d.id}`, tok.cs);
    expect(after).toMatchObject({ status: 'ordered', orderId: order.id });
    await t.call('post', `/admin/demands/${d.id}/convert`, tok.cs, {}, 409);
  });

  it('报价超过 24 小时不能转订单', async () => {
    const d = await t.call('post', '/admin/demands', tok.cs, { customerId: c.customer, description: '卡地亚手镯', brandId: c.cartier });
    await t.call('post', `/admin/demands/${d.id}/quote`, tok.cs, { skuId: c.loveSku });
    await sql(`update demand_requests set quoted_at = now() - interval '25 hours' where id = $1`, [d.id]);
    const r = await t.call('post', `/admin/demands/${d.id}/convert`, tok.cs, {}, 400);
    expect(r.code).toBe('quote_expired');
    await t.call('post', `/admin/demands/${d.id}/close`, tok.cs, { reason: '客户放弃' });
  });

  it('暂时买不到 → 排队（按登记先后）→ 关闭', async () => {
    const a = await t.call('post', '/admin/demands', tok.cs, { customerId: c.customer, description: '爱马仕 Picotin 18 金扣' });
    const b = await t.call('post', '/admin/demands', tok.cs, { customerId: c.customer, description: '爱马仕 Picotin 18 银扣' });
    await t.call('post', `/admin/demands/${b.id}/wait`, tok.cs, { note: '配货排队' });
    await t.call('post', `/admin/demands/${a.id}/wait`, tok.cs, {});
    const queue = await t.call('get', '/admin/demands?status=waiting', tok.cs);
    expect(queue.map((x: { id: number }) => x.id)).toEqual([a.id, b.id]);
    await t.call('post', `/admin/demands/${a.id}/close`, tok.cs, { reason: '客户取消' });
    await t.call('post', `/admin/demands/${a.id}/close`, tok.cs, { reason: '重复' }, 409);
  });
});

describe('取消单件会减少应收与授信占用', () => {
  it('两件的授信单取消一件', async () => {
    const o = await t.call('post', '/admin/orders', tok.cs, { customerId: c.customer, payMode: 'credit', items: [{ skuId: c.toteSku, qty: 1 }, { skuId: c.loveSku, qty: 1 }] });
    await t.call('post', `/admin/orders/${o.id}/confirm-credit`, tok.finance, {});
    expect((await t.call('get', `/admin/customers/${c.customer}/credit`, tok.finance)).used).toBe(1_450_000);
    const loveItem = o.items.find((i: { skuId: number }) => i.skuId === c.loveSku);
    const r = await t.call('post', `/admin/order-items/${loveItem.id}/cancel`, tok.cs, { reason: '客户改单' });
    expect(r).toMatchObject({ amountReduced: 1_000_000, refund: null }); // 授信单没有实收，不产生退款
    expect((await t.call('get', `/admin/orders/${o.id}`, tok.cs)).goodsAmount).toBe(450_000);
    expect((await t.call('get', `/admin/customers/${c.customer}/credit`, tok.finance)).used).toBe(450_000);
    await t.call('post', `/admin/orders/${o.id}/cancel`, tok.cs, { reason: '整单取消' }, 409); // 已开始采购，只能逐件取消
    const tote = o.items.find((i: { skuId: number }) => i.skuId === c.toteSku);
    await t.call('post', `/admin/order-items/${tote.id}/cancel`, tok.cs, { reason: '整单取消' });
    expect((await t.call('get', `/admin/customers/${c.customer}/credit`, tok.finance)).used).toBe(0);
  });
});

describe('买手佣金结算 与 同行对账单', () => {
  it('两张授信单走完采购、入库、发货', async () => {
    c.order2 = (await t.call('post', '/admin/orders', tok.cs, { customerId: c.customer, payMode: 'credit', items: [{ skuId: c.loveSku, qty: 1 }] })).id;
    await t.call('post', `/admin/orders/${c.order1}/confirm-credit`, tok.finance, {});
    await t.call('post', `/admin/orders/${c.order2}/confirm-credit`, tok.wholesale_manager, {});
    const ibs = [...await buyAndReceive(c.order1), ...await buyAndReceive(c.order2)];
    await t.call('patch', `/admin/orders/${c.order2}/shipping-fee`, tok.warehouse, { shippingFee: 20_000 });
    await t.call('post', '/admin/shipments', tok.warehouse, {
      inboundIds: ibs, route: 'jp_direct', warehouseCode: 'JP-TYO', carrier: 'DHL', trackingNo: 'DHL1', exportDeclarationNo: 'EXP1',
    });
    for (const id of [c.order1, c.order2]) expect((await t.call('get', `/admin/orders/${id}`, tok.cs)).status).toBe('shipped');
  });

  it('买手端：交货后显示待结算佣金', async () => {
    const e = await t.call('get', '/buyer/earnings', tok.buyer);
    expect(e.unsettled).toEqual({ tasks: 2, commission: 10_000 + 20_000 });
    expect(e.inProgress.tasks).toBe(0);
    expect(e.statements).toEqual([]);
  });

  it('生成佣金草稿 → 移除 / 作废后可重新生成；同一任务不会重复结算', async () => {
    await t.call('post', '/admin/settlements/buyer-commissions/generate', tok.cs, { from: today(), to: today() }, 403);
    const [draft] = await t.call('post', '/admin/settlements/buyer-commissions/generate', tok.purchase_lead, { from: today(), to: today() });
    expect(draft).toMatchObject({ kind: 'buyer_commission', status: 'draft', amount: 30_000, partyName: '买手甲' });
    expect(draft.lines).toHaveLength(2);
    expect(await t.call('post', '/admin/settlements/buyer-commissions/generate', tok.purchase_lead, { from: today(), to: today() })).toEqual([]);

    const smaller = await t.call('delete', `/admin/settlements/${draft.id}/lines/${draft.lines[0].id}`, tok.purchase_lead);
    expect(smaller.amount).toBe(30_000 - draft.lines[0].amount);
    await t.call('delete', `/admin/settlements/${draft.id}`, tok.purchase_lead);
    const [again] = await t.call('post', '/admin/settlements/buyer-commissions/generate', tok.purchase_lead, { from: today(), to: today() });
    expect(again.amount).toBe(30_000);
    c.bc = again.id;
  });

  it('扣款调整 → 财务确认 → 买手可见 → 付款', async () => {
    const adj = await t.call('post', `/admin/settlements/${c.bc}/adjustments`, tok.purchase_lead, { description: '超时扣款', amount: -2_000 });
    expect(adj.amount).toBe(28_000);
    await t.call('get', `/buyer/settlements/${c.bc}`, tok.buyer, undefined, 404); // 草稿买手看不到
    await t.call('post', `/admin/settlements/${c.bc}/confirm`, tok.purchase_lead, {}, 403);
    await t.call('post', `/admin/settlements/${c.bc}/confirm`, tok.finance, {});
    await t.call('post', `/admin/settlements/${c.bc}/adjustments`, tok.finance, { description: 'x', amount: 1 }, 409); // 确认后不能改

    const mine = await t.call('get', `/buyer/settlements/${c.bc}`, tok.buyer);
    expect(mine).toMatchObject({ amount: 28_000, status: 'confirmed' });
    expect(mine.lines).toHaveLength(3);
    expect((await t.call('get', '/buyer/earnings', tok.buyer)).unsettled.tasks).toBe(0);

    const over = await t.call('post', `/admin/settlements/${c.bc}/payments`, tok.finance, { amount: 30_000, method: 'bank' }, 400);
    expect(over.code).toBe('overpaid');
    const paid = await t.call('post', `/admin/settlements/${c.bc}/payments`, tok.finance, { amount: 28_000, method: 'bank', reference: '振込 1206' });
    expect(paid).toMatchObject({ status: 'paid', paidAmount: 28_000, outstanding: 0 });
  });

  it('同行对账单：生成 → 折让 → 确认 → 部分收款按订单顺序冲账 → 收齐后结平', async () => {
    expect((await t.call('get', `/admin/customers/${c.customer}/credit`, tok.finance)).used).toBe(1_450_000);
    const [st] = await t.call('post', '/admin/settlements/wholesale-statements/generate', tok.wholesale_manager, { from: today(), to: today() });
    expect(st).toMatchObject({ kind: 'wholesale_statement', amount: 450_000 + 1_000_000 + 20_000, partyName: '上海某买手店' });
    expect(st.lines.map((l: { orderId: number }) => l.orderId)).toEqual([c.order1, c.order2]);

    await t.call('post', `/admin/settlements/${st.id}/adjustments`, tok.wholesale_manager, { description: '月度折让', amount: -10_000 });
    await t.call('post', `/admin/settlements/${st.id}/confirm`, tok.finance, {});

    const p1 = await t.call('post', `/admin/settlements/${st.id}/payments`, tok.finance, { amount: 500_000, method: 'bank', reference: '入金1' });
    expect(p1).toMatchObject({ status: 'partially_paid', outstanding: 960_000 });
    expect(p1.payments[0].allocation.allocations).toEqual([
      { orderId: c.order1, goods: 450_000, shipping: 0 }, { orderId: c.order2, goods: 50_000, shipping: 0 },
    ]);
    expect((await t.call('get', `/admin/orders/${c.order1}`, tok.cs)).paidJpy).toBe(450_000);
    expect((await t.call('get', `/admin/customers/${c.customer}/credit`, tok.finance)).used).toBe(950_000);

    const p2 = await t.call('post', `/admin/settlements/${st.id}/payments`, tok.finance, { amount: 960_000, method: 'bank', reference: '入金2' });
    expect(p2.status).toBe('paid');
    expect(p2.payments[1].allocation.writeOffs).toEqual([{ orderId: c.order2, goods: 0, shipping: 10_000 }]);
    const o2 = await t.call('get', `/admin/orders/${c.order2}`, tok.cs);
    expect(o2).toMatchObject({ paidJpy: 1_000_000, shippingPaidJpy: 20_000 });
    expect(o2.payments.some((p: { method: string }) => p.method === 'statement_adjustment')).toBe(true);
    expect((await t.call('get', `/admin/customers/${c.customer}/credit`, tok.finance)).used).toBe(0);

    const csv = await t.http().get(`/api/admin/settlements/${st.id}/export`).set('Authorization', `Bearer ${tok.finance}`);
    expect(csv.status).toBe(200);
    expect(csv.text).toContain('对账单');
    expect(csv.text).toContain('月度折让');

    // 已出账的订单不会再次进入对账单
    expect(await t.call('post', '/admin/settlements/wholesale-statements/generate', tok.finance, { from: today(), to: today() })).toEqual([]);
  });
});

describe('后台界面用到的查询接口', () => {
  it('工作台：所有员工可看，数字与当前数据一致', async () => {
    const d = await t.call('get', '/admin/dashboard', tok.warehouse);
    expect(d.todayOrders.wholesale).toBe(d.todayOrders.total);
    expect(d.todayOrders.total).toBeGreaterThanOrEqual(3);
    expect(d.inbound).toEqual({ pending: 0, today: 2 });
    expect(d.tax.ready).toBeGreaterThan(0);
    expect(d.procurementToday.B).toBeGreaterThan(0);
    expect(Array.isArray(d.actions)).toBe(true);
  });

  it('订单列表带客户名和首件商品；可按单号 / 客户搜索；详情带退税单据链', async () => {
    const list = await t.call('get', '/admin/orders?q=买手店', tok.cs);
    const o1 = list.find((o: { id: number }) => o.id === c.order1);
    expect(o1).toMatchObject({ customerName: '上海某买手店', customerType: 'wholesale', itemCount: 1, firstItem: expect.stringContaining('迪奥托特包') });
    expect(await t.call('get', '/admin/orders?q=不存在的客户', tok.cs)).toEqual([]);
    const d = await t.call('get', `/admin/orders/${c.order2}`, tok.cs);
    expect(d.customer.name).toBe('上海某买手店');
    expect(d.tasks[0]).toMatchObject({ buyerName: '买手甲', channelName: null });
    expect(d.taxChain[0]).toMatchObject({ verified: true, ledgerStatus: 'ready', exportDeclarationNo: 'EXP1', trackingNo: 'DHL1' });
  });

  it('任务列表带买手和品牌；候选买手：定向任务只推荐资深，同店频繁购买的排除', async () => {
    const tasks = await t.call('get', '/admin/tasks?status=delivered', tok.purchase_lead);
    expect(tasks[0]).toMatchObject({ buyerName: '买手甲', overdue: false });
    expect(tasks.map((x: { brandName: string }) => x.brandName)).toContain('卡地亚');

    const senior = (await t.call('post', '/admin/buyers', tok.purchase_lead, { name: '资深乙', phone: '090-2000-0002', city: '东京', level: 5, perOrderLimit: 3_000_000, commissionRate: 0.02, brandIds: [c.cartier] })).id;
    const o = await t.call('post', '/admin/orders', tok.cs, { customerId: c.customer, payMode: 'credit', items: [{ skuId: c.loveSku, qty: 1, procurement: 'C' }] });
    await t.call('post', `/admin/orders/${o.id}/confirm-credit`, tok.finance, {});
    const task = (await t.call('get', `/admin/orders/${o.id}`, tok.cs)).tasks[0];
    expect(task.mode).toBe('directed');
    const cands = await t.call('get', `/admin/tasks/${task.id}/candidates`, tok.purchase_lead);
    expect(cands.map((x: { id: number }) => x.id)).toEqual([senior]);
    expect(cands[0]).toMatchObject({ brandRelation: true, excluded: false, successRate: null });

    await sql(`update buyers set level = 5 where id = $1`, [c.buyer]);
    await sql(`update buyer_tasks set channel_id = (select id from purchase_channels limit 1)`);
    await sql(`update buyer_tasks set accepted_at = now() where buyer_id = $1`, [c.buyer]);
    // 买手甲近 30 天在同一门店买卡地亚 1 次：不排除；达到 3 次后排除
    const before = await t.call('get', `/admin/tasks/${task.id}/candidates`, tok.purchase_lead);
    expect(before.find((x: { id: number }) => x.id === c.buyer)).toMatchObject({ recentSameStore: 1, excluded: false, successRate: 1 });
    await sql(`update order_items set brand_id = $1`, [c.cartier]);
    await sql(`update buyer_tasks set buyer_id = $1, status = 'delivered', accepted_at = now()
      where id = (select min(id) from buyer_tasks where status = 'cancelled')`, [c.buyer]);
    const after = await t.call('get', `/admin/tasks/${task.id}/candidates`, tok.purchase_lead);
    expect(after[after.length - 1]).toMatchObject({ id: c.buyer, excluded: true });
  });

  it('待入库与缺单据发货单', async () => {
    expect(await t.call('get', '/admin/purchase-records/pending-inbound', tok.warehouse)).toEqual([]);
    const all = await t.call('get', '/admin/shipments', tok.finance);
    expect(all[0]).toMatchObject({ trackingNo: 'DHL1', itemCount: 2 });
    expect(await t.call('get', '/admin/shipments?missingDocs=1', tok.warehouse)).toEqual([]);
  });
});
