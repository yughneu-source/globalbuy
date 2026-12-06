import { Role } from './auth';

/** 侧栏菜单；roles 与后端接口权限一致（不写 = 所有员工） */
export const NAV: { to: string; label: string; roles?: Role[] }[] = [
  { to: '/', label: '工作台' },
  { to: '/orders', label: '订单', roles: ['cs', 'wholesale_manager', 'finance', 'purchase_lead', 'warehouse'] },
  { to: '/demands', label: '需求单', roles: ['cs', 'wholesale_manager', 'merchandiser'] },
  { to: '/dispatch', label: '派单看板', roles: ['purchase_lead'] },
  { to: '/receipts', label: '凭证核验', roles: ['purchase_lead', 'finance'] },
  { to: '/warehouse', label: '仓库 / 物流', roles: ['warehouse', 'finance'] },
  { to: '/after-sales', label: '售后 / 退款', roles: ['cs', 'wholesale_manager', 'finance', 'warehouse', 'purchase_lead'] },
  { to: '/tax', label: '退税台账', roles: ['finance'] },
  { to: '/reports', label: '财务报表', roles: ['finance', 'wholesale_manager'] },
  { to: '/settlements', label: '结算 / 对账', roles: ['finance', 'purchase_lead', 'wholesale_manager'] },
  { to: '/products', label: '商品库' },
  { to: '/brands', label: '品牌' },
  { to: '/price-rules', label: '报价规则' },
  { to: '/channels', label: '采购渠道' },
  { to: '/customers', label: '客户', roles: ['cs', 'wholesale_manager', 'finance'] },
  { to: '/credit-requests', label: '授信审批', roles: ['wholesale_manager', 'finance'] },
  { to: '/buyers', label: '买手', roles: ['purchase_lead'] },
  { to: '/users', label: '员工账号', roles: ['super_admin'] },
  { to: '/settings', label: '系统参数', roles: ['finance'] },
  { to: '/audit-logs', label: '操作日志', roles: ['finance'] },
];
