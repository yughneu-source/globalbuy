/** 退税单据链检查（纯函数） */
import { consumptionTaxOf } from './pricing';

export type MissingDoc = 'receipt' | 'inbound' | 'export' | 'tracking';

export interface LedgerFacts {
  receiptVerified: boolean;
  hasInbound: boolean;
  exportDeclarationNo: string | null | undefined;
  trackingNo: string | null | undefined;
}

export function missingDocs(f: LedgerFacts): MissingDoc[] {
  const m: MissingDoc[] = [];
  if (!f.receiptVerified) m.push('receipt');
  if (!f.hasInbound) m.push('inbound');
  if (!f.exportDeclarationNo) m.push('export');
  if (!f.trackingNo) m.push('tracking');
  return m;
}

/** 适格请求书登记号：T + 13 位数字 */
export const isValidInvoiceRegNo = (v: string | null | undefined): boolean => !!v && /^T\d{13}$/.test(v);

/** 申报期：出口（发货）所在月份，按日本时间 */
export function periodOf(d: Date): string {
  const jst = new Date(d.getTime() + 9 * 3600 * 1000);
  return jst.toISOString().slice(0, 7);
}

/** 凭证检查：返回需要人工注意的标记，不阻止提交 */
export function receiptFlags(input: { paidAmount: number; consumptionTax: number; invoiceRegNo?: string | null; budget?: number | null }): string[] {
  const flags: string[] = [];
  if (!isValidInvoiceRegNo(input.invoiceRegNo)) flags.push('invalid_invoice_reg_no');
  if (Math.abs(consumptionTaxOf(input.paidAmount) - input.consumptionTax) > 1) flags.push('tax_mismatch');
  if (input.budget != null && input.paidAmount > input.budget) flags.push('over_budget');
  return flags;
}
