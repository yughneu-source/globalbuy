/** 显示用的格式与中文标签 */
export type Tone = 'blue' | 'green' | 'amber' | 'red' | 'gray' | 'purple';

export const yen = (n: number | null | undefined) => (n === null || n === undefined ? '—' : `¥${Math.round(n).toLocaleString('ja-JP')}`);
/** 大金额用"万"显示：¥1,820万 */
export const yenMan = (n: number) => (Math.abs(n) >= 100_000 ? `¥${Math.round(n / 10_000).toLocaleString('ja-JP')}万` : yen(n));
export const pct = (r: number | null | undefined, digits = 1) => (r === null || r === undefined ? '—' : `${(r * 100).toFixed(digits)}%`);
/** 供货系数：0.9 → 9 折，1 → 原价，1.15 → 上浮 15% */
export const factor = (f: number | null | undefined) => {
  if (f === null || f === undefined) return '—';
  if (f === 1) return '原价';
  if (f < 1) return `${+(f * 10).toFixed(2)} 折`;
  return `上浮 ${+((f - 1) * 100).toFixed(1)}%`;
};

const tz = { timeZone: 'Asia/Tokyo' } as const;
export const dt = (s: string | null | undefined) =>
  s ? new Date(s).toLocaleString('zh-CN', { ...tz, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }) : '—';
export const day = (s: string | null | undefined) => (s ? new Date(s).toLocaleDateString('zh-CN', { ...tz, year: 'numeric', month: '2-digit', day: '2-digit' }) : '—');
export const todayJst = () => new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
export const monthJst = () => todayJst().slice(0, 7);
/** 距现在多少分钟（负数 = 已过去） */
export const minutesFromNow = (s: string) => Math.round((new Date(s).getTime() - Date.now()) / 60000);
export const duration = (min: number) => (Math.abs(min) >= 60 ? `${Math.floor(Math.abs(min) / 60)} 小时 ${Math.abs(min) % 60} 分` : `${Math.abs(min)} 分钟`);

type Labels = Record<string, [string, Tone]>;

export const ORDER_STATUS: Labels = {
  quoting: ['待审核', 'amber'], pending_payment: ['待付款', 'amber'], paid: ['已付款', 'blue'], purchasing: ['采购中', 'blue'],
  purchased: ['已买到', 'blue'], inbound: ['已入库 · 待发货', 'blue'], shipped: ['已发货', 'blue'], delivered: ['已签收', 'green'],
  completed: ['已完成', 'green'], cancelled: ['已取消', 'gray'],
};
export const ITEM_STATUS: Labels = {
  pending: ['待采购', 'gray'], purchasing: ['采购中', 'blue'], purchased: ['已买到', 'blue'], inbound: ['已入库', 'blue'],
  shipped: ['已发货', 'green'], cancelled: ['已取消', 'gray'],
};
export const TASK_STATUS: Labels = {
  waiting_dispatch: ['待派单', 'amber'], accepted: ['已接单', 'blue'], arrived: ['已到店', 'blue'], paid_unverified: ['待核验', 'amber'],
  verified: ['已核验', 'green'], delivered: ['已入库', 'green'], timeout: ['超时', 'red'], failed: ['买不到', 'red'], cancelled: ['已取消', 'gray'],
};
export const DEMAND_STATUS: Labels = {
  open: ['待报价', 'amber'], quoted: ['已报价', 'blue'], waiting: ['排队中', 'purple'], ordered: ['已下单', 'green'], closed: ['已关闭', 'gray'],
};
export const SETTLEMENT_STATUS: Labels = {
  draft: ['草稿', 'gray'], confirmed: ['已确认 · 待付', 'amber'], partially_paid: ['部分付款', 'blue'], paid: ['已结清', 'green'],
};
export const TAX_STATUS: Labels = {
  pending_docs: ['缺单据', 'amber'], ready: ['可申报', 'blue'], filed: ['已申报', 'green'], refunded: ['已退税', 'green'], rejected: ['被驳回', 'red'],
};
export const BUYER_STATUS: Labels = { active: ['在岗', 'green'], frozen: ['冻结', 'red'], left: ['离职', 'gray'] };

export const CUSTOMER_TYPE: Record<string, string> = { wholesale: '同行', retail: '零售', overseas: '海外' };
export const PROCUREMENT: Record<string, string> = { A: 'A 类 · 官网下单', B: 'B 类 · 门店买手', C: 'C 类 · 配货定向' };
export const ROUTE: Record<string, string> = { jp_direct: '日本直邮', cbec: '跨境电商', hk_transit: '香港中转' };
export const MODE: Record<string, string> = { grab: '抢单', assign: '指派', directed: '定向' };
/** 买手等级 1–5；4 级以上可接 C 类定向任务。默认额度 / 佣金与后端 domain/buyer-level.ts 一致 */
export const BUYER_LEVEL: Record<number, string> = { 1: '1 级', 2: '2 级', 3: '3 级', 4: '4 级', 5: '5 级' };
export const LEVEL_DEFAULTS: Record<number, { perOrderLimit: number; commissionRate: number }> = {
  1: { perOrderLimit: 300_000, commissionRate: 0.02 }, 2: { perOrderLimit: 500_000, commissionRate: 0.0225 },
  3: { perOrderLimit: 1_000_000, commissionRate: 0.025 }, 4: { perOrderLimit: 2_000_000, commissionRate: 0.0275 },
  5: { perOrderLimit: 3_000_000, commissionRate: 0.03 },
};
export const levelTone = (l: number) => (l >= 4 ? 'purple' : l >= 2 ? 'blue' : 'gray') as 'purple' | 'blue' | 'gray';
export const PAY_MODE: Record<string, string> = { full: '先付款', credit: '授信', deposit: '定金' };
export const CHANNEL_KIND: Record<string, string> = { department_store: '百货商场', boutique: '品牌直营店', online: '官网' };
export const ORDER_CHANNEL: Record<string, string> = { admin: '后台录入', miniapp: '零售小程序', wholesale_portal: '批发门户', overseas_web: '海外站', api: '接口' };
export const PAYMENT_METHOD: Record<string, string> = {
  wechat: '微信', alipay: '支付宝', card: '银行卡', bank: '银行转账', paypal: 'PayPal', cash: '现金', other: '其他', statement_adjustment: '对账调整',
};
export const MISSING_DOC: Record<string, string> = { receipt: '凭证', inbound: '入库', export: '出口许可书', tracking: '运单号' };
export const RECEIPT_FLAG: Record<string, string> = {
  invalid_invoice_reg_no: '登记号无效', tax_mismatch: '税额不符', over_budget: '超预算', rejected: '已驳回',
};
export const ROLE: Record<string, string> = {
  super_admin: '超级管理员', merchandiser: '商品专员', cs: '客服', wholesale_manager: '批发客户经理',
  purchase_lead: '采购主管', warehouse: '仓库', finance: '财务',
};
export const PRODUCT_TAG: Labels = { hot: ['热门', 'red'], new: ['新品', 'green'], limited: ['限量', 'purple'], allocation: ['配货', 'amber'] };
