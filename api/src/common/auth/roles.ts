export type AdminRole = 'super_admin' | 'merchandiser' | 'cs' | 'wholesale_manager' | 'purchase_lead' | 'warehouse' | 'finance';

export const ROLE_LABELS: Record<AdminRole, string> = {
  super_admin: '超级管理员',
  merchandiser: '商品专员',
  cs: '客服',
  wholesale_manager: '批发客户经理',
  purchase_lead: '采购主管',
  warehouse: '仓库',
  finance: '财务',
};
