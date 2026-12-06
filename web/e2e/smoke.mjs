/**
 * 后台冒烟测试：先通过接口造一批演示数据，再用浏览器打开每个页面并走几条主要操作。
 *
 * 需要一个**新建的空库**上跑着的后端（SMS_DEV_ECHO=1，用于买手验证码）和前端（vite preview / dev）：
 *   BASE_URL=http://localhost:4173 ADMIN_EMAIL=admin@example.com ADMIN_PASSWORD=... node e2e/smoke.mjs
 * SHOTS=目录  时保存每个页面的截图。
 */
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';

// 用环境里已装好的 Playwright（require 能找到全局安装；项目里装了也一样能用）
const { chromium } = createRequire(import.meta.url)('playwright');

const BASE = process.env.BASE_URL ?? 'http://localhost:4173';
const EMAIL = process.env.ADMIN_EMAIL ?? 'admin@example.com';
const PASSWORD = process.env.ADMIN_PASSWORD;
const SHOTS = process.env.SHOTS;
if (!PASSWORD) throw new Error('需要 ADMIN_PASSWORD');

// ---------- 接口造数 ----------
async function call(method, path, token, body) {
  const res = await fetch(`${BASE}/api${path}`, {
    method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => undefined);
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${JSON.stringify(data)}`);
  return data;
}
const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);

async function seedDemo() {
  const root = (await call('POST', '/auth/admin/login', null, { email: EMAIL, password: PASSWORD })).token;
  const T = (m, p, b) => call(m, p, root, b);
  const brands = await T('GET', '/admin/brands');
  const brand = (en) => brands.find((b) => b.nameEn === en).id;
  const [dior, cartier, hermes, prada] = ['Dior', 'Cartier', 'Hermès', 'Prada'].map((n) => brands.find((b) => b.nameEn.startsWith(n.slice(0, 5)))?.id ?? brand(n));

  for (const [role, name] of [['cs', '客服 A'], ['purchase_lead', '采购主管 B'], ['warehouse', '仓库 C'], ['finance', '财务 D'], ['wholesale_manager', '批发经理 E'], ['merchandiser', '商品专员 F']]) {
    await T('POST', '/admin/users', { name, email: `${role}@example.com`, roles: [role], password: 'Staffpass123' });
  }
  await T('POST', '/admin/fx-rates', { currency: 'CNY', jpyPerUnit: 21.5, markup: 0.01 });
  await T('POST', '/admin/price-rules', { brandId: dior, customerType: 'retail', priceFactor: 1.15 });
  await T('POST', '/admin/price-rules', { brandId: dior, customerType: 'wholesale', priceFactor: 0.9, minMargin: 0 });
  await T('POST', '/admin/price-rules', { brandId: hermes, customerType: 'wholesale', priceFactor: 1.0 });
  const isetan = await T('POST', '/admin/channels', { name: '伊势丹 新宿店', kind: 'department_store', city: '东京', conditions: '外商卡 5%' });
  const takashimaya = await T('POST', '/admin/channels', { name: '高岛屋 日本桥店', kind: 'department_store', city: '东京' });
  await T('POST', `/admin/channels/${isetan.id}/discounts`, { brandId: dior, discountRate: 0.05 });
  await T('POST', `/admin/channels/${takashimaya.id}/discounts`, { brandId: cartier, discountRate: 0.08 });
  await T('POST', `/admin/channels/${takashimaya.id}/discounts`, { brandId: hermes, discountRate: 0.03 });

  const sku = async (brandId, name, listPrice, extra = {}) => (await T('POST', '/admin/products', { brandId, name, skus: [{ listPrice, color: extra.color }], ...extra.p })).skus[0].id;
  const tote = await sku(dior, 'Book Tote 中号', 500_000, { color: 'Oblique' });
  const love = await sku(cartier, 'LOVE 手镯', 1_000_000, { color: '黄金 · 17' });
  const picotin = await sku(hermes, 'Picotin 18', 462_000, { color: '金扣', p: { procurement: 'C', scarcity: 2 } });
  const reEdition = await sku(prada, 'Re-Edition 2005', 280_000);

  const shop = await T('POST', '/admin/customers', { type: 'wholesale', name: '上海某买手店', currency: 'JPY', creditLimit: 20_000_000, deposit: 3_000_000 });
  const retail = await T('POST', '/admin/customers', { type: 'retail', name: '王女士', currency: 'CNY', phone: '138-0000-0000' });

  const b1 = await T('POST', '/admin/buyers', { name: '佐藤', phone: '090-1000-0001', city: '东京', areas: ['新宿'], level: 3, perOrderLimit: 2_000_000 });
  await T('POST', '/admin/buyers', { name: '陈静', phone: '090-1000-0002', city: '东京', areas: ['银座'], level: 5, perOrderLimit: 2_000_000, brandIds: [hermes, cartier] });
  await T('POST', '/admin/buyers', { name: '山田', phone: '090-1000-0003', city: '东京', level: 4, perOrderLimit: 2_000_000 });
  const code = await call('POST', '/auth/buyer/code', null, { phone: '090-1000-0001' });
  const buyer = (await call('POST', '/auth/buyer/login', null, { phone: '090-1000-0001', code: code.devCode })).token;

  // 1) 同行授信单：采购 → 核验 → 入库 → 发货（缺出口许可书）
  const o1 = await T('POST', '/admin/orders', { customerId: shop.id, payMode: 'credit', route: 'hk_transit', items: [{ skuId: love }, { skuId: tote }] });
  await T('POST', `/admin/orders/${o1.id}/confirm-credit`);
  const ibs = [];
  for (const task of (await T('GET', `/admin/orders/${o1.id}`)).tasks) {
    await call('POST', `/buyer/tasks/${task.id}/grab`, buyer, {});
    await call('POST', `/buyer/tasks/${task.id}/arrive`, buyer, {});
    const paid = Math.round(task.budget * 0.95);
    const rec = await call('POST', `/buyer/tasks/${task.id}/receipt`, buyer, { storeName: task.channelName ?? '百货店', paidAmount: paid, consumptionTax: Math.round(paid * 10 / 110), invoiceRegNo: 'T1234567890123' });
    await T('POST', `/admin/purchase-records/${rec.id}/verify`, { approve: true });
    ibs.push((await T('POST', '/admin/inbounds', { purchaseRecordId: rec.id, warehouseCode: 'JP-TYO', photos: ['qc-1.jpg', 'qc-2.jpg'] })).id);
  }
  await T('PATCH', `/admin/orders/${o1.id}/shipping-fee`, { shippingFee: 18_000 });
  await T('POST', '/admin/shipments', { inboundIds: ibs, route: 'hk_transit', warehouseCode: 'JP-TYO', carrier: 'DHL', trackingNo: 'DHL123456' });

  // 2) 同行授信单：已派单待抢 + 一件已上传小票待核验（税额不符）
  const o2 = await T('POST', '/admin/orders', { customerId: shop.id, payMode: 'credit', items: [{ skuId: tote }, { skuId: love }] });
  await T('POST', `/admin/orders/${o2.id}/confirm-credit`);
  const t2 = (await T('GET', `/admin/orders/${o2.id}`)).tasks.find((t) => t.budget > 900_000);
  await call('POST', `/buyer/tasks/${t2.id}/grab`, buyer, {});
  await call('POST', `/buyer/tasks/${t2.id}/arrive`, buyer, {});
  await call('POST', `/buyer/tasks/${t2.id}/receipt`, buyer, { storeName: '高岛屋 日本桥店', paidAmount: 932_000, consumptionTax: 80_000, invoiceRegNo: 'T1234567890123' });

  // 3) C 类配货单：待定向派单
  const o3 = await T('POST', '/admin/orders', { customerId: shop.id, payMode: 'credit', items: [{ skuId: picotin }] });
  await T('POST', `/admin/orders/${o3.id}/confirm-credit`);

  // 4) 零售人民币单：利润低于下限（Prada 无折扣渠道，手工价偏低）→ 待审核
  await T('POST', '/admin/price-rules', { brandId: prada, customerType: 'retail', priceFactor: 1.0, minMargin: 0.08 });
  await T('POST', '/admin/orders', { customerId: retail.id, items: [{ skuId: reEdition }] });

  // 5) 需求单
  await T('POST', '/admin/demands', { customerId: retail.id, brandId: dior, description: '客户发图：Lady Dior 中号 黑色 金扣', images: ['wx-0601.jpg'], maxPrice: 700_000 });
  // 6) 授信申请：批发客户经理申请把额度调到 2500 万（超过 200 万，需超级管理员批）
  const mgr = (await call('POST', '/auth/admin/login', null, { email: 'wholesale_manager@example.com', password: 'Staffpass123' })).token;
  await call('POST', `/admin/customers/${shop.id}/credit-requests`, mgr, { requestedLimit: 25_000_000, reason: '年底备货' });
  return { buyerId: b1.id, o1: o1.id, root };
}

// ---------- 浏览器 ----------
const PAGES = [
  ['/', '工作台'], ['/orders', '订单'], ['/orders/new', '新建订单'], ['/orders/import', '批量导入订单'], ['/orders/1', '-2'], ['/demands', '需求单'], ['/demands/1', 'D-'],
  ['/dispatch', '派单看板'], ['/receipts', '凭证核验'], ['/warehouse?tab=inbound', '仓库'], ['/warehouse?tab=transit', '仓库'], ['/warehouse?tab=ship', '仓库'],
  ['/warehouse?tab=shipments', '仓库'], ['/tax', '退税台账'], ['/settlements', '结算'], ['/brands', '商品'], ['/brands/1', ''],
  ['/price-rules', '报价规则'], ['/channels', '采购渠道'], ['/customers', '客户'], ['/customers/1', '上海某买手店'], ['/buyers', '买手'],
  ['/credit-requests', '授信审批'], ['/after-sales', '售后'], ['/after-sales?tab=refunds', '售后'], ['/after-sales?tab=qc', '售后'], ['/reports', '财务报表'], ['/reports?tab=aging', '财务报表'], ['/reports?tab=tax', '财务报表'], ['/users', '员工账号'], ['/settings', '系统参数'], ['/audit-logs', '操作日志'], ['/account', '修改密码'],
];

let failures = 0;
/** 等待元素出现指定文字（页面数据异步刷新） */
const waitText = (sel, text) => page.locator(sel, { hasText: text }).first().waitFor({ timeout: 5000 }).then(() => true, () => false);
const check = (ok, msg) => { console.log(`${ok ? '✓' : '✗'} ${msg}`); if (!ok) failures++; };

const demo = await seedDemo();
console.log('演示数据已创建');
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => m.type() === 'error' && errors.push(`console: ${m.text()}`));
page.on('response', (r) => r.url().includes('/api/') && r.status() >= 500 && errors.push(`${r.status()} ${r.url()}`));

const login = async (email, password) => {
  await page.goto(BASE);
  await page.getByLabel('邮箱').fill(email);
  await page.getByLabel('密码').fill(password);
  await page.getByRole('button', { name: '登录' }).click();
  await page.getByRole('heading', { name: '工作台' }).waitFor();
};
await login(EMAIL, PASSWORD);
check(true, '超级管理员登录');

for (const [path, text] of PAGES) {
  errors.length = 0;
  await page.goto(`${BASE}${path}`);
  await page.waitForLoadState('networkidle');
  const h1 = await page.locator('h1').first().textContent();
  const errBox = await page.locator('.alert-err').count();
  check(h1?.includes(text) && errBox === 0 && errors.length === 0, `${path} 「${h1?.trim()}」${errBox ? ' 页面报错' : ''}${errors.length ? ` ${errors.join(' | ')}` : ''}`);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${path.replace(/[/?=&]+/g, '_') || 'home'}.png`, fullPage: true });
}

// 工作台数字
await page.goto(BASE);
await page.waitForLoadState('networkidle');
check(await page.getByText('C 类待定向').count() > 0, '工作台"需要马上处理"有 C 类待定向');
check(await page.getByText('利润低于下限').count() > 0, '工作台有利润待审核');
check(await page.getByText('缺出口单据').count() > 0, '工作台有缺出口单据');
check(await page.getByText('授信待审批').count() > 0, '工作台有授信待审批');

await page.goto(`${BASE}/credit-requests`);
await page.getByRole('button', { name: '批准' }).first().click();
check(await waitText('.toast, [role=status], body', '已批准'), '超级管理员批准超过 200 万的授信申请');
await page.goto(`${BASE}/customers/1`);
check(await waitText('main', '¥25,000,000'), '批准后客户授信额度更新');

// 派单看板：给 C 类任务定向派单（推荐有爱马仕关系的陈静）
await page.goto(`${BASE}/dispatch`);
await page.locator('.tcard', { hasText: 'Picotin' }).click();
const first = page.locator('.cand').first();
await first.waitFor();
check((await first.textContent()).includes('陈静'), '定向派单首位推荐有品牌关系的资深买手');
await first.getByRole('button', { name: '派单' }).click();
await page.getByText('已派给 陈静').waitFor();
check(true, '定向派单成功');

// 凭证核验：税额不符的凭证可以驳回
await page.goto(`${BASE}/receipts`);
await page.getByText('税额不符').first().waitFor();
await page.getByRole('button', { name: '驳回' }).first().click();
await page.getByRole('dialog').locator('textarea').fill('税额与小票不符，请重新拍照上传');
await page.getByRole('dialog').getByRole('button', { name: '确定' }).click();
await page.getByText('已驳回').waitFor();
check(true, '凭证驳回');

// 新建订单：选客户 + 品牌 + 款式 → 自动试算 → 提交
await page.goto(`${BASE}/orders/new`);
await page.getByLabel('客户').selectOption({ label: '上海某买手店（同行 · 授信）' });
await page.getByLabel('品牌').first().selectOption({ label: '迪奥 Dior' });
await page.getByLabel('款式').first().selectOption({ label: 'Book Tote 中号' });
await page.getByText('客户单价').waitFor();
check((await page.locator('main').textContent()).includes('¥450,000'), '试算：Dior 同行 9 折 = ¥450,000');
await page.getByRole('button', { name: /提交/ }).click();
await page.waitForURL(/\/orders\/\d+$/);
check(await waitText('h1', '待付款'), '提交后进入订单详情（待付款）');
await page.getByRole('button', { name: '授信确认' }).click();
await page.getByText('已确认授信，开始采购').waitFor();
check(true, '订单详情：授信确认');

// 物流：补录出口许可书 → 退税台账可申报
await page.goto(`${BASE}/warehouse?tab=shipments`);
await page.getByRole('button', { name: '补录' }).first().click();
await page.getByRole('dialog').getByLabel('出口许可书编号').fill('EXP-2026-0001');
await page.getByRole('dialog').getByRole('button', { name: '保存' }).click();
await page.getByText('已保存，退税台账已更新').waitFor();
await page.goto(`${BASE}/tax`);
await page.waitForLoadState('networkidle');
check((await page.locator('.stat').first().textContent()).match(/¥[1-9]/) !== null, '补录后退税台账出现可申报金额');

// 香港仓（自营）：收货 → 从香港仓发给客户
await page.goto(`${BASE}/warehouse?tab=transit`);
await page.getByRole('button', { name: '确认收货' }).first().click();
check(await waitText('body', '已收货'), '香港仓确认收货');
await page.goto(`${BASE}/warehouse?tab=ship`);
await page.getByLabel('仓库').selectOption('HK-01');
check(await waitText('.card', '香港仓库存'), '待发货切到香港仓库存');
await page.locator('label.check.strong input').first().check();
await page.getByRole('button', { name: /登记发货（2 件）/ }).click();
await page.getByRole('dialog').getByLabel('运单号').fill('SF1234567');
await page.getByRole('dialog').getByRole('button', { name: '确认发货' }).click();
await page.getByRole('dialog').waitFor({ state: 'hidden' });
check((await call('GET', `/admin/orders/${demo.o1}`, demo.root)).status === 'shipped', '香港仓发出后订单变为已发货');

// 售后：订单详情发起（运输损坏）→ 财务部分退款 → 冲减货款
await page.goto(`${BASE}/orders/${demo.o1}`);
await page.getByRole('button', { name: '发起售后' }).click();
await page.getByRole('dialog').getByLabel('类型').selectOption('damaged');
await page.getByRole('dialog').getByLabel('问题描述').fill('外盒运输中压坏，商品本体完好');
await page.getByRole('dialog').getByRole('button', { name: '提交' }).click();
check(await waitText('body', '已提交售后'), '订单详情发起售后');
await page.goto(`${BASE}/after-sales`);
await page.getByRole('button', { name: '处理' }).first().click();
await page.getByRole('dialog').getByLabel('处理方式').selectOption('partial_refund');
await page.getByRole('dialog').getByLabel('退款金额（日元）').fill('10000');
await page.getByRole('dialog').getByRole('button', { name: '确定' }).click();
check(await waitText('body', '已处理'), '财务部分退款 ¥10,000');
await page.goto(`${BASE}/orders/${demo.o1}`);
check(await waitText('main', '部分退款 ¥10,000'), '订单详情显示售后处理结果');

// 结算：生成同行对账单 → 财务确认 → 部分收款
await page.goto(`${BASE}/settlements`);
await page.getByRole('tab', { name: '同行对账单' }).click();
await page.getByRole('button', { name: '生成同行对账单' }).click();
await page.getByRole('dialog').getByRole('button', { name: '生成草稿' }).click();
await page.getByText(/已生成 1 张草稿/).waitFor();
await page.locator('tbody tr').first().click();
await page.getByRole('button', { name: '财务确认' }).click();
await page.getByText('已确认').first().waitFor();
await page.getByRole('button', { name: '登记收款' }).click();
await page.getByRole('dialog').getByLabel('金额（日元）').fill('500000');
await page.getByRole('dialog').getByRole('button', { name: '确定' }).click();
await page.getByText('收款已登记，已按订单冲账').waitFor();
check(await waitText('h1', '部分付款'), '对账单部分收款后状态为"部分付款"');
await page.goto(`${BASE}/reports?tab=aging`);
check(await waitText('tbody', '上海某买手店'), '应收账龄显示未付清的同行');
await page.goto(`${BASE}/reports`);
check(await waitText('.stats', '毛利'), '利润报表');


// 客户跟进：记录 → 时间线出现
await page.goto(`${BASE}/customers/1`);
await page.getByLabel('沟通内容').fill('客户问 Book Tote 新色什么时候到');
await page.getByRole('button', { name: '记录', exact: true }).click();
check(await waitText('.timeline', '客户问 Book Tote 新色'), '客户跟进记录出现在时间线');

// 批量导入订单：粘贴 → 预览 → 生成
await page.goto(`${BASE}/orders/import`);
await page.getByText('或直接粘贴').click();
await page.getByLabel('粘贴表格').fill('客户,品牌,型号或款式,数量,付款方式\n上海某买手店,Dior,Book Tote 中号,1,授信');
await page.getByRole('button', { name: '检查' }).click();
check(await waitText('body', '1 行 → 1 张订单'), '批量导入预览');
await page.getByRole('button', { name: /确认生成 1 张订单/ }).click();
check(await waitText('body', '已生成 1 张订单'), '批量导入生成订单');

// 系统参数：改定金比例 → 操作日志有记录 → 恢复默认
await page.goto(`${BASE}/settings`);
await page.getByLabel('定金比例').fill('40');
await page.locator('.line-row', { hasText: '定金比例' }).getByRole('button', { name: '保存' }).click();
check(await waitText('body', '定金比例 已保存'), '系统参数：修改定金比例');
await page.goto(`${BASE}/audit-logs`);
check(await waitText('tbody', '"to":0.4'), '操作日志记录参数修改');
await page.goto(`${BASE}/settings`);
await page.locator('.line-row', { hasText: '定金比例' }).getByRole('button', { name: '恢复默认' }).click();
check(await waitText('body', '已恢复默认'), '系统参数：恢复默认');

// 角色：仓库只能看到仓库相关菜单，直接打开退税台账提示无权限
await page.getByRole('button', { name: '退出登录' }).click();
await login('warehouse@example.com', 'Staffpass123');
const menu = await page.locator('.nav').textContent();
check(menu.includes('仓库') && !menu.includes('退税台账') && !menu.includes('员工账号'), `仓库角色菜单：${menu}`);
await page.goto(`${BASE}/tax`);
check(await waitText('.alert', '没有权限'), '仓库打开退税台账提示无权限');

// 手机宽度：侧栏折到上方
await page.setViewportSize({ width: 390, height: 844 });
await page.goto(BASE);
await page.getByRole('button', { name: '菜单' }).click();
check(await page.locator('.nav a').first().isVisible(), '手机宽度：菜单可展开');
if (SHOTS) await page.screenshot({ path: `${SHOTS}/mobile.png` });

await browser.close();
console.log(failures ? `\n${failures} 项失败` : '\n全部通过');
process.exit(failures ? 1 : 0);
