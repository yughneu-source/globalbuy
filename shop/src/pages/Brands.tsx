import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { factor } from '../format';
import { BrandItem } from '../types';
import { Empty, ErrorBox, useLoad } from '../ui';

export function Brands() {
  const { data, error } = useLoad(() => api.get<BrandItem[]>('/shop/brands'));
  const [q, setQ] = useState('');
  const groups = useMemo(() => {
    const ql = q.trim().toLowerCase();
    const rows = (data ?? []).filter((b) => !ql || b.nameEn.toLowerCase().includes(ql) || b.nameZh.includes(ql));
    const m = new Map<string, BrandItem[]>();
    for (const b of rows) { const k = /^[a-z]/i.test(b.nameEn) ? b.nameEn[0].toUpperCase() : '#'; m.set(k, [...(m.get(k) ?? []), b]); }
    return [...m.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [data, q]);
  return (
    <div className="page">
      <div className="page-head">
        <div><h1>品牌</h1><p className="muted">{data ? `${data.length} 个品牌有在售商品` : '加载中…'}；折扣为官网含税价的供货折扣</p></div>
        <input className="input" style={{ maxWidth: 240 }} type="search" aria-label="搜索品牌" placeholder="搜索品牌" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <ErrorBox error={error} />
      {data && groups.length === 0 && <Empty>没有找到品牌。想要的品牌没上架？<Link to="/inquiry">提交询价</Link></Empty>}
      {groups.map(([letter, list]) => (
        <section key={letter} className="brand-group">
          <h2>{letter}</h2>
          <div className="brand-wall">
            {list.map((b) => (
              <Link key={b.id} to={`/products?brandId=${b.id}`} className="brand-tile">
                <b>{b.nameEn}</b>
                <span>{b.nameZh} · {b.count} 款</span>
                <em className={b.factor !== null && b.factor < 1 ? 'off' : ''}>{factor(b.factor)}</em>
              </Link>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
