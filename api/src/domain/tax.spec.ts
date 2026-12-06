import { isValidInvoiceRegNo, missingDocs, periodOf, receiptFlags } from './tax';

describe('tax', () => {
  it('missingDocs', () => {
    expect(missingDocs({ receiptVerified: true, hasInbound: true, exportDeclarationNo: 'X1', trackingNo: 'EM1' })).toEqual([]);
    expect(missingDocs({ receiptVerified: false, hasInbound: false, exportDeclarationNo: null, trackingNo: '' }))
      .toEqual(['receipt', 'inbound', 'export', 'tracking']);
  });
  it('登记号格式', () => {
    expect(isValidInvoiceRegNo('T1234567890123')).toBe(true);
    expect(isValidInvoiceRegNo('T123')).toBe(false);
    expect(isValidInvoiceRegNo(null)).toBe(false);
  });
  it('申报期按日本时间', () => {
    expect(periodOf(new Date('2026-11-30T16:00:00Z'))).toBe('2026-12'); // JST 12/1 01:00
    expect(periodOf(new Date('2026-11-30T14:00:00Z'))).toBe('2026-11');
  });
  it('凭证标记', () => {
    expect(receiptFlags({ paidAmount: 110000, consumptionTax: 10000, invoiceRegNo: 'T1234567890123', budget: 110000 })).toEqual([]);
    expect(receiptFlags({ paidAmount: 120000, consumptionTax: 5000, invoiceRegNo: 'X', budget: 110000 }))
      .toEqual(['invalid_invoice_reg_no', 'tax_mismatch', 'over_budget']);
  });
});
