/** 商品库（分类、上下架、批量导入）与同行商城 端到端测试 */
import { Client } from 'pg';
import { setup, TestCtx } from './helpers';

let t: TestCtx;
const tok: Record<string, string> = {};
const c: Record<string, number> = {};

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
const leaf = async (top: string, name: string) => {
  const tree = await t.call('get', '/admin/categories', t.rootToken);
  return tree.find((x: { name: string }) => x.name === top).children.find((x: { name: string }) => x.name === name).id as number;
};

beforeAll(async () => {
  t = await setup();
  for (const r of ['merchandiser', 'cs', 'wholesale_manager', 'finance']) await staff(r);
  const brands = await t.call('get', '/admin/brands', t.rootToken);
  const byEn = (n: string) => brands.find((b: { nameEn: string }) => b.nameEn === n).id;
  c.dior = byEn('Dior'); c.cartier = byEn('Cartier'); c.hermes = byEn('Hermès'); c.gucci = byEn('Gucci');
  // Dior 有商场折扣（9 折供货才有利润）；Gucci 没有 → 商城订单会进入"待确认"
  const ch = await t.call('post', '/admin/channels', t.rootToken, { name: '伊势丹 新宿店', kind: 'department_store', city: '东京' });
  await t.call('post', `/admin/channels/${ch.id}/discounts`, t.rootToken, { brandId: c.dior, discountRate: 0.08 });
});
afterAll(async () => { await t?.close(); });

describe('分类', () => {
  it('初始分类树两级；可增改删，重名和有款式的不能删', async () => {
    const tree = await t.call('get', '/admin/categories', tok.cs);
    expect(tree.map((x: { name: string }) => x.name)).toEqual(['包袋', '珠宝首饰', '腕表', '服饰', '鞋履', '配饰', '美妆护肤']);
    const bags = tree[0];
    expect(bags.children.length).toBeGreaterThan(3);

    await t.call('post', '/admin/categories', tok.cs, { name: '家居' }, 403);
    const home = await t.call('post', '/admin/categories', tok.merchandiser, { name: '家居' });
    const cup = await t.call('post', '/admin/categories', tok.merchandiser, { name: '餐具', parentId: home.id });
    await t.call('post', '/admin/categories', tok.merchandiser, { name: '餐具', parentId: home.id }, 409);
    await t.call('post', '/admin/categories', tok.merchandiser, { name: '茶杯', parentId: cup.id }, 400);
    await t.call('delete', `/admin/categories/${home.id}`, tok.merchandiser, undefined, 409);
    expect((await t.call('patch', `/admin/categories/${cup.id}`, tok.merchandiser, { name: '杯盘', active: false })).name).toBe('杯盘');
    await t.call('delete', `/admin/categories/${cup.id}`, tok.merchandiser);
    await t.call('delete', `/admin/categories/${home.id}`, tok.merchandiser);
  });
});

describe('批量导入与上下架', () => {
  const rows = [
    { 品牌: 'Dior', 款式名称: 'Book Tote 中号', 型号: 'M1296ZRIW', 分类: '托特包', 颜色: '蓝色', 官网含税价: '510,000', 图片链接: 'https://img.example/tote-1.jpg|https://img.example/tote-2.jpg', 标签: '热门', 上架: '是' },
    { 品牌: 'Dior', 款式名称: 'Book Tote 中号', 型号: 'M1296ZRIW', 颜色: '米色', 官网含税价: '520000' },
    { 品牌: '卡地亚', 款式名称: 'LOVE 手镯', 型号: 'B6067517', 分类: '珠宝首饰>手链 / 手镯', 尺寸: '17', 官网含税价: 1_100_000, 标签: '新品', 上架: '是' },
    { 品牌: 'Hermès', 款式名称: 'Picotin 18', 分类: '手提包', 官网含税价: 500_000, 采购方式: 'C', 标签: '配货', 上架: '是' },
    { 品牌: 'Dior', 款式名称: '30 Montaigne 卡包', 分类: '钱包 / 卡包', 上架: '是' },
  ];
  // 表头用中文（模板）或字段名都可以
  const norm = (r: Record<string, unknown>) => r;

  it('有错误时整批不写入，并指出行号', async () => {
    const bad = [...rows.map(norm), { brand: '不存在的牌子', name: 'x' }, { brand: 'Dior', name: 'y', category: '不存在的分类' }, { brand: 'Dior', name: 'Book Tote 中号', modelNo: 'M1296ZRIW', color: '蓝色' }];
    const r = await t.call('post', '/admin/catalog/import', tok.merchandiser, { rows: bad });
    expect(r.errors.map((e: { row: number }) => e.row)).toEqual([7, 8, 9]);
    expect(r.errors[2].message).toContain('第 2 行');
    expect((await t.call('get', '/admin/catalog/products', tok.merchandiser)).total).toBe(0);
  });

  it('预检不写入；正式导入建款式、规格、价格历史并上架', async () => {
    await t.call('post', '/admin/catalog/import', tok.cs, { rows: rows.map(norm) }, 403);
    const dry = await t.call('post', '/admin/catalog/import', tok.merchandiser, { rows: rows.map(norm), dryRun: true });
    expect(dry).toMatchObject({ ignoredColumns: [], dryRun: true, productsCreated: 4, skusCreated: 5, listed: 3, errors: [] });
    expect(dry.notListable).toEqual([{ row: 6, name: '30 Montaigne 卡包', reason: '没有带官网价的规格' }]);
    expect((await t.call('get', '/admin/catalog/products', tok.merchandiser)).total).toBe(0);

    const r = await t.call('post', '/admin/catalog/import', tok.merchandiser, { rows: rows.map(norm) });
    expect(r).toMatchObject({ dryRun: false, productsCreated: 4, productsUpdated: 0, skusCreated: 5, listed: 3 });
    const list = await t.call('get', '/admin/catalog/products?listed=1', tok.merchandiser);
    expect(list.total).toBe(3);
    const tote = list.rows.find((p: { modelNo: string }) => p.modelNo === 'M1296ZRIW');
    expect(tote).toMatchObject({ brandName: '迪奥', categoryName: '托特包', skuCount: 2, minPrice: 510_000, maxPrice: 520_000, tags: ['hot'], image: 'https://img.example/tote-1.jpg' });
    c.tote = tote.id;
    c.love = list.rows.find((p: { name: string }) => p.name === 'LOVE 手镯').id;
    c.picotin = list.rows.find((p: { name: string }) => p.name === 'Picotin 18').id;
  });

  it('再次导入：更新价格并记历史，不重复建款式', async () => {
    const r = await t.call('post', '/admin/catalog/import', tok.merchandiser, {
      rows: [{ brand: 'DIOR', name: 'Book Tote 中号', modelNo: 'M1296ZRIW', color: '蓝色', listPrice: 530_000, 备注: 'x' }, { brand: 'DIOR', name: 'Book Tote 中号', modelNo: 'M1296ZRIW', color: '黑色', listPrice: 530_000 }],
    });
    expect(r).toMatchObject({ ignoredColumns: ['备注'], productsCreated: 0, productsUpdated: 1, skusCreated: 1, skusUpdated: 1, priceChanged: 1 });
    const p = await t.call('get', `/admin/products/${c.tote}`, tok.merchandiser);
    expect(p.skus).toHaveLength(3);
    expect(p.images).toHaveLength(2);     // 没填图片的行不覆盖原图
    expect(p.categoryId).toBe(await leaf('包袋', '托特包'));
    c.toteBlue = p.skus.find((s: { color: string }) => s.color === '蓝色').id;
    c.toteBeige = p.skus.find((s: { color: string }) => s.color === '米色').id;
  });

  it('上架条件、批量上下架、筛选', async () => {
    const all = await t.call('get', '/admin/catalog/products?listed=0', tok.merchandiser);
    const card = all.rows.find((p: { name: string }) => p.name === '30 Montaigne 卡包');
    c.card = card.id;
    await t.call('patch', `/admin/products/${card.id}`, tok.merchandiser, { listed: true }, 400);
    const res = await t.call('post', '/admin/catalog/products/listing', tok.merchandiser, { ids: [card.id, c.love], listed: true });
    expect(res).toMatchObject({ updated: 1, skipped: [{ id: card.id, reason: '没有带官网价的规格' }] });
    await t.call('patch', `/admin/products/${c.love}`, tok.merchandiser, { categoryId: (await t.call('get', '/admin/categories', tok.cs))[1].id }, 400); // 一级分类不能直接挂款式
    const upd = await t.call('patch', `/admin/products/${c.love}`, tok.merchandiser, { tags: ['new', 'hot'], description: '18K 黄金', listed: false });
    expect(upd).toMatchObject({ listed: false, listedAt: null, tags: ['new', 'hot'] });
    await t.call('patch', `/admin/products/${c.love}`, tok.merchandiser, { listed: true });
    await t.call('patch', `/admin/products/${c.love}`, tok.cs, { listed: false }, 403);
    expect((await t.call('get', `/admin/catalog/products?brandId=${c.dior}`, tok.cs)).total).toBe(2);
    expect((await t.call('get', '/admin/catalog/products?tag=hot&q=love', tok.cs)).total).toBe(1);
    const bags = (await t.call('get', '/admin/categories', tok.cs))[0];
    expect(bags).toMatchObject({ productCount: 3, listedCount: 2 });
    expect((await t.call('get', `/admin/catalog/products?categoryId=${bags.id}`, tok.cs)).total).toBe(3);
  });
});

describe('商城账号', () => {
  it('客户经理开通；客户资料不含密码哈希', async () => {
    c.cust = (await t.call('post', '/admin/customers', tok.wholesale_manager, { type: 'wholesale', name: '上海某买手店', currency: 'JPY', creditLimit: 1_500_000 })).id;
    c.other = (await t.call('post', '/admin/customers', tok.wholesale_manager, { type: 'wholesale', name: '另一家同行', currency: 'JPY' })).id;
    // 新建时填的授信额度生成授信申请，财务批准后生效
    const pending = await t.call('get', `/admin/credit-requests?status=pending&customerId=${c.cust}`, tok.finance);
    expect(pending).toMatchObject([{ requestedLimit: 1_500_000, currentLimit: 0, needsSuperAdmin: false }]);
    await t.call('post', `/admin/credit-requests/${pending[0].id}/decide`, tok.finance, { approve: true });
    const acct = (b: object) => ({ name: '张经理', role: 'owner', ...b });
    await t.call('post', `/admin/customers/${c.cust}/portal-users`, tok.wholesale_manager, acct({ email: 'shop@example.com' }), 400);
    await t.call('post', `/admin/customers/${c.cust}/portal-users`, tok.wholesale_manager, acct({ email: 'shop@example.com', password: 'short' }), 400);
    await t.call('post', `/admin/customers/${c.cust}/portal-users`, tok.finance, acct({ email: 'shop@example.com', password: 'Shoppass123' }), 403);
    const r = await t.call('post', `/admin/customers/${c.cust}/portal-users`, tok.wholesale_manager, acct({ email: 'Shop@Example.com', password: 'Shoppass123' }));
    expect(r).toMatchObject({ email: 'shop@example.com', role: 'owner', active: true, customerId: c.cust });
    await t.call('post', `/admin/customers/${c.other}/portal-users`, tok.wholesale_manager, acct({ email: 'shop@example.com', password: 'Otherpass123' }), 409);
    c.otherOwner = (await t.call('post', `/admin/customers/${c.other}/portal-users`, tok.wholesale_manager, acct({ email: 'other@example.com', password: 'Otherpass123' }))).id;
    expect((await t.call('get', `/admin/customers/${c.cust}`, tok.wholesale_manager)).portalUsers).toMatchObject([{ email: 'shop@example.com' }]);
    for (const body of [r, await t.call('get', `/admin/customers/${c.cust}`, tok.wholesale_manager), (await t.call('get', '/admin/customers', tok.wholesale_manager))[0]]) {
      expect(JSON.stringify(body)).not.toMatch(/passwordHash|scrypt|tokenVersion/i);
    }
  });

  it('登录、令牌隔离、停用后立即失效', async () => {
    await t.call('post', '/auth/customer/login', null, { email: 'shop@example.com', password: 'wrong' }, 401);
    const login = await t.call('post', '/auth/customer/login', null, { email: 'shop@example.com', password: 'Shoppass123' });
    tok.shop = login.token;
    expect(login.customer).toMatchObject({ id: c.cust, type: 'wholesale' });
    expect(login.user).toMatchObject({ name: '张经理', role: 'owner' });
    tok.otherShop = (await t.call('post', '/auth/customer/login', null, { email: 'other@example.com', password: 'Otherpass123' })).token;

    await t.call('get', '/shop/me', null, undefined, 401);
    await t.call('get', '/shop/me', tok.cs, undefined, 403);            // 员工令牌不能用商城接口
    await t.call('get', '/admin/orders', tok.shop, undefined, 403);     // 客户令牌不能用后台接口
    await t.call('get', '/buyer/tasks', tok.shop, undefined, 403);
    const me = await t.call('get', '/shop/me', tok.shop);
    expect(me).toMatchObject({ name: '上海某买手店', credit: { creditLimit: 1_500_000, used: 0, available: 1_500_000 } });

    await t.call('patch', `/admin/portal-users/${c.otherOwner}`, tok.wholesale_manager, { active: false }, 400); // 最后一个主账号不能停用
    const spare = await t.call('post', `/admin/customers/${c.other}/portal-users`, tok.wholesale_manager, { name: '备用', email: 'spare@example.com', role: 'owner', password: 'Sparepass123' });
    await t.call('patch', `/admin/portal-users/${c.otherOwner}`, tok.wholesale_manager, { active: false });
    await t.call('get', '/shop/me', tok.otherShop, undefined, 401);
    await t.call('post', '/auth/customer/login', null, { email: 'other@example.com', password: 'Otherpass123' }, 401);
    await t.call('patch', `/admin/portal-users/${c.otherOwner}`, tok.wholesale_manager, { active: true });
    await t.call('patch', `/admin/portal-users/${spare.id}`, tok.wholesale_manager, { active: false });
    tok.otherShop = (await t.call('post', '/auth/customer/login', null, { email: 'other@example.com', password: 'Otherpass123' })).token;
  });

  it('客户自己改密码：旧令牌失效，新令牌可用', async () => {
    await t.call('post', '/shop/password', tok.otherShop, { oldPassword: 'x', newPassword: 'Newpass12345' }, 400);
    const r = await t.call('post', '/shop/password', tok.otherShop, { oldPassword: 'Otherpass123', newPassword: 'Newpass12345' });
    await t.call('get', '/shop/me', tok.otherShop, undefined, 401);
    tok.otherShop = r.token;
    await t.call('get', '/shop/me', tok.otherShop);
  });
});

describe('商城浏览', () => {
  it('首页：分类、品牌（带供货折扣）、热门和新品；只有上架商品', async () => {
    const h = await t.call('get', '/shop/home', tok.shop);
    expect(h.categories[0]).toMatchObject({ name: '包袋', count: 2 });
    expect(h.brands.map((b: { nameEn: string }) => b.nameEn).sort()).toEqual(['Cartier', 'Dior', 'Hermès']);
    expect(h.brands.find((b: { nameEn: string }) => b.nameEn === 'Dior').factor).toBe(0.9);
    expect(h.brands.find((b: { nameEn: string }) => b.nameEn === 'Hermès').factor).toBeNull();
    expect(h.fresh).toHaveLength(3);
    expect(h.hot.map((p: { id: number }) => p.id).sort()).toEqual([c.tote, c.love].sort());
  });

  it('列表按客户算价（Dior 9 折、Cartier 原价、无规则的询价），不泄露内部字段', async () => {
    const all = await t.call('get', '/shop/products', tok.shop);
    expect(all.total).toBe(3);
    const tote = all.rows.find((p: { id: number }) => p.id === c.tote);
    expect(tote).toMatchObject({ listPriceMin: 520_000, listPriceMax: 530_000, priceMin: 468_000, priceMax: 477_000, factor: 0.9, skuCount: 3, needsConfirm: false });
    expect(all.rows.find((p: { id: number }) => p.id === c.love)).toMatchObject({ priceMin: 1_100_000, factor: 1 });
    expect(all.rows.find((p: { id: number }) => p.id === c.picotin)).toMatchObject({ priceMin: null, factor: null, needsConfirm: true });
    expect(JSON.stringify(all)).not.toMatch(/procurement|margin|discount|scarcity/i);

    expect((await t.call('get', `/shop/products?brandId=${c.dior}`, tok.shop)).total).toBe(1);
    const bagsId = (await t.call('get', '/shop/categories', tok.shop))[0].id;
    expect((await t.call('get', `/shop/products?categoryId=${bagsId}`, tok.shop)).total).toBe(2);
    expect((await t.call('get', '/shop/products?q=love&tag=new', tok.shop)).total).toBe(1);
    expect((await t.call('get', '/shop/products?minPrice=600000', tok.shop)).total).toBe(1);
    expect((await t.call('get', '/shop/products?maxPrice=505000', tok.shop)).rows[0].id).toBe(c.picotin);
    const sorted = await t.call('get', '/shop/products?sort=price_desc&pageSize=2', tok.shop);
    expect(sorted.rows.map((p: { id: number }) => p.id)).toEqual([c.love, c.tote]);
    await t.call('get', '/shop/products?sort=bogus', tok.shop, undefined, 400);
  });

  it('详情：规格价格；未上架的看不到', async () => {
    const p = await t.call('get', `/shop/products/${c.tote}`, tok.shop);
    expect(p).toMatchObject({ brandName: '迪奥', modelNo: 'M1296ZRIW', factor: 0.9, category: { name: '托特包', parent: { name: '包袋' } } });
    expect(p.skus.find((s: { color: string }) => s.color === '蓝色')).toMatchObject({ listPrice: 530_000, price: 477_000 });
    expect(JSON.stringify(p)).not.toMatch(/procurement|margin|scarcity/i);
    await t.call('get', `/shop/products/${c.card}`, tok.shop, undefined, 404);
  });

  it('客户等级价：VIP 同行拿到更低折扣', async () => {
    await t.call('post', '/admin/price-rules', tok.merchandiser, { brandId: c.dior, customerType: 'wholesale', customerLevel: 'vip', priceFactor: 0.88 });
    await t.call('patch', `/admin/customers/${c.other}`, tok.wholesale_manager, { level: 'vip' });
    expect((await t.call('get', `/shop/products/${c.tote}`, tok.otherShop)).factor).toBe(0.88);
    expect((await t.call('get', `/shop/products/${c.tote}`, tok.shop)).factor).toBe(0.9);
  });
});

describe('子账号', () => {
  it('主账号开子账号；下单员不能看对账单，财务不能下单；子账号不能管账号', async () => {
    const orderer = await t.call('post', '/shop/users', tok.shop, { name: '小李', email: 'li@example.com', role: 'orderer', password: 'Lipass123456' });
    await t.call('post', '/shop/users', tok.shop, { name: '王会计', email: 'wang@example.com', role: 'finance', password: 'Wangpass1234' });
    expect((await t.call('get', '/shop/users', tok.shop)).map((u: { role: string }) => u.role)).toEqual(['owner', 'orderer', 'finance']);
    tok.orderer = (await t.call('post', '/auth/customer/login', null, { email: 'li@example.com', password: 'Lipass123456' })).token;
    tok.shopFin = (await t.call('post', '/auth/customer/login', null, { email: 'wang@example.com', password: 'Wangpass1234' })).token;
    expect((await t.call('get', '/shop/me', tok.orderer))).toMatchObject({ id: c.cust, user: { name: '小李', role: 'orderer' } });

    expect((await t.call('get', '/shop/statements', tok.orderer, undefined, 403)).code).toBe('portal_forbidden');
    await t.call('get', '/shop/statements', tok.shopFin);
    await t.call('post', '/shop/orders', tok.shopFin, { items: [{ skuId: c.toteBlue, qty: 1 }] }, 403);
    await t.call('post', '/shop/demands', tok.shopFin, { description: 'x' }, 403);
    await t.call('get', '/shop/orders', tok.shopFin);
    await t.call('get', '/shop/users', tok.orderer, undefined, 403);
    await t.call('post', '/shop/users', tok.shopFin, { name: 'x', email: 'x@example.com', role: 'owner', password: 'Xpass1234567' }, 403);

    // 主账号不能停用自己；别家的账号改不了；改角色后旧登录失效
    const me = (await t.call('get', '/shop/me', tok.shop)).user;
    await t.call('patch', `/shop/users/${me.id}`, tok.shop, { active: false }, 400);
    await t.call('patch', `/shop/users/${c.otherOwner}`, tok.shop, { active: false }, 404);
    await t.call('patch', `/shop/users/${orderer.id}`, tok.shop, { role: 'finance' });
    await t.call('get', '/shop/me', tok.orderer, undefined, 401);
    await t.call('patch', `/shop/users/${orderer.id}`, tok.shop, { role: 'orderer' });
    tok.orderer = (await t.call('post', '/auth/customer/login', null, { email: 'li@example.com', password: 'Lipass123456' })).token;
  });
});

describe('商城下单', () => {
  it('授信客户：系统算价，额度内自动进入采购', async () => {
    await t.call('post', '/shop/orders', tok.shop, { items: [{ skuId: c.toteBlue, qty: 1, unitPrice: 1 }] }, 201); // 多传的价格字段被忽略
    const mine = await t.call('get', '/shop/orders', tok.shop);
    expect(mine).toHaveLength(1);
    const o = await t.call('get', `/shop/orders/${mine[0].id}`, tok.shop);
    expect(o).toMatchObject({ status: 'purchasing', goodsAmount: 477_000, payMode: 'credit' });
    expect(o.items[0]).toMatchObject({ unitPrice: 477_000, listPrice: 530_000, brandName: '迪奥', image: 'https://img.example/tote-1.jpg' });
    expect(o.orderNo).toMatch(/^W-/);
    expect(JSON.stringify(o)).not.toMatch(/margin|procurement|buyer|profit|taxChain/i);
    c.order1 = o.id;
    const admin = await t.call('get', `/admin/orders/${o.id}`, tok.wholesale_manager);
    expect(admin).toMatchObject({ channel: 'wholesale_portal' });
    expect(admin.tasks).toHaveLength(1);
    expect((await t.call('get', '/shop/me', tok.shop)).credit).toMatchObject({ used: 477_000, available: 1_023_000 });
  });

  it('额度不够时停在待付款并提示；可自行取消', async () => {
    const o = await t.call('post', '/shop/orders', tok.orderer, { items: [{ skuId: c.toteBlue, qty: 2 }, { skuId: c.toteBeige, qty: 1 }, { skuId: c.toteBlue, qty: 1 }] });
    expect(o).toMatchObject({ status: 'pending_payment', goodsAmount: 477_000 * 3 + 468_000, placedByName: '小李' }); // 下单员下的单
    expect(o.items).toHaveLength(2);        // 同一规格合并
    expect(o.notice).toContain('授信额度不足');
    await t.call('post', `/shop/orders/${o.id}/cancel`, tok.shopFin, {}, 403);
    expect((await t.call('post', `/shop/orders/${o.id}/cancel`, tok.orderer, {})).status).toBe('cancelled');
    await t.call('post', `/shop/orders/${c.order1}/cancel`, tok.shop, {}, 409);   // 已开始采购的不能自己取消
  });

  it('无授信客户：全款单待付款；无报价 / 未上架 / 超量的拒绝', async () => {
    const o = await t.call('post', '/shop/orders', tok.otherShop, { items: [{ skuId: c.toteBeige, qty: 1 }] });
    expect(o).toMatchObject({ status: 'pending_payment', payMode: 'full', goodsAmount: Math.round(520_000 * 0.88) });
    const picotin = await t.call('get', `/shop/products/${c.picotin}`, tok.shop);
    expect((await t.call('post', '/shop/orders', tok.shop, { items: [{ skuId: picotin.skus[0].id, qty: 1 }] }, 400)).code).toBe('needs_inquiry');
    await t.call('patch', `/admin/products/${c.love}`, tok.merchandiser, { listed: false });
    const love = await t.call('get', `/admin/products/${c.love}`, tok.cs);
    expect((await t.call('post', '/shop/orders', tok.shop, { items: [{ skuId: love.skus[0].id, qty: 1 }] }, 400)).code).toBe('item_unavailable');
    await t.call('post', '/shop/orders', tok.shop, { items: [{ skuId: c.toteBlue, qty: 100 }] }, 400);
    await t.call('post', '/shop/orders', tok.shop, { items: [] }, 400);
  });

  it('利润低于下限的订单进入待确认，由后台审核', async () => {
    const p = await t.call('post', '/admin/products', tok.merchandiser, { brandId: c.gucci, name: 'Jackie 1961', categoryId: await leaf('包袋', '单肩 / 斜挎包'), skus: [{ listPrice: 400_000 }] });
    await t.call('patch', `/admin/products/${p.id}`, tok.merchandiser, { listed: true });
    const o = await t.call('post', '/shop/orders', tok.shop, { items: [{ skuId: p.skus[0].id, qty: 1 }] });
    expect(o).toMatchObject({ status: 'quoting', goodsAmount: 360_000 });
    expect(o.notice).toContain('客户经理确认');
    await t.call('post', `/shop/orders/${o.id}/cancel`, tok.shop, {});
    await t.call('patch', `/admin/products/${p.id}`, tok.merchandiser, { listed: false });
  });

  it('只能看到自己的订单', async () => {
    await t.call('get', `/shop/orders/${c.order1}`, tok.otherShop, undefined, 404);
    await t.call('post', `/shop/orders/${c.order1}/cancel`, tok.otherShop, {}, 404);
    expect((await t.call('get', '/shop/orders', tok.otherShop)).every((o: { id: number }) => o.id !== c.order1)).toBe(true);
  });
});

describe('商城询价与对账单', () => {
  it('客户提交询价 → 后台报价 → 客户接受生成订单', async () => {
    const d = await t.call('post', '/shop/demands', tok.shop, { description: 'Picotin 18 金棕色 银扣', brandId: c.hermes, qty: 1, maxPrice: 600_000, links: ['https://www.hermes.com/jp/ja/'] });
    expect(d).toMatchObject({ status: 'open', qty: 1 });
    const adminView = await t.call('get', `/admin/demands/${d.id}`, tok.wholesale_manager);
    expect(adminView).toMatchObject({ customerId: c.cust, createdBy: null });
    await t.call('post', `/shop/demands/${d.id}/accept`, tok.shop, {}, 409);      // 还没报价
    await t.call('post', `/admin/demands/${d.id}/quote`, tok.wholesale_manager, { listPrice: 500_000, unitPriceOverride: 560_000, note: '到货约 2 周' });
    const mine = await t.call('get', '/shop/demands', tok.shop);
    expect(mine[0]).toMatchObject({ status: 'quoted', unitPrice: 560_000, quoteNote: '到货约 2 周', brandName: '爱马仕' });
    expect(JSON.stringify(mine)).not.toMatch(/margin|assignee|procurement/i);
    await t.call('post', `/shop/demands/${d.id}/accept`, tok.otherShop, {}, 404);
    const o = await t.call('post', `/shop/demands/${d.id}/accept`, tok.shop, {});
    expect(o).toMatchObject({ goodsAmount: 560_000, payMode: 'credit', status: 'purchasing' });
    expect((await t.call('get', '/shop/demands', tok.shop))[0]).toMatchObject({ status: 'ordered', orderId: o.id });
    expect((await t.call('get', '/shop/demands', tok.otherShop))).toHaveLength(0);
  });

  it('对账单：草稿不可见，确认后可见，别人的看不到', async () => {
    const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
    // 对账单只收已发货的授信订单；这里直接放一张草稿，省掉采购 → 入库 → 发货的铺垫（那条链路在 settlements 测试里）
    const [s] = await sql(`insert into settlements (settlement_no, kind, customer_id, period_from, period_to, amount) values ('S-TEST-1', 'wholesale_statement', $1, $2, $2, 1037000) returning id`, [c.cust, today]);
    await sql(`insert into settlement_lines (settlement_id, line_type, order_id, description, amount) values ($1, 'order', $2, '订单一', 477000), ($1, 'adjustment', null, '运费', 560000)`, [s.id, c.order1]);
    expect(await t.call('get', '/shop/statements', tok.shop)).toHaveLength(0);
    await t.call('get', `/shop/statements/${s.id}`, tok.shop, undefined, 404);
    await t.call('post', `/admin/settlements/${s.id}/confirm`, tok.finance, {});
    const list = await t.call('get', '/shop/statements', tok.shop);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ amount: 477_000 + 560_000, status: 'confirmed' });
    const detail = await t.call('get', `/shop/statements/${s.id}`, tok.shop);
    expect(detail.lines).toHaveLength(2);
    expect(JSON.stringify(detail)).not.toMatch(/createdBy|confirmedBy|allocation/);
    await t.call('get', `/shop/statements/${s.id}`, tok.otherShop, undefined, 404);
  });

  it('收货地址', async () => {
    const a = await t.call('post', '/shop/addresses', tok.shop, { country: 'CN', recipient: '王', phone: '13800000000', address: '上海市静安区' });
    const o = await t.call('post', '/shop/orders', tok.otherShop, { items: [{ skuId: c.toteBeige, qty: 1 }], addressId: a.id }, 400);
    expect(o.code).toBe('invalid_address');
    expect((await t.call('get', '/shop/me', tok.shop)).addresses).toHaveLength(1);
  });
});
