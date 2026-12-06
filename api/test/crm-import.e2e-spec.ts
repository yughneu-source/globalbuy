/** 商品中文名、客户跟进、批量导入订单 */
import { todayJst } from '../src/common/util';
import { setup, TestCtx } from './helpers';

let t: TestCtx;
const tok: Record<string, string> = {};
const c: Record<string, number> = {};

const staff = async (role: string, name = role) => {
  const email = `${name}@example.com`;
  const u = await t.call('post', '/admin/users', t.rootToken, { name, email, roles: [role], password: 'Staffpass123' });
  tok[name] = (await t.call('post', '/auth/admin/login', null, { email, password: 'Staffpass123' })).token;
  return u.id as number;
};

beforeAll(async () => {
  t = await setup();
  c.cs = await staff('cs');
  c.cs2 = await staff('cs', 'cs2');
  await staff('merchandiser');
  await staff('finance');
  const brands = await t.call('get', '/admin/brands', t.rootToken);
  c.dior = brands.find((b: { nameEn: string }) => b.nameEn === 'Dior').id;
  c.ws = (await t.call('post', '/admin/customers', tok.cs, { type: 'wholesale', name: '上海某买手店', currency: 'JPY' })).id;
  c.other = (await t.call('post', '/admin/customers', tok.cs2, { type: 'retail', name: '别人的客户', currency: 'JPY' })).id;
});
afterAll(async () => { await t?.close(); });

describe('商品中文名', () => {
  it('导入时填中文名 → 后台可按中文名搜索 → 报价和订单商品用中文名', async () => {
    const r = await t.call('post', '/admin/catalog/import', tok.merchandiser, { rows: [
      { 品牌: 'Dior', 款式名称: 'Book Tote Medium', 中文名: '迪奥 Book Tote 托特包 中号', 型号: 'M1296', 颜色: '蓝色', 官网含税价: '510000' },
      { 品牌: 'Dior', 款式名称: 'Book Tote Medium', 中文名: '迪奥 Book Tote 托特包 中号', 型号: 'M1296', 颜色: '黑色', 官网含税价: '510000' },
    ] });
    expect(r.errors).toEqual([]);
    const list = await t.call('get', `/admin/catalog/products?q=${encodeURIComponent('托特包')}`, tok.merchandiser);
    expect(list.rows).toHaveLength(1);
    expect(list.rows[0]).toMatchObject({ name: 'Book Tote Medium', nameZh: '迪奥 Book Tote 托特包 中号' });
    c.product = list.rows[0].id;
    const p = await t.call('get', `/admin/products/${c.product}`, tok.cs);
    c.blue = p.skus.find((s: { color: string }) => s.color === '蓝色').id;
    const q = await t.call('post', '/admin/quote', tok.cs, { customerId: c.ws, skuId: c.blue });
    expect(q.description).toBe('迪奥 Book Tote 托特包 中号 · 蓝色');
    await t.call('patch', `/admin/products/${c.product}`, tok.merchandiser, { nameZh: null });
    expect((await t.call('post', '/admin/quote', tok.cs, { customerId: c.ws, skuId: c.blue })).description).toBe('Book Tote Medium · 蓝色');
    await t.call('patch', `/admin/products/${c.product}`, tok.merchandiser, { nameZh: '迪奥 Book Tote 托特包 中号' });
  });
});

describe('客户跟进', () => {
  it('记录跟进 → 时间线 → 到期在记录人的工作台提醒 → 标记完成', async () => {
    await t.call('post', `/admin/customers/${c.other}/followups`, tok.cs, { channel: 'phone', content: 'x' }, 403);
    await t.call('post', `/admin/customers/${c.ws}/followups`, tok.cs, { channel: 'fax', content: 'x' }, 400);
    const f = await t.call('post', `/admin/customers/${c.ws}/followups`, tok.cs, { channel: 'wechat', content: '客户想要 Book Tote 蓝色两只，月底前', nextAt: todayJst() });
    const tl = await t.call('get', `/admin/customers/${c.ws}/timeline`, tok.cs);
    expect(tl[0]).toMatchObject({ kind: 'followup', channel: 'wechat', by: 'cs', nextAt: todayJst(), doneAt: null });

    const d = await t.call('get', '/admin/dashboard', tok.cs);
    expect(d.actions.find((a: { kind: string }) => a.kind === 'followup_due')).toMatchObject({ refId: f.id, customerId: c.ws, customerName: '上海某买手店' });
    expect((await t.call('get', '/admin/dashboard/todo', tok.cs2)).byKind.followup_due).toBeUndefined();
    await t.call('post', `/admin/followups/${f.id}/done`, tok.cs);
    await t.call('post', `/admin/followups/${f.id}/done`, tok.cs, undefined, 409);
    expect((await t.call('get', '/admin/dashboard/todo', tok.cs)).byKind.followup_due).toBeUndefined();
  });
});

describe('批量导入订单', () => {
  const rows = () => [
    { 客户: '上海某买手店', 分组: 'A', 品牌: 'Dior', 型号或款式: 'M1296', 颜色: '蓝色', 数量: '2', 付款方式: '授信', 线路: '香港中转', 备注: '月底前' },
    { 客户: '上海某买手店', 分组: 'A', 品牌: '迪奥', 型号或款式: '迪奥 Book Tote 托特包 中号', 颜色: '黑色' },
    { 客户: String(c.ws), 分组: 'B', 品牌: 'Dior', 型号或款式: 'Lady Dior 迷你', 官网含税价: '¥680,000' },
  ];

  it('预览：逐行报价并合并订单；列出全部问题', async () => {
    const bad = await t.call('post', '/admin/orders-import/preview', tok.cs, { rows: [
      ...rows(),
      { 客户: '不存在', 品牌: 'Dior', 型号或款式: 'M1296' },
      { 客户: '别人的客户', 品牌: 'Dior', 型号或款式: 'M1296', 颜色: '蓝色' },
      { 客户: '上海某买手店', 品牌: 'Dior', 型号或款式: 'M1296' },
      { 客户: '上海某买手店', 品牌: 'Dior', 型号或款式: '没有的包' },
      { 客户: '上海某买手店', 品牌: 'Dior', 型号或款式: 'M1296', 颜色: '蓝色', 数量: '0', 其他: 'x' },
    ] });
    expect(bad.errors.map((e: { row: number }) => e.row)).toEqual([5, 6, 7, 8, 9]);
    expect(bad.errors[2].message).toContain('2 个规格');
    expect(bad.errors[3].message).toContain('官网含税价');
    expect(bad.ignoredColumns).toEqual(['其他']);
    await t.call('post', '/admin/orders-import', tok.cs, { rows: [...rows(), { 客户: '不存在', 品牌: 'Dior' }] }, 400);

    const ok = await t.call('post', '/admin/orders-import/preview', tok.cs, { rows: rows() });
    expect(ok.errors).toEqual([]);
    expect(ok.orders).toHaveLength(2);
    expect(ok.orders[0]).toMatchObject({ customerName: '上海某买手店', group: 'A', payMode: 'credit', route: 'hk_transit', rows: [2, 3] });
    expect(ok.orders[0].items[0]).toMatchObject({ description: '迪奥 Book Tote 托特包 中号 · 蓝色', qty: 2, listPrice: 510_000 });
    expect(ok.orders[1].items[0]).toMatchObject({ description: 'Lady Dior 迷你', listPrice: 680_000 });
    c.total = ok.orders[0].total;
  });

  it('确认导入：建出两张订单', async () => {
    await t.call('post', '/admin/orders-import', tok.finance, { rows: rows() }, 403);
    const r = await t.call('post', '/admin/orders-import', tok.cs, { rows: rows() });
    expect(r.created).toHaveLength(2);
    const o = await t.call('get', `/admin/orders/${r.created[0].id}`, tok.cs);
    expect(o).toMatchObject({ payMode: 'credit', route: 'hk_transit', remark: '月底前', goodsAmount: c.total });
    expect(o.items).toHaveLength(2);
    const tl = await t.call('get', `/admin/customers/${c.ws}/timeline`, tok.cs);
    expect(tl.filter((x: { kind: string }) => x.kind === 'order')).toHaveLength(2);
  });
});
