/**
 * 商品库 + 同行商城 冒烟测试。
 *
 * 先通过后台接口导入一批演示商品（图片用本地示意图服务）、开通一个同行客户的商城账号，
 * 再用浏览器走一遍：后台的 商品库 / 分类管理 / 批量导入 / 商城账号，和商城的 登录 → 首页 → 列表筛选 → 详情 →
 * 购物车 → 下单 → 订单 → 询价（后台报价后接受）→ 对账单 → 账户 → 手机宽度。
 *
 * 需要：后端、后台前端、商城前端都已启动（可以和 web/e2e/smoke.mjs 用同一个库，先后顺序不限）。
 *   SHOP_URL=http://localhost:4174 ADMIN_URL=http://localhost:4173 ADMIN_PASSWORD=... node e2e/smoke.mjs
 * 可选：ADMIN_EMAIL（默认 admin@example.com）、IMG_PORT（示意图服务端口，默认 4199；已在运行则复用）、SHOTS=截图目录
 */
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { demoRows } from './demo-data.mjs';
import { startDemoImages } from './demo-images.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');

const SHOP = process.env.SHOP_URL ?? 'http://localhost:4174';
const ADMIN = process.env.ADMIN_URL ?? 'http://localhost:4173';
const EMAIL = process.env.ADMIN_EMAIL ?? 'admin@example.com';
const PASSWORD = process.env.ADMIN_PASSWORD;
const IMG_PORT = Number(process.env.IMG_PORT) || 4199;
const SHOTS = process.env.SHOTS;
const SHOP_EMAIL = 'shop@example.com';
const SHOP_PASSWORD = 'ShopDemo2026';
if (!PASSWORD) throw new Error('需要 ADMIN_PASSWORD');

async function call(method, path, token, body) {
  const res = await fetch(`${SHOP}/api${path}`, {
    method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => undefined);
  if (!res.ok) throw Object.assign(new Error(`${method} ${path} → ${res.status} ${JSON.stringify(data)}`), { status: res.status });
  return data;
}

// ---------- 造数 ----------
const imageServer = await startDemoImages(IMG_PORT).catch(() => null);   // 端口被占用 = 已有一个在跑，直接用
const IMG = `http://localhost:${IMG_PORT}`;
const root = (await call('POST', '/auth/admin/login', null, { email: EMAIL, password: PASSWORD })).token;
const T = (m, p, b) => call(m, p, root, b);

const brands = await T('GET', '/admin/brands');
const brandId = (en) => brands.find((b) => b.nameEn === en)?.id;
// 9 折 / 8 折供货的品牌要有商场折扣才有利润，否则商城订单都会进"待确认"
const channels = await T('GET', '/admin/channels');
const store = channels.find((c) => c.name === '阪急 梅田本店') ?? await T('POST', '/admin/channels', { name: '阪急 梅田本店', kind: 'department_store', city: '大阪', conditions: '外商卡 8%' });
for (const en of ['Dior', 'Gucci', 'Prada', 'Celine', 'Loewe', 'Burberry', 'Moncler', 'Longchamp', 'BAO BAO ISSEY MIYAKE', 'MIKIMOTO', 'TASAKI', 'AHKAH', 'Longines', 'Louis Vuitton', 'Cartier', 'Tiffany & Co.', 'Bulgari']) {
  const existing = await T('GET', `/admin/brands/${brandId(en)}/channels`);
  if (!existing.some((d) => d.channelId === store.id)) await T('POST', `/admin/channels/${store.id}/discounts`, { brandId: brandId(en), discountRate: 0.08 });
}
if (!(await T('GET', `/admin/brands/${brandId('agete')}/channels`)).length) await T('POST', `/admin/channels/${store.id}/discounts`, { brandId: brandId('agete'), discountRate: 0.2 });

const rows = demoRows(IMG);
const imported = await T('POST', '/admin/catalog/import', { rows });
if (imported.errors.length) throw new Error(`演示商品导入失败：${JSON.stringify(imported.errors.slice(0, 3))}`);
console.log(`导入演示商品：${rows.length} 行 → 新建 ${imported.productsCreated} 款 / 更新 ${imported.productsUpdated} 款，上架 ${imported.listed} 款`);

let customer = (await T('GET', '/admin/customers?type=wholesale')).find((c) => c.name === '杭州某买手店');
if (!customer) {
  customer = await T('POST', '/admin/customers', { type: 'wholesale', name: '杭州某买手店', companyName: '杭州某某贸易有限公司', currency: 'JPY', creditLimit: 3_000_000, deposit: 500_000, source: '演示' });
  await T('POST', `/admin/customers/${customer.id}/addresses`, { country: 'CN', recipient: '陈店长', phone: '13900000000', address: '浙江省杭州市上城区某某路 1 号', isDefault: true });
}
// 主账号 + 一个财务子账号（只能看订单和对账单）
const accounts = (await T('GET', `/admin/customers/${customer.id}`)).portalUsers;
const ensureAccount = async (email, password, role, name) => {
  const u = accounts.find((a) => a.email === email);
  if (u) await T('PATCH', `/admin/portal-users/${u.id}`, { password, role, active: true });
  else await T('POST', `/admin/customers/${customer.id}/portal-users`, { name, email, password, role });
};
await ensureAccount(SHOP_EMAIL, SHOP_PASSWORD, 'owner', '陈店长');
const FIN_EMAIL = SHOP_EMAIL.replace('@', '+finance@');
await ensureAccount(FIN_EMAIL, SHOP_PASSWORD, 'finance', '王会计');
const shopToken = (await call('POST', '/auth/customer/login', null, { email: SHOP_EMAIL, password: SHOP_PASSWORD })).token;

// ---------- 浏览器 ----------
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const browser = await chromium.launch();
const failures = [];
const check = (ok, what) => { console.log(`${ok ? '✓' : '✗'} ${what}`); if (!ok) failures.push(what); };
let shotNo = 0;

async function newPage(viewport = { width: 1440, height: 900 }) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: SHOTS ? 2 : 1 });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => failures.push(`页面报错：${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) failures.push(`控制台报错：${m.text()}`); });
  page.on('response', (r) => { if (r.status() >= 500) failures.push(`${r.status()} ${r.url()}`); });
  return page;
}
const shot = async (page, name, full = true) => {
  if (!SHOTS) return;
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.waitForTimeout(250);
  await page.screenshot({ path: `${SHOTS}/${String(++shotNo).padStart(2, '0')}-${name}.png`, fullPage: full });
};
/** 等到匹配的元素正好 n 个（列表刷新是异步的） */
const countIs = async (page, sel, n, timeout = 6000) => {
  const end = Date.now() + timeout;
  while (Date.now() < end) { if (await page.locator(sel).count() === n) return true; await page.waitForTimeout(100); }
  return false;
};
const has = (page, sel, text, timeout = 6000) => page.locator(sel, text ? { hasText: text } : undefined).first().waitFor({ timeout }).then(() => true, () => false);

// ===== 后台：商品库 / 分类 / 导入 / 商城账号 =====
{
  const page = await newPage();
  await page.goto(ADMIN);
  await page.fill('input[type=email]', EMAIL);
  await page.fill('input[type=password]', PASSWORD);
  await page.click('button[type=submit]');
  await has(page, 'h1', '工作台');

  await page.goto(`${ADMIN}/products`);
  check(await has(page, 'td', 'Book Tote 中号') || await has(page, 'td', 'Master 名匠系列'), '后台商品库列出导入的款式');
  check(await has(page, '.pager', `共 ${imported.productsCreated + imported.productsUpdated}`) || await has(page, '.pager', '共 '), '商品库有分页统计');
  await shot(page, 'admin-products');

  await page.selectOption('select[aria-label=上架状态]', '1');
  await page.fill('input[type=search]', 'Lady Dior');
  check(await has(page, 'td', 'Lady Dior 小号'), '商品库：按上架状态 + 关键词筛选');
  // 列表筛选后会重新加载并重置勾选：等列表稳定再勾选，被重新渲染打断时重试
  const pickAnd = async (name, button) => {
    for (let i = 0; ; i++) {
      try {
        await page.waitForLoadState('networkidle');
        const box = page.locator(`input[aria-label="选择 ${name}"]`);
        await box.waitFor({ timeout: 5000 });
        await box.check();
        await page.getByRole('button', { name: button, exact: true }).click({ timeout: 3000 });
        return;
      } catch (e) {
        if (i >= 2) throw e;
        await page.waitForTimeout(500);
      }
    }
  };
  await pickAnd('Lady Dior 小号', '下架');
  check(await has(page, '.alert', '已下架 1 款'), '商品库：批量下架');
  await page.selectOption('select[aria-label=上架状态]', '0');
  await pickAnd('Lady Dior 小号', '上架');
  check(await has(page, '.alert', '已上架 1 款'), '商品库：批量上架');

  await page.goto(`${ADMIN}/categories`);
  check(await has(page, 'b', '包袋') && await has(page, '.chip', '托特包'), '分类管理：两级分类树');
  await page.getByRole('button', { name: '+ 一级分类' }).click();
  await page.fill('.modal input[maxlength="30"]', '家居');
  await page.getByRole('button', { name: '保存' }).click();
  check(await has(page, 'b', '家居'), '分类管理：新增一级分类');
  page.once('dialog', (d) => d.accept());
  await page.locator('.tree-top', { hasText: '家居' }).getByRole('button', { name: '删除' }).click();
  await page.locator('.tree-top', { hasText: '家居' }).waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
  check(!(await page.locator('.tree-top', { hasText: '家居' }).count()), '分类管理：删除空分类');
  await shot(page, 'admin-categories');

  await page.goto(`${ADMIN}/products/import`);
  await has(page, 'td', '款式名称');
  await page.getByRole('button', { name: '从表格粘贴' }).click();
  await page.fill('.modal textarea', ['品牌\t款式名称\t型号\t分类\t颜色\t官网含税价\t上架\t备注', 'Dior\tBook Tote 中号\tM1296ZRIW\t托特包\t蓝色 Oblique\t520000\t是\t涨价', '不存在的牌子\t某款\t\t托特包\t\t1000\t\t', 'Gucci\t新款腰带\tGG-BELT-01\t腰带\t黑色\t六万\t\t'].join('\n'));
  await page.getByRole('button', { name: '检查' }).click();
  check(await has(page, '.alert-err', '有 2 处问题'), '导入：预检指出错误行，整批不写入');
  check(await has(page, 'td', '找不到品牌'), '导入：错误说明（找不到品牌）');
  await shot(page, 'admin-import-errors');
  await page.getByRole('button', { name: '取消', exact: true }).click();
  await page.getByRole('button', { name: '从表格粘贴' }).click();
  await page.fill('.modal textarea', ['品牌\t款式名称\t型号\t分类\t颜色\t官网含税价\t上架\t备注', 'Dior\tBook Tote 中号\tM1296ZRIW\t托特包\t蓝色 Oblique\t520000\t是\t涨价', 'Gucci\tGG 双面腰带\tGG-BELT-01\t腰带\t黑色 / 棕色\t64900\t是\t'].join('\n'));
  await page.getByRole('button', { name: '检查' }).click();
  check(await has(page, '.alert-info', '检查通过'), '导入：预检通过并给出统计');
  check(await has(page, '.alert-info', '备注'), '导入：不认识的列提示已忽略');
  await shot(page, 'admin-import-ok');
  await page.getByRole('button', { name: '确认导入' }).click();
  check(await has(page, '.alert-info', '导入完成'), '导入：确认后写入');

  const tote = (await T('GET', '/admin/catalog/products?q=M1296ZRIW')).rows[0];
  await page.goto(`${ADMIN}/products/${tote.id}`);
  check(await has(page, 'td', '¥520,000'), '款式详情：导入后官网价已更新');
  check(await has(page, '.kv', '包袋 › 托特包'), '款式详情：显示分类、图片、标签');
  await page.getByRole('button', { name: '编辑款式' }).click();
  await page.locator('.modal label.check', { hasText: '限量' }).locator('input').check();
  await page.getByRole('button', { name: '保存' }).click();
  check(await has(page, '.kv .tag', '限量'), '款式详情：编辑标签');
  await shot(page, 'admin-product-detail');

  await page.goto(`${ADMIN}/customers/${customer.id}`);
  check(await has(page, '.card', SHOP_EMAIL), '客户详情：显示商城账号');
  await page.locator('.card', { hasText: '商城账号' }).getByText(SHOP_EMAIL).click();
  check(await has(page, '.modal', '重置密码'), '客户详情：可重置商城密码 / 停用');
  check(await has(page, '.card', '王会计'), '客户详情：显示子账号');
  await shot(page, 'admin-customer-portal', false);
  await page.context().close();
}

// ===== 商城 =====
const page = await newPage();
await page.goto(SHOP);
check(await has(page, '.login-card', '同行商城'), '商城：未登录显示登录页');
await page.fill('input[type=email]', SHOP_EMAIL);
await page.fill('input[type=password]', 'wrong-password');
await page.click('button[type=submit]');
check(await has(page, '.alert-err', '邮箱或密码错误'), '商城：密码错误有提示');
await shot(page, 'shop-login', false);
await page.fill('input[type=password]', SHOP_PASSWORD);
await page.click('button[type=submit]');
check(await has(page, '.hero h1', '欢迎回来'), '商城：登录后进入首页');
check(await has(page, '.hero-credit', '可用授信额度'), '首页：显示可用授信额度');
check(await has(page, '.brand-tile', 'Dior') && await has(page, '.brand-tile em.off', '9 折'), '首页：品牌墙带供货折扣');
check(await has(page, '.cat-tile', '包袋') && (await page.locator('.pcard').count()) >= 10, '首页：分类入口、热门和新上架');
check(await page.locator('.pcard img.img').first().evaluate((el) => el.complete && el.naturalWidth > 0).catch(() => false), '首页：商品图能显示');
await shot(page, 'shop-home');

await page.locator('.cats-in a', { hasText: '包袋' }).click();
check(await has(page, 'h1', '包袋'), '分类页：从顶部分类进入');
await page.locator('.fgroup button.sub', { hasText: '托特包' }).click();
check(await has(page, 'h1', '托特包') && await has(page, '.pcard', 'Neverfull MM'), '分类页：二级分类筛选');
await page.locator('.fgroup button', { hasText: 'Dior' }).click();
check(await countIs(page, '.pcard', 1) && await has(page, '.pcard', 'Book Tote 中号'), '列表：分类 + 品牌组合筛选');
check(await has(page, '.pcard .price', '¥459,000 起') && await has(page, '.pcard .off', '9 折'), '列表：供货价 = 官网价 × 9 折（510,000 → 459,000）');
await page.getByRole('button', { name: '清除全部筛选' }).click();
await page.waitForURL((u) => !u.search);
await page.selectOption('select[aria-label=排序]', 'price_desc');
check(await has(page, '.pcard:first-child', 'Vintage Alhambra'), '列表：按价格从高到低排序');
await shot(page, 'shop-list');
await page.fill('input[aria-label=搜索商品]', 'tasaki');
await page.press('input[aria-label=搜索商品]', 'Enter');
check(await has(page, 'h1', 'tasaki') && await countIs(page, '.pcard', 2), '搜索：按品牌名搜到 2 款');

await page.goto(`${SHOP}/brands`);
check(await has(page, '.brand-tile', 'agete') && await has(page, '.brand-tile em.off', '8 折'), '品牌页：按字母分组，agete 8 折');
await shot(page, 'shop-brands');
await page.locator('.brand-tile', { hasText: 'Loewe' }).click();
check(await has(page, 'h1', 'Loewe') && await has(page, '.page-head', '供货折扣'), '品牌页 → 品牌商品列表');

await page.locator('.pcard', { hasText: 'Puzzle 小号' }).click();
check(await has(page, '.info h1', 'Puzzle 小号'), '详情页：打开');
check(await has(page, '.buy-row button', '请先选规格'), '详情页：多规格需先选择');
await page.locator('.chip', { hasText: '黑色' }).click();
check(await has(page, '.buy-price', '¥465,300'), '详情页：选规格后显示该规格供货价');
await page.locator('.gallery-thumbs button').nth(1).click();
await shot(page, 'shop-detail');
await page.getByRole('button', { name: '加入购物车' }).click();
check(await has(page, '.cart-link em', '1'), '详情页：加入购物车，角标 +1');

// 配货款 + 多数量
await page.goto(`${SHOP}/products?q=Alhambra`);
await page.locator('.pcard', { hasText: 'Sweet Alhambra' }).click();
check(await has(page, '.alert-warn', '配货'), '详情页：配货款有提示');
await page.goto(`${SHOP}/products?q=Le Pliage 饺子包`);
await page.locator('.pcard').first().click();
await page.locator('.chip', { hasText: '海军蓝' }).click();
await page.getByRole('button', { name: '增加' }).click();
await page.getByRole('button', { name: '增加' }).click();
await page.getByRole('button', { name: '立即下单' }).click();
check(await has(page, 'h1', '购物车') && await countIs(page, '.cart-row', 2), '立即下单 → 购物车有 2 行');
check(await has(page, '.sum', '¥518,760'), '购物车：合计 = 465,300 + 17,820 × 3');
check(await has(page, '.radio', '授信月结'), '购物车：授信客户默认授信月结');
await page.fill('.checkout textarea', '合并发货');
await shot(page, 'shop-cart');
await page.getByRole('button', { name: '提交订单' }).click();
check(await has(page, '.alert-ok', '已使用授信额度'), '下单：额度内自动确认并开始采购');
check(await has(page, 'h1 .tag', '采购中') && await has(page, '.steps li.now', '采购中'), '订单详情：状态与进度条');
check(await has(page, '.panel', '陈店长'), '订单详情：默认收货地址');
await shot(page, 'shop-order-detail');
check(!(await page.locator('.cart-link em').count()), '下单后购物车清空');

await page.goto(`${SHOP}/orders`);
check(await has(page, '.order-row', 'Puzzle 小号'), '订单列表');
await shot(page, 'shop-orders');

// 后台看到的是批发门户订单，并已生成采购任务
const orderNo = (await page.locator('.order-row .order-main > .muted').first().textContent()).split(' · ')[0];
const adminOrder = (await T('GET', `/admin/orders?q=${orderNo}`))[0];
check(adminOrder?.channel === 'wholesale_portal' && adminOrder.status === 'purchasing', `后台收到商城订单 ${orderNo}（批发门户，采购中）`);

// 询价 → 后台报价 → 接受
await page.goto(`${SHOP}/inquiry`);
await page.fill('.form textarea >> nth=0', 'Hermès Picotin 18 金棕色 银扣');
await page.fill('.form textarea >> nth=1', 'https://www.hermes.com/jp/ja/');
await page.fill('.form .row2 input >> nth=1', '650000');
await page.getByRole('button', { name: '提交询价' }).click();
check(await has(page, '.demand-row', 'Picotin 18') && await has(page, '.demand-row .tag', '找货中'), '询价：提交后出现在我的询价');
const demand = (await call('GET', '/shop/demands', shopToken))[0];
await T('POST', `/admin/demands/${demand.id}/quote`, { brandId: brandId('Hermès'), listPrice: 500_500, unitPriceOverride: 598_000, note: '东京有现货，约 5 天到仓' });
await page.reload();
check(await has(page, '.demand-row', '¥598,000') && await has(page, '.demand-row', '东京有现货'), '询价：后台报价后客户看到价格和说明');
await shot(page, 'shop-inquiry');
await page.getByRole('button', { name: '接受报价并下单' }).click();
check(await has(page, 'h1', 'W-') && await has(page, '.cart-row', '¥598,000'), '询价：接受报价生成订单');

// 额度不够
await page.goto(`${SHOP}/products?q=LOVE`);
await page.locator('.pcard', { hasText: 'LOVE 手镯' }).click();
await page.locator('.chip', { hasText: '17' }).click();
await page.getByRole('button', { name: '增加' }).click();
await page.getByRole('button', { name: '立即下单' }).click();
check(await has(page, '.checkout .alert-warn', '超出可用授信额度'), '购物车：超出授信额度有提示');
await page.getByRole('button', { name: '提交订单' }).click();
check(await has(page, 'h1 .tag', '待付款') && await has(page, '.alert', '授信额度不足'), '下单：额度不足停在待付款');
page.once('dialog', (d) => d.accept());
await page.getByRole('button', { name: '取消订单' }).click();
check(await has(page, 'h1 .tag', '已取消'), '订单：待付款时可自行取消');

await page.goto(`${SHOP}/statements`);
check(await has(page, '.stat', '可用额度') && await has(page, 'h1', '对账单'), '对账单页');
await page.goto(`${SHOP}/account`);
check(await has(page, '.stat', '已占用') && await has(page, '.addr', '陈店长'), '账户：授信占用和收货地址');
await page.getByRole('button', { name: '+ 新增地址' }).click();
await page.fill('.form input >> nth=0', '李经理');
await page.fill('.form input >> nth=1', '13700000000');
await page.fill('.form input >> nth=2', '香港九龙某某道 8 号');
await page.selectOption('.form select', 'HK');
await page.getByRole('button', { name: '保存' }).click();
check(await has(page, '.addr', '李经理'), '账户：新增收货地址');
await shot(page, 'shop-account');

// 权限：客户令牌不能调后台接口
const forbidden = await call('GET', '/admin/orders', shopToken).then(() => false, (e) => e.status === 403);
check(forbidden, '客户令牌调用后台接口被拒绝（403）');

// 下架的商品在商城看不到
const lady = (await T('GET', '/admin/catalog/products?q=M0531ONGE')).rows[0];
await T('PATCH', `/admin/products/${lady.id}`, { listed: false });
await page.goto(`${SHOP}/p/${lady.id}`);
check(await has(page, '.alert-err', '不存在'), '下架后商城详情页打不开');
await T('PATCH', `/admin/products/${lady.id}`, { listed: true });

// 财务子账号：能看对账单，看不到购物车 / 询价，商品页不能下单；主账号能看到子账号
await page.goto(`${SHOP}/account`);
check(await has(page, '.panel', '王会计'), '主账号在账户页看到子账号');
const fin = await newPage();
await fin.goto(SHOP);
await fin.fill('input[type=email]', FIN_EMAIL);
await fin.fill('input[type=password]', SHOP_PASSWORD);
await fin.click('button[type=submit]');
await has(fin, '.hero h1', '欢迎回来');
const finNav = await fin.locator('nav.links').innerText();
check(finNav.includes('对账单') && !finNav.includes('购物车') && !finNav.includes('询价'), `财务子账号菜单：${finNav.replace(/\s+/g, ' ')}`);
await fin.goto(`${SHOP}/p/${lady.id}`);
check(await has(fin, '.buy-row', '只能查看'), '财务子账号商品页不能下单');
await fin.context().close();

// 手机宽度
const mobile = await newPage({ width: 390, height: 844 });
await mobile.goto(SHOP);
await mobile.fill('input[type=email]', SHOP_EMAIL);
await mobile.fill('input[type=password]', SHOP_PASSWORD);
await mobile.click('button[type=submit]');
await has(mobile, '.hero h1', '欢迎回来');
check(await mobile.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), '手机宽度：首页没有横向滚动');
await shot(mobile, 'shop-mobile-home');
await mobile.getByRole('button', { name: '菜单' }).click();
check(await mobile.locator('.links.open a', { hasText: '订单' }).isVisible(), '手机宽度：菜单可展开');
await mobile.goto(`${SHOP}/products`);
await mobile.getByRole('button', { name: '筛选' }).click();
check(await mobile.locator('.filters.open').isVisible(), '手机宽度：筛选可展开');
await mobile.goto(`${SHOP}/p/${lady.id}`);
await has(mobile, '.info h1');
check(await mobile.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), '手机宽度：详情页没有横向滚动');
await shot(mobile, 'shop-mobile-detail');

await browser.close();
imageServer?.close();
if (failures.length) { console.log(`\n${failures.length} 项失败：\n- ${[...new Set(failures)].join('\n- ')}`); process.exit(1); }
console.log('\n全部通过');
console.log(`演示账号：商城 ${SHOP}  ${SHOP_EMAIL} / ${SHOP_PASSWORD}`);
