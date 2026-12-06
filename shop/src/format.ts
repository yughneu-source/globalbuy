/** 显示用的格式与中文标签 */
export const yen = (n: number | null | undefined) => (n === null || n === undefined ? '—' : `¥${Math.round(n).toLocaleString('ja-JP')}`);
export const range = (min: number | null, max: number | null) => (min === null ? null : max === null || max === min ? yen(min) : `${yen(min)} 起`);
/** 供货系数：0.9 → 9 折，1 → 原价 */
export const factor = (f: number | null | undefined) => {
  if (f === null || f === undefined) return '询价';
  if (f === 1) return '原价';
  if (f < 1) return `${+(f * 10).toFixed(2)} 折`;
  return `上浮 ${+((f - 1) * 100).toFixed(1)}%`;
};
const tz = { timeZone: 'Asia/Tokyo' } as const;
export const dt = (s: string | null | undefined) =>
  s ? new Date(s).toLocaleString('zh-CN', { ...tz, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }) : '—';
export const day = (s: string | null | undefined) => (s ? new Date(s).toLocaleDateString('zh-CN', { ...tz, year: 'numeric', month: '2-digit', day: '2-digit' }) : '—');

export type Tone = 'ink' | 'gold' | 'green' | 'amber' | 'red' | 'gray';
type Labels = Record<string, [string, Tone]>;
/** 客户看到的订单状态（比后台少几个内部环节的说法） */
export const ORDER_STATUS: Labels = {
  quoting: ['待确认', 'amber'], pending_payment: ['待付款', 'amber'], paid: ['已付款 · 待采购', 'ink'], purchasing: ['采购中', 'ink'],
  purchased: ['已买到', 'ink'], inbound: ['已到仓 · 待发货', 'ink'], shipped: ['已发货', 'gold'], delivered: ['已签收', 'green'],
  completed: ['已完成', 'green'], cancelled: ['已取消', 'gray'],
};
export const ORDER_STEPS: [string, string][] = [['pending_payment', '下单'], ['purchasing', '采购中'], ['purchased', '已买到'], ['inbound', '到仓质检'], ['shipped', '已发货'], ['delivered', '已签收']];
export const ITEM_STATUS: Labels = {
  pending: ['待采购', 'gray'], purchasing: ['采购中', 'ink'], purchased: ['已买到', 'ink'], inbound: ['已到仓', 'ink'], shipped: ['已发货', 'gold'], cancelled: ['已取消', 'gray'],
};
export const DEMAND_STATUS: Labels = {
  open: ['找货中', 'amber'], quoted: ['已报价', 'gold'], waiting: ['排队等货', 'ink'], ordered: ['已下单', 'green'], closed: ['已关闭', 'gray'],
};
export const STATEMENT_STATUS: Labels = { confirmed: ['待付款', 'amber'], partially_paid: ['部分已付', 'amber'], paid: ['已结清', 'green'] };
export const TAG: Record<string, string> = { hot: '热门', new: '新品', limited: '限量', allocation: '配货' };
export const ROUTE: Record<string, string> = { jp_direct: '日本直邮', hk_transit: '香港中转', cbec: '跨境电商' };
export const PAY_MODE: Record<string, string> = { full: '先付款', credit: '授信月结', deposit: '定金' };
export const PAYMENT_METHOD: Record<string, string> = { wechat: '微信', alipay: '支付宝', card: '银行卡', bank: '银行转账', paypal: 'PayPal' };
export const COUNTRY: Record<string, string> = { CN: '中国大陆', HK: '香港', TW: '台湾', US: '美国', SG: '新加坡', JP: '日本' };
export const skuLabel = (s: { color: string | null; size: string | null; skuCode?: string | null }) => [s.color, s.size].filter(Boolean).join(' · ') || s.skuCode || '标准款';
