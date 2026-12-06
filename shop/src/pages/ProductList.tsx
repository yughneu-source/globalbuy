import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, qs } from '../api';
import { factor, TAG } from '../format';
import { BrandItem, Category, Paged, ProductCard } from '../types';
import { Btn, Empty, ErrorBox, Pager, ProductGrid, useLoad } from '../ui';

const SORTS: [string, string][] = [['new', '最新上架'], ['price_asc', '价格从低到高'], ['price_desc', '价格从高到低']];
const PRICE_BANDS: [string, string, string][] = [['', '100000', '10 万以下'], ['100000', '300000', '10 – 30 万'], ['300000', '600000', '30 – 60 万'], ['600000', '1000000', '60 – 100 万'], ['1000000', '', '100 万以上']];

export function ProductList() {
  const [params, setParams] = useSearchParams();
  const f = {
    brandId: params.get('brandId') ?? '', categoryId: params.get('categoryId') ?? '', tag: params.get('tag') ?? '', q: params.get('q') ?? '',
    minPrice: params.get('minPrice') ?? '', maxPrice: params.get('maxPrice') ?? '', sort: params.get('sort') ?? 'new', page: Number(params.get('page')) || 1,
  };
  // 基于最新的地址栏参数合并，避免连续操作时用到旧筛选条件
  const set = (patch: Partial<Record<keyof typeof f, string>>) => {
    const now = Object.fromEntries(new URLSearchParams(window.location.search).entries());
    const next: Record<string, string> = { ...now, page: '1', ...patch };
    setParams(Object.fromEntries(Object.entries(next).filter(([k, v]) => v !== '' && !(k === 'page' && v === '1') && !(k === 'sort' && v === 'new'))));
  };
  const { data: cats } = useLoad(() => api.get<Category[]>('/shop/categories'));
  const { data: brands } = useLoad(() => api.get<BrandItem[]>('/shop/brands'));
  const { data, error, loading } = useLoad(() => api.get<Paged<ProductCard>>(`/shop/products${qs(f)}`), [params.toString()]);
  const [filtersOpen, setFiltersOpen] = useState(false);
  useEffect(() => setFiltersOpen(false), [params]);

  const brand = brands?.find((b) => String(b.id) === f.brandId);
  const top = cats?.find((c) => String(c.id) === f.categoryId || c.children.some((k) => String(k.id) === f.categoryId));
  const leaf = top?.children.find((k) => String(k.id) === f.categoryId);
  const title = brand ? brand.nameEn : leaf?.name ?? top?.name ?? (f.q ? `"${f.q}" 的搜索结果` : f.tag ? `${TAG[f.tag] ?? f.tag}商品` : '全部商品');
  const hasFilter = !!(f.brandId || f.categoryId || f.tag || f.q || f.minPrice || f.maxPrice);

  return (
    <div className="page">
      <div className="crumbs"><Link to="/">首页</Link> / {top && leaf ? <><Link to={`/products?categoryId=${top.id}`}>{top.name}</Link> / </> : null}<span>{title}</span></div>
      <div className="page-head">
        <div>
          <h1>{title}{brand && <small> {brand.nameZh}</small>}</h1>
          <p className="muted">
            {data ? `${data.total} 款` : '加载中…'}
            {brand && <> · 供货折扣 <b className={brand.factor !== null && brand.factor < 1 ? 'gold' : ''}>{factor(brand.factor)}</b></>}
            {brand && f.categoryId && (leaf ?? top) && <> · {(leaf ?? top)!.name}</>}
          </p>
        </div>
        <div className="row">
          <button type="button" className="btn filter-btn" aria-expanded={filtersOpen} onClick={() => setFiltersOpen(!filtersOpen)}>筛选</button>
          <select className="input" aria-label="排序" value={f.sort} onChange={(e) => set({ sort: e.target.value })}>
            {SORTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </div>
      </div>

      <div className="list-layout">
        <aside className={`filters ${filtersOpen ? 'open' : ''}`} aria-label="筛选">
          {hasFilter && <Btn kind="link" onClick={() => setParams({})}>清除全部筛选</Btn>}
          <div className="fgroup">
            <h3>分类</h3>
            <button type="button" className={!f.categoryId ? 'on' : ''} onClick={() => set({ categoryId: '' })}>全部分类</button>
            {cats?.filter((c) => c.count > 0).map((c) => (
              <div key={c.id}>
                <button type="button" className={String(c.id) === f.categoryId ? 'on' : ''} onClick={() => set({ categoryId: String(c.id) })}>{c.name}<span>{c.count}</span></button>
                {top?.id === c.id && c.children.filter((k) => k.count > 0).map((k) => (
                  <button key={k.id} type="button" className={`sub ${String(k.id) === f.categoryId ? 'on' : ''}`} onClick={() => set({ categoryId: String(k.id) })}>{k.name}<span>{k.count}</span></button>
                ))}
              </div>
            ))}
          </div>
          <div className="fgroup">
            <h3>官网价（日元）</h3>
            <button type="button" className={!f.minPrice && !f.maxPrice ? 'on' : ''} onClick={() => set({ minPrice: '', maxPrice: '' })}>不限</button>
            {PRICE_BANDS.map(([min, max, label]) => (
              <button key={label} type="button" className={f.minPrice === min && f.maxPrice === max ? 'on' : ''} onClick={() => set({ minPrice: min, maxPrice: max })}>{label}</button>
            ))}
          </div>
          <div className="fgroup">
            <h3>标签</h3>
            <button type="button" className={!f.tag ? 'on' : ''} onClick={() => set({ tag: '' })}>不限</button>
            {Object.entries(TAG).map(([k, l]) => <button key={k} type="button" className={f.tag === k ? 'on' : ''} onClick={() => set({ tag: k })}>{l}</button>)}
          </div>
          <div className="fgroup">
            <h3>品牌</h3>
            <button type="button" className={!f.brandId ? 'on' : ''} onClick={() => set({ brandId: '' })}>全部品牌</button>
            <div className="fscroll">
              {brands?.map((b) => <button key={b.id} type="button" className={String(b.id) === f.brandId ? 'on' : ''} onClick={() => set({ brandId: String(b.id) })}>{b.nameEn}<span>{b.count}</span></button>)}
            </div>
          </div>
        </aside>

        <div className="list-main" aria-busy={loading}>
          <ErrorBox error={error} />
          {data && data.rows.length === 0 && (
            <Empty>没有符合条件的商品。{hasFilter && <><Btn kind="link" onClick={() => setParams({})}>清除筛选</Btn>，或 </>}<Link to={`/inquiry${f.q ? `?q=${encodeURIComponent(f.q)}` : ''}`}>提交询价</Link>，我们帮你找。</Empty>
          )}
          {data && <ProductGrid rows={data.rows} />}
          {data && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => set({ page: String(p) })} />}
        </div>
      </div>
    </div>
  );
}
