/** 选择器：品牌 → 款式 → 规格；客户 */
import { useEffect, useState } from 'react';
import { api } from './api';
import { CUSTOMER_TYPE, yen } from './format';
import { Field, Select, useLoad } from './ui';

export interface Brand { id: number; code: string; nameZh: string; nameEn: string; category: string; defaultProcurement: string; active: boolean }
export interface Customer { id: number; type: string; name: string; companyName: string | null; currency: string; creditLimit: number; level: string }
interface Product { id: number; name: string; modelNo: string | null; series: string | null }
interface Sku { id: number; color: string | null; size: string | null; skuCode: string | null; listPrice: number | null }

let brandCache: Promise<Brand[]> | null = null;
export const loadBrands = () => (brandCache ??= api.get<Brand[]>('/admin/brands').catch((e) => { brandCache = null; throw e; }));
export const brandLabel = (b: Brand) => `${b.nameZh}${b.nameEn && b.nameEn !== b.nameZh ? ` ${b.nameEn}` : ''}`;
export const skuLabel = (s: Sku) => [s.color, s.size, s.skuCode].filter(Boolean).join(' · ') || '标准';

export function BrandSelect({ value, onChange, placeholder = '选择品牌', label = '品牌' }: { value: string; onChange(v: string): void; placeholder?: string; label?: string }) {
  const { data } = useLoad(loadBrands);
  return (
    <Field label={label}>
      <Select value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder}
        options={(data ?? []).filter((b) => b.active).map((b) => [b.id, brandLabel(b)])} />
    </Field>
  );
}

/** 选到规格时回调 skuId 和官网价；只选品牌时 skuId 为空 */
export function SkuPicker({ brandId, onBrand, onSku, initialBrand }: {
  brandId: string; onBrand(v: string): void; onSku(sku: { skuId?: number; listPrice?: number | null; label?: string }): void; initialBrand?: string;
}) {
  const [productId, setProductId] = useState('');
  const [skuId, setSkuId] = useState('');
  const { data: products } = useLoad(() => (brandId ? api.get<Product[]>(`/admin/products?brandId=${brandId}`) : Promise.resolve([])), [brandId]);
  const { data: detail } = useLoad(() => (productId ? api.get<{ name: string; skus: Sku[] }>(`/admin/products/${productId}`) : Promise.resolve(null)), [productId]);
  useEffect(() => { setProductId(''); setSkuId(''); }, [brandId]);
  useEffect(() => { if (initialBrand && !brandId) onBrand(initialBrand); }, [initialBrand]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const s = detail?.skus.find((x) => String(x.id) === skuId);
    onSku(s ? { skuId: s.id, listPrice: s.listPrice, label: `${detail!.name} ${skuLabel(s)}` } : {});
  }, [skuId, detail]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (detail?.skus.length === 1) setSkuId(String(detail.skus[0].id)); }, [detail]);

  return (
    <>
      <BrandSelect value={brandId} onChange={onBrand} />
      <Field label="款式" hint={brandId && products?.length === 0 ? '该品牌还没有录入款式，可直接填官网价' : undefined}>
        <Select value={productId} disabled={!brandId} onChange={(e) => { setProductId(e.target.value); setSkuId(''); }} placeholder="不选（手填官网价）"
          options={(products ?? []).map((p) => [p.id, [p.name, p.modelNo].filter(Boolean).join(' · ')])} />
      </Field>
      <Field label="规格">
        <Select value={skuId} disabled={!productId} onChange={(e) => setSkuId(e.target.value)} placeholder="选择规格"
          options={(detail?.skus ?? []).map((s) => [s.id, `${skuLabel(s)} · ${s.listPrice ? yen(s.listPrice) : '无官网价'}`])} />
      </Field>
    </>
  );
}

export function CustomerSelect({ value, onChange, label = '客户' }: { value: string; onChange(v: string, c?: Customer): void; label?: string }) {
  const { data } = useLoad(() => api.get<Customer[]>('/admin/customers'));
  return (
    <Field label={label}>
      <Select value={value} onChange={(e) => onChange(e.target.value, data?.find((c) => String(c.id) === e.target.value))} placeholder="选择客户"
        options={(data ?? []).map((c) => [c.id, `${c.name}（${CUSTOMER_TYPE[c.type]}${c.creditLimit ? ' · 授信' : ''}）`])} />
    </Field>
  );
}
