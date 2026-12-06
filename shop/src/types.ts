/** 商城接口返回的数据结构 */
/** 主账号 owner：全部功能；下单员 orderer：看货、下单、询价；财务 finance：看订单和对账单 */
export type PortalRole = 'owner' | 'orderer' | 'finance';
export interface Me {
  id: number; name: string; companyName: string | null; type: string; level: string; phone: string | null; email: string | null;
  user: { id: number; name: string; email: string; role: PortalRole } | null;
  currency: string; deposit: number; addresses: Address[]; credit: { creditLimit: number; used: number; available: number };
}
export interface Address { id: number; country: string; recipient: string; phone: string; address: string; isDefault: boolean }
export interface Category { id: number; name: string; count: number; children: { id: number; name: string; count: number }[] }
export interface BrandItem { id: number; code: string; nameZh: string; nameEn: string; category: string; count: number; factor: number | null }
export interface ProductCard {
  id: number; name: string; nameZh: string | null; series: string | null; brandId: number; brandName: string; brandNameEn: string; image: string | null; tags: string[];
  listPriceMin: number | null; listPriceMax: number | null; priceMin: number | null; priceMax: number | null; factor: number | null;
  skuCount: number; needsConfirm: boolean;
}
export interface Sku { id: number; color: string | null; size: string | null; skuCode: string | null; listPrice: number | null; stockStatus: string; price: number | null }
export interface ProductFull {
  id: number; name: string; nameZh: string | null; series: string | null; modelNo: string | null; material: string | null; description: string | null; images: string[];
  tags: string[]; sourceUrl: string | null; brandId: number; brandName: string; brandNameEn: string; logisticsNote: string | null;
  needsConfirm: boolean; category: { id: number; name: string; parent: { id: number; name: string } | null } | null; factor: number | null; skus: Sku[];
}
export interface Home { categories: Category[]; brands: BrandItem[]; hot: ProductCard[]; fresh: ProductCard[] }
export interface Paged<T> { rows: T[]; total: number; page: number; pageSize: number }
export interface OrderRow {
  id: number; orderNo: string; status: string; goodsAmount: number; shippingFee: number; paidJpy: number; payMode: string; createdAt: string;
  itemCount: number; firstItem: string | null; image: string | null;
}
export interface OrderFull {
  id: number; orderNo: string; status: string; goodsAmount: number; shippingFee: number; paidJpy: number; shippingPaidJpy: number; payMode: string;
  route: string | null; remark: string | null; createdAt: string; placedByName: string | null; address: Address | null; notice?: string | null;
  items: { id: number; description: string; qty: number; listPrice: number; unitPrice: number; status: string; brandName: string; productId: number | null; image: string | null }[];
  payments: { id: number; method: string; amountJpy: number; purpose: string; paidAt: string }[];
  shipments: { id: number; shipmentNo: string; route: string; carrier: string; trackingNo: string | null; shippedAt: string; deliveredAt: string | null }[];
}
export interface Demand {
  id: number; requestNo: string; description: string; brandName: string | null; images: string[]; links: string[]; qty: number; maxPrice: number | null;
  status: string; listPrice: number | null; unitPrice: number | null; quoteNote: string | null; quotedAt: string | null; orderId: number | null; createdAt: string;
}
export interface Statement {
  id: number; settlementNo: string; periodFrom: string; periodTo: string; amount: number; paidAmount: number; outstanding: number; status: string;
  confirmedAt: string | null; paidAt: string | null;
  lines?: { id: number; lineType: string; orderId: number | null; description: string; amount: number }[];
  payments?: { id: number; amount: number; method: string; reference: string | null; paidAt: string }[];
}
