/** 登录与权限端到端测试 */
import { Client } from 'pg';
import { buyerLogin, ROOT_PASSWORD, setup, TestCtx } from './helpers';

let t: TestCtx;
beforeAll(async () => { t = await setup(); });
afterAll(async () => { await t?.close(); });

const staff = async (role: string, email: string, password = 'Staffpass123') => {
  await t.call('post', '/admin/users', t.rootToken, { name: role, email, roles: [role], password });
  const r = await t.call('post', '/auth/admin/login', null, { email, password });
  return r.token as string;
};

describe('员工登录', () => {
  it('未登录不能访问后台；健康检查不需要登录', async () => {
    const res = await t.http().get('/api/admin/brands');
    expect(res.status).toBe(401);
    expect((await t.http().get('/health')).status).toBe(200);
  });

  it('伪造或篡改的令牌无效', async () => {
    const [h, b] = t.rootToken.split('.');
    const forged = `${h}.${Buffer.from(JSON.stringify({ sub: 1, typ: 'admin', ver: 0, role: 'super_admin', iat: 0, exp: 9999999999 })).toString('base64url')}.${t.rootToken.split('.')[2]}`;
    await t.call('get', '/admin/brands', forged, undefined, 401);
    await t.call('get', '/admin/brands', `${h}.${b}.xxxx`, undefined, 401);
  });

  it('邮箱不区分大小写；/auth/me 返回当前员工', async () => {
    const r = await t.call('post', '/auth/admin/login', null, { email: 'ROOT@example.com', password: ROOT_PASSWORD });
    const me = await t.call('get', '/auth/me', r.token);
    expect(me).toMatchObject({ type: 'admin', email: 'root@example.com', roles: ['super_admin'] });
    expect(me.passwordHash).toBeUndefined();
  });

  it('弱密码不能建账号；连续输错 5 次锁定 15 分钟', async () => {
    const weak = await t.call('post', '/admin/users', t.rootToken, { name: 'x', email: 'weak@example.com', roles: ['cs'], password: 'short' }, 400);
    expect(weak.code).toBe('weak_password');
    await t.call('post', '/admin/users', t.rootToken, { name: '锁定测试', email: 'lock@example.com', roles: ['cs'], password: 'Lockpass123' });
    for (let i = 0; i < 4; i++) await t.call('post', '/auth/admin/login', null, { email: 'lock@example.com', password: 'wrong' }, 401);
    const fifth = await t.call('post', '/auth/admin/login', null, { email: 'lock@example.com', password: 'wrong' }, 401);
    expect(fifth.message).toContain('锁定');
    const correct = await t.call('post', '/auth/admin/login', null, { email: 'lock@example.com', password: 'Lockpass123' }, 401);
    expect(correct.message).toContain('分钟后再试');
  });

  it('改密码 / 退出全部设备 / 改角色后旧令牌失效', async () => {
    const tok = await staff('cs', 'cs1@example.com');
    await t.call('get', '/admin/brands', tok);
    const changed = await t.call('post', '/auth/password', tok, { oldPassword: 'Staffpass123', newPassword: 'Newpass4567' });
    expect(changed.reloginRequired).toBe(true);
    await t.call('get', '/admin/brands', tok, undefined, 401);

    const tok2 = (await t.call('post', '/auth/admin/login', null, { email: 'cs1@example.com', password: 'Newpass4567' })).token;
    await t.call('post', '/auth/logout-all', tok2);
    await t.call('get', '/admin/brands', tok2, undefined, 401);

    const tok3 = (await t.call('post', '/auth/admin/login', null, { email: 'cs1@example.com', password: 'Newpass4567' })).token;
    const users = await t.call('get', '/admin/users', t.rootToken);
    const cs1 = users.find((u: { email: string }) => u.email === 'cs1@example.com');
    await t.call('patch', `/admin/users/${cs1.id}`, t.rootToken, { roles: ['finance'] });
    await t.call('get', '/admin/brands', tok3, undefined, 401);

    await t.call('patch', `/admin/users/${cs1.id}`, t.rootToken, { active: false });
    await t.call('post', '/auth/admin/login', null, { email: 'cs1@example.com', password: 'Newpass4567' }, 401);
  });

  it('不能停用自己', async () => {
    const me = await t.call('get', '/auth/me', t.rootToken);
    const r = await t.call('patch', `/admin/users/${me.id}`, t.rootToken, { active: false }, 400);
    expect(r.code).toBe('cannot_change_self');
  });
});

describe('角色权限', () => {
  let warehouse: string, cs: string, finance: string;
  beforeAll(async () => {
    warehouse = await staff('warehouse', 'wh@example.com');
    cs = await staff('cs', 'cs2@example.com');
    finance = await staff('finance', 'fin@example.com');
  });

  it('仓库：能看待发货，不能看退税台账、不能改报价规则、不能管员工', async () => {
    await t.call('get', '/admin/inbounds/pending-shipment', warehouse);
    const r = await t.call('get', '/admin/tax-ledger', warehouse, undefined, 403);
    expect(r.code).toBe('forbidden');
    await t.call('post', '/admin/price-rules', warehouse, { brandId: 1, customerType: 'retail', priceFactor: 1.05 }, 403);
    await t.call('get', '/admin/users', warehouse, undefined, 403);
    await t.call('get', '/admin/brands', warehouse); // 品牌目录所有员工可看
  });

  it('客服能建客户，但不能动授信额度和保证金；授信额度只能走申请', async () => {
    const c = await t.call('post', '/admin/customers', cs, { type: 'wholesale', name: '同行X' });
    const r = await t.call('patch', `/admin/customers/${c.id}`, cs, { creditLimit: 5_000_000 }, 400);
    expect(r.code).toBe('use_credit_request');
    expect((await t.call('patch', `/admin/customers/${c.id}`, finance, { creditLimit: 5_000_000 }, 400)).code).toBe('use_credit_request');
    await t.call('post', `/admin/customers/${c.id}/credit-requests`, cs, { requestedLimit: 1_000_000 }, 403);
    expect((await t.call('patch', `/admin/customers/${c.id}`, cs, { deposit: 100_000 }, 400)).code).toBe('forbidden_field');
    await t.call('patch', `/admin/customers/${c.id}`, cs, { phone: '021-0000' });
    expect((await t.call('patch', `/admin/customers/${c.id}`, finance, { deposit: 100_000 })).deposit).toBe(100_000);
  });

  it('审计日志记录操作人', async () => {
    const c = new Client({ connectionString: (process.env.TEST_DATABASE_URL ?? 'postgres://globalbuy:globalbuy@localhost:5432/postgres').replace(/\/[^/]*$/, `/${t.dbName}`) });
    await c.connect();
    const { rows } = await c.query(`select a.actor_type, u.email from audit_logs a join admin_users u on u.id = a.actor_id where a.action = 'credit_changed'`);
    await c.end();
    expect(rows).toEqual([{ actor_type: 'admin', email: 'fin@example.com' }]);
  });
});

describe('买手登录', () => {
  let buyerId: number;
  beforeAll(async () => {
    buyerId = (await t.call('post', '/admin/buyers', t.rootToken, { name: '买手A', phone: '+81 90-1111-2222', city: '东京' })).id;
  });

  it('手机号重复登记被拒绝（格式不同也算重复）', async () => {
    const r = await t.call('post', '/admin/buyers', t.rootToken, { name: '重复', phone: '+819011112222', city: '大阪' }, 409);
    expect(r.code).toBe('phone_taken');
  });

  it('未登记的手机号也返回"已发送"，但不发验证码', async () => {
    const r = await t.call('post', '/auth/buyer/code', null, { phone: '080-9999-9999' });
    expect(r).toEqual({ sent: true });
  });

  it('60 秒内不能重复获取；验证码错 5 次后作废', async () => {
    const sent = await t.call('post', '/auth/buyer/code', null, { phone: '+81 90 1111 2222' });
    expect(sent.devCode).toMatch(/^\d{6}$/);
    const again = await t.call('post', '/auth/buyer/code', null, { phone: '+819011112222' }, 400);
    expect(again.code).toBe('too_frequent');
    const wrong = sent.devCode === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) await t.call('post', '/auth/buyer/login', null, { phone: '+819011112222', code: wrong }, 401);
    await t.call('post', '/auth/buyer/login', null, { phone: '+819011112222', code: sent.devCode }, 401);
  });

  it('登录后只能用买手接口；冻结后立即失效', async () => {
    const c = new Client({ connectionString: (process.env.TEST_DATABASE_URL ?? 'postgres://globalbuy:globalbuy@localhost:5432/postgres').replace(/\/[^/]*$/, `/${t.dbName}`) });
    await c.connect();
    await c.query(`delete from login_codes`); // 跳过 60 秒重发限制
    await c.end();
    const tok = await buyerLogin(t, '+81-90-1111-2222');
    const me = await t.call('get', '/buyer/me', tok);
    expect(me).toMatchObject({ id: buyerId, name: '买手A', phone: '+819011112222' });
    await t.call('get', '/buyer/tasks', tok);
    await t.call('get', '/admin/brands', tok, undefined, 403);   // 买手令牌不能进后台
    await t.call('get', '/buyer/tasks', t.rootToken, undefined, 403); // 员工令牌不能冒充买手

    await t.call('patch', `/admin/buyers/${buyerId}`, t.rootToken, { status: 'frozen' });
    const r = await t.call('get', '/buyer/tasks', tok, undefined, 403);
    expect(r.code).toBe('buyer_inactive');
    await t.call('patch', `/admin/buyers/${buyerId}`, t.rootToken, { status: 'active' });
    await t.call('get', '/buyer/tasks', tok);
    await t.call('post', '/buyer/logout-all', tok);
    await t.call('get', '/buyer/tasks', tok, undefined, 401);
  });
});
