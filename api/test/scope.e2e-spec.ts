/** 数据范围：一人多角色、客户归属（客服 / 客户经理只看自己的和公共池）、利润按角色隐藏 */
import { setup, TestCtx } from './helpers';

let t: TestCtx;
const tok: Record<string, string> = {};
const id: Record<string, number> = {};

const staff = async (key: string, roles: string[]) => {
  const email = `${key}@example.com`;
  const u = await t.call('post', '/admin/users', t.rootToken, { name: key, email, roles, password: 'Staffpass123' });
  id[key] = u.id;
  tok[key] = (await t.call('post', '/auth/admin/login', null, { email, password: 'Staffpass123' })).token;
};

beforeAll(async () => {
  t = await setup();
  await staff('cs1', ['cs']);
  await staff('cs2', ['cs']);
  await staff('mgr', ['wholesale_manager']);
  await staff('csfin', ['finance', 'cs']);
  await staff('fin', ['finance']);
  await staff('wh', ['warehouse']);
  await staff('wh2', ['warehouse']);
  const brands = await t.call('get', '/admin/brands', t.rootToken);
  const dior = brands.find((b: { nameEn: string }) => b.nameEn === 'Dior').id;
  const ch = await t.call('post', '/admin/channels', t.rootToken, { name: '伊势丹 新宿店', kind: 'department_store', city: '东京' });
  await t.call('post', `/admin/channels/${ch.id}/discounts`, t.rootToken, { brandId: dior, discountRate: 0.05 });
  id.sku = (await t.call('post', '/admin/products', t.rootToken, { brandId: dior, name: 'Book Tote 中号', skus: [{ listPrice: 500_000 }] })).skus[0].id;
});
afterAll(async () => { await t?.close(); });

describe('一人多角色', () => {
  it('角色取并集；超级管理员不与其他角色并存；改角色后旧令牌失效', async () => {
    const me = await t.call('get', '/auth/me', tok.csfin);
    expect(me.roles).toEqual(['cs', 'finance']);
    await t.call('get', '/admin/settlements', tok.csfin);          // 财务权限
    await t.call('get', '/admin/settlements', tok.cs1, undefined, 403);
    const u = await t.call('patch', `/admin/users/${id.wh}`, t.rootToken, { roles: ['super_admin', 'warehouse'] });
    expect(u.roles).toEqual(['super_admin']);
    await t.call('get', '/auth/me', tok.wh, undefined, 401);
    await t.call('post', '/admin/users', t.rootToken, { name: 'x', email: 'x@example.com', roles: [], password: 'Staffpass123' }, 400);
  });
});

describe('客户归属', () => {
  it('客服建的客户归自己；同事看不到；公共池大家可见可认领', async () => {
    id.c1 = (await t.call('post', '/admin/customers', tok.cs1, { type: 'wholesale', name: '客服1的客户', currency: 'JPY' })).id;
    id.pool = (await t.call('post', '/admin/customers', t.rootToken, { type: 'retail', name: '公共池客户' })).id;
    expect((await t.call('get', `/admin/customers/${id.c1}`, tok.cs1)).ownerName).toBe('cs1');

    const seen2 = (await t.call('get', '/admin/customers', tok.cs2)).map((c: { id: number }) => c.id);
    expect(seen2).toContain(id.pool);
    expect(seen2).not.toContain(id.c1);
    const denied = await t.call('get', `/admin/customers/${id.c1}`, tok.cs2, undefined, 403);
    expect(denied.code).toBe('not_your_customer');
    await t.call('post', '/admin/orders', tok.cs2, { customerId: id.c1, payMode: 'full', items: [{ skuId: id.sku, qty: 1 }] }, 403);
    await t.call('patch', `/admin/customers/${id.c1}`, tok.cs2, { name: '改名' }, 403);

    // 只能把客户分给自己；主管可以转给别人
    await t.call('patch', `/admin/customers/${id.pool}`, tok.cs2, { ownerId: id.cs1 }, 403);
    const claimed = await t.call('post', `/admin/customers/${id.pool}/claim`, tok.cs2, {});
    expect(claimed.ownerId).toBe(id.cs2);
    await t.call('post', `/admin/customers/${id.pool}/claim`, tok.cs1, {}, 403); // 已归别人，cs1 也看不到了
    expect((await t.call('get', '/admin/customers?owner=mine', tok.cs2)).map((c: { id: number }) => c.id)).toEqual([id.pool]);

    await t.call('patch', `/admin/customers/${id.pool}`, t.rootToken, { ownerId: id.wh2 }, 400); // 负责人必须是客服 / 客户经理
    await t.call('patch', `/admin/customers/${id.pool}`, t.rootToken, { ownerId: id.mgr });
    await t.call('get', `/admin/customers/${id.pool}`, tok.cs2, undefined, 403);
    await t.call('get', `/admin/customers/${id.pool}`, tok.mgr);
    // 兼任财务的客服不受范围限制
    expect((await t.call('get', '/admin/customers', tok.csfin)).length).toBe(2);
  });

  it('订单列表、详情也按客户归属', async () => {
    const o = await t.call('post', '/admin/orders', tok.cs1, { customerId: id.c1, payMode: 'full', items: [{ skuId: id.sku, qty: 1 }] });
    id.order = o.id;
    expect((await t.call('get', '/admin/orders', tok.cs2)).map((x: { id: number }) => x.id)).not.toContain(o.id);
    await t.call('get', `/admin/orders/${o.id}`, tok.cs2, undefined, 403);
    await t.call('post', `/admin/orders/${o.id}/cancel`, tok.cs2, { reason: 'x' }, 403);
  });
});

describe('利润按角色隐藏', () => {
  it('客服看不到利润、采购预算、渠道；财务能看到', async () => {
    const mine = await t.call('get', `/admin/orders/${id.order}`, tok.cs1);
    expect(mine.profit).toBeNull();
    expect(mine.items[0].estMargin).toBeNull();
    const fin = await t.call('get', `/admin/orders/${id.order}`, tok.csfin);
    expect(fin.profit).not.toBeNull();
    expect(fin.items[0].estMargin).toEqual(expect.any(Number));

    expect(await t.call('post', '/admin/quote', tok.cs1, { customerId: id.c1, skuId: id.sku })).toMatchObject({ channel: null, margin: null });
    const full = await t.call('post', '/admin/quote', tok.csfin, { customerId: id.c1, skuId: id.sku });
    expect(full.channel).toMatchObject({ channelName: '伊势丹 新宿店' });
  });
});

describe('授信申请', () => {
  it('客户经理申请 → 财务批（≤200 万）；超过 200 万需超级管理员；不能批自己的；调低直接生效', async () => {
    const c = await t.call('post', '/admin/customers', tok.mgr, { type: 'wholesale', name: '杭州同行', currency: 'JPY', creditLimit: 1_000_000 });
    expect(c.creditLimit).toBe(0);
    expect(c.creditRequest).toMatchObject({ status: 'pending', requestedLimit: 1_000_000 });
    await t.call('post', `/admin/customers/${c.id}/credit-requests`, tok.mgr, { requestedLimit: 1_200_000 }, 409); // 已有待审批
    await t.call('post', `/admin/credit-requests/${c.creditRequest.id}/decide`, tok.mgr, { approve: true }, 403);  // 客户经理不能审批
    await t.call('post', `/admin/credit-requests/${c.creditRequest.id}/decide`, tok.fin, { approve: true });
    expect((await t.call('get', `/admin/customers/${c.id}`, tok.mgr)).creditLimit).toBe(1_000_000);

    // 超过审批线：财务批不了，超级管理员可以
    const big = await t.call('post', `/admin/customers/${c.id}/credit-requests`, tok.mgr, { requestedLimit: 5_000_000, reason: '年底备货' });
    expect(big).toMatchObject({ status: 'pending', needsSuperAdmin: true });
    expect((await t.call('post', `/admin/credit-requests/${big.id}/decide`, tok.fin, { approve: true }, 403)).code).toBe('needs_super_admin');
    const dash = await t.call('get', '/admin/dashboard', tok.fin);
    expect(dash.actions.some((a: { kind: string; refId: number }) => a.kind === 'credit_request' && a.refId === big.id)).toBe(true);
    expect((await t.call('get', '/admin/dashboard', tok.mgr)).actions.some((a: { kind: string }) => a.kind === 'credit_request')).toBe(false);
    await t.call('post', `/admin/credit-requests/${big.id}/decide`, t.rootToken, { approve: true, note: '老客户' });
    expect((await t.call('get', `/admin/customers/${c.id}/credit`, tok.fin)).creditLimit).toBe(5_000_000);

    // 财务自己提的申请要另一位财务批
    const own = await t.call('post', `/admin/customers/${c.id}/credit-requests`, tok.fin, { requestedLimit: 5_500_000 });
    expect((await t.call('post', `/admin/credit-requests/${own.id}/decide`, tok.fin, { approve: true }, 403)).code).toBe('self_approve');
    await t.call('post', `/admin/credit-requests/${own.id}/cancel`, tok.mgr, {}, 403); // 只能撤回自己的
    expect((await t.call('post', `/admin/credit-requests/${own.id}/cancel`, tok.fin, {})).status).toBe('cancelled');

    // 调低直接生效；驳回不改额度
    expect(await t.call('post', `/admin/customers/${c.id}/credit-requests`, tok.mgr, { requestedLimit: 800_000 })).toMatchObject({ status: 'approved' });
    const rej = await t.call('post', `/admin/customers/${c.id}/credit-requests`, tok.mgr, { requestedLimit: 900_000 });
    await t.call('post', `/admin/credit-requests/${rej.id}/decide`, tok.fin, { approve: false, note: '回款慢' });
    expect((await t.call('get', `/admin/customers/${c.id}`, tok.mgr)).creditLimit).toBe(800_000);

    const hist = await t.call('get', `/admin/credit-requests?customerId=${c.id}`, tok.mgr);
    expect(hist.map((r: { status: string }) => r.status)).toEqual(['rejected', 'approved', 'cancelled', 'approved', 'approved']);
    expect(hist[0]).toMatchObject({ requestedByName: 'mgr', decidedByName: 'fin', decisionNote: '回款慢' });
    // 零售客户不能授信；别人的客户看不到
    await t.call('post', `/admin/customers/${id.pool}/credit-requests`, tok.mgr, { requestedLimit: 1 }, 400);
    await t.call('get', `/admin/credit-requests?customerId=${c.id}`, tok.cs1, undefined, 403);
  });
});

describe('买手等级', () => {
  it('1–5 级，按等级默认额度和佣金；定向任务只给 4 级以上', async () => {
    const b = await t.call('post', '/admin/buyers', t.rootToken, { name: '新买手', phone: '090-5555-0001', city: '东京' });
    expect(b).toMatchObject({ level: 1, perOrderLimit: 300_000, commissionRate: 0.02 });
    const up = await t.call('patch', `/admin/buyers/${b.id}`, t.rootToken, { level: 4 });
    expect(up).toMatchObject({ level: 4, perOrderLimit: 2_000_000, commissionRate: 0.0275 });
    const custom = await t.call('patch', `/admin/buyers/${b.id}`, t.rootToken, { level: 5, perOrderLimit: 5_000_000 });
    expect(custom).toMatchObject({ level: 5, perOrderLimit: 5_000_000, commissionRate: 0.03 });
    await t.call('patch', `/admin/buyers/${b.id}`, t.rootToken, { level: 6 }, 400);
  });
});
