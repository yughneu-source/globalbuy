/** 系统参数、审计日志、按角色的待办提醒 */
import { sql } from 'drizzle-orm';
import { DB } from '../src/common/db.module';
import { Db } from '../src/db/client';
import { setup, TestCtx } from './helpers';

let t: TestCtx;
const tok: Record<string, string> = {};
const c: Record<string, number> = {};

const staff = async (role: string) => {
  const email = `${role}@example.com`;
  await t.call('post', '/admin/users', t.rootToken, { name: role, email, roles: [role], password: 'Staffpass123' });
  tok[role] = (await t.call('post', '/auth/admin/login', null, { email, password: 'Staffpass123' })).token;
};

beforeAll(async () => {
  t = await setup();
  for (const r of ['cs', 'finance', 'purchase_lead', 'wholesale_manager']) await staff(r);
  const brands = await t.call('get', '/admin/brands', t.rootToken);
  const dior = brands.find((b: { nameEn: string }) => b.nameEn === 'Dior').id;
  c.sku = (await t.call('post', '/admin/products', t.rootToken, { brandId: dior, name: 'Book Tote 中号', skus: [{ listPrice: 500_000 }] })).skus[0].id;
  c.retail = (await t.call('post', '/admin/customers', t.rootToken, { type: 'retail', name: '张女士', currency: 'JPY' })).id;
});
afterAll(async () => { await t?.close(); });

describe('系统参数', () => {
  it('财务可查看，只有超级管理员能改；修改立即生效，可恢复默认', async () => {
    const list = await t.call('get', '/admin/settings', tok.finance);
    expect(list.find((s: { key: string }) => s.key === 'retailPriceFactor')).toMatchObject({ value: 1.1, default: 1.1, overridden: false });
    await t.call('get', '/admin/settings', tok.cs, undefined, 403);
    await t.call('put', '/admin/settings/retailPriceFactor', tok.finance, { value: 1.2 }, 403);
    expect((await t.call('put', '/admin/settings/retailPriceFactor', t.rootToken, { value: 5 }, 400)).code).toBe('invalid_value');
    await t.call('put', '/admin/settings/jwtSecret', t.rootToken, { value: 1 }, 404);
    await t.call('put', '/admin/settings/acceptNoReasonReturns', t.rootToken, { value: 1 }, 400);

    const q = () => t.call('post', '/admin/quote', tok.finance, { customerId: c.retail, skuId: c.sku });
    expect((await q()).priceFactor).toBe(1.1);
    const s = await t.call('put', '/admin/settings/retailPriceFactor', t.rootToken, { value: 1.2 });
    expect(s).toMatchObject({ value: 1.2, overridden: true, updatedBy: '超级管理员' });
    expect(await q()).toMatchObject({ priceFactor: 1.2, unitPrice: 600_000 });
    await t.call('delete', '/admin/settings/retailPriceFactor', t.rootToken);
    expect((await q()).priceFactor).toBe(1.1);
  });
});

describe('审计日志', () => {
  it('按对象筛选，显示操作人；参数修改有记录', async () => {
    await t.call('get', '/admin/audit-logs', tok.cs, undefined, 403);
    const r = await t.call('get', '/admin/audit-logs?entity=setting', tok.finance);
    expect(r.total).toBe(2);
    expect(r.rows[0]).toMatchObject({ action: 'reset', actorName: '超级管理员', detail: { key: 'retailPriceFactor', from: 1.2, to: 1.1 } });
    const f = await t.call('get', '/admin/audit-logs/facets', t.rootToken);
    expect(f.entities).toEqual(expect.arrayContaining(['setting', 'admin_user']));
    const p = await t.call('get', '/admin/audit-logs?pageSize=1&page=2', t.rootToken);
    expect(p.rows).toHaveLength(1);
    await t.call('get', '/admin/audit-logs?from=2026-13-01&to=2026-01-01', t.rootToken, undefined, 400);
  });
});

describe('待办提醒', () => {
  it('授信占用超过 90% 提醒财务和客户经理；无人抢单的任务提醒采购主管', async () => {
    c.ws = (await t.call('post', '/admin/customers', t.rootToken, { type: 'wholesale', name: '上海某店', currency: 'JPY', creditLimit: 480_000 })).id;
    const o = await t.call('post', '/admin/orders', tok.cs, { customerId: c.ws, payMode: 'credit', items: [{ skuId: c.sku, qty: 1 }] });
    if (o.status === 'quoting') await t.call('post', `/admin/orders/${o.id}/approve`, tok.finance, {});
    await t.call('post', `/admin/orders/${o.id}/confirm-credit`, tok.finance, {});

    for (const who of [tok.finance, tok.wholesale_manager]) expect((await t.call('get', '/admin/dashboard/todo', who)).byKind.credit_high).toBe(1);
    expect((await t.call('get', '/admin/dashboard/todo', tok.cs)).byKind.credit_high).toBeUndefined();
    const d = await t.call('get', '/admin/dashboard', tok.finance);
    expect(d.actions.find((a: { kind: string }) => a.kind === 'credit_high')).toMatchObject({ customerName: '上海某店', limit: 480_000 });

    expect((await t.call('get', '/admin/dashboard/todo', tok.purchase_lead)).byKind.task_unclaimed).toBeUndefined();
    const db = t.app.get<Db>(DB);
    await db.execute(sql`update buyer_tasks set created_at = now() - interval '2 hours'`);
    expect((await t.call('get', '/admin/dashboard/todo', tok.purchase_lead)).byKind.task_unclaimed).toBe(1);
  });

  it('对账单超过逾期天数未付清提醒', async () => {
    const db = t.app.get<Db>(DB);
    await db.execute(sql`insert into settlements (settlement_no, kind, customer_id, period_from, period_to, amount, status)
      values ('ST-OLD', 'wholesale_statement', ${c.ws}, '2026-01-01', '2026-01-31', 100000, 'confirmed')`);
    const d = await t.call('get', '/admin/dashboard', tok.wholesale_manager);
    expect(d.actions.find((a: { kind: string }) => a.kind === 'statement_overdue')).toMatchObject({ no: 'ST-OLD', outstanding: 100_000 });
  });
});
