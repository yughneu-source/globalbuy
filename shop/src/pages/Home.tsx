import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { factor, yen } from '../format';
import { Home as HomeData } from '../types';
import { ErrorBox, ProductGrid, useLoad } from '../ui';

export function Home() {
  const { me } = useAuth();
  const { data, error } = useLoad(() => api.get<HomeData>('/shop/home'));
  const credit = me?.credit;
  return (
    <div className="page">
      <section className="hero">
        <div>
          <h1>{me?.companyName ?? me?.name}，欢迎回来</h1>
          <p>官网含税价 × 供货折扣，日本当地采购，直邮或经香港发货。邮费另计。</p>
          <div className="hero-actions">
            <Link to="/products" className="btn btn-primary">浏览全部商品</Link>
            <Link to="/inquiry" className="btn btn-ghost">发图找货 / 询价</Link>
          </div>
        </div>
        {credit && credit.creditLimit > 0 && (
          <Link to="/account" className="hero-credit">
            <span>可用授信额度</span>
            <b>{yen(credit.available)}</b>
            <span>总额度 {yen(credit.creditLimit)} · 已用 {yen(credit.used)}</span>
          </Link>
        )}
      </section>
      <ErrorBox error={error} />

      {data && data.categories.some((c) => c.count > 0) && (
        <section>
          <div className="sec-head"><h2>按分类选</h2></div>
          <div className="cat-tiles">
            {data.categories.filter((c) => c.count > 0).map((c) => (
              <div key={c.id} className="cat-tile">
                <Link to={`/products?categoryId=${c.id}`} className="cat-tile-top"><b>{c.name}</b><span>{c.count} 款</span></Link>
                <div className="cat-tile-kids">
                  {c.children.filter((k) => k.count > 0).slice(0, 6).map((k) => <Link key={k.id} to={`/products?categoryId=${k.id}`}>{k.name}</Link>)}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {data && data.brands.length > 0 && (
        <section>
          <div className="sec-head"><h2>品牌</h2><Link to="/brands">全部品牌 →</Link></div>
          <div className="brand-wall">
            {data.brands.slice(0, 18).map((b) => (
              <Link key={b.id} to={`/products?brandId=${b.id}`} className="brand-tile">
                <b>{b.nameEn}</b>
                <span>{b.nameZh}</span>
                <em className={b.factor !== null && b.factor < 1 ? 'off' : ''}>{factor(b.factor)}</em>
              </Link>
            ))}
          </div>
        </section>
      )}

      {data && data.hot.length > 0 && (
        <section>
          <div className="sec-head"><h2>热门</h2><Link to="/products?tag=hot">更多 →</Link></div>
          <ProductGrid rows={data.hot} />
        </section>
      )}
      {data && data.fresh.length > 0 && (
        <section>
          <div className="sec-head"><h2>新上架</h2><Link to="/products">更多 →</Link></div>
          <ProductGrid rows={data.fresh} />
        </section>
      )}
      {data && data.fresh.length === 0 && <div className="empty">商品正在上架中。需要的款式可以先 <Link to="/inquiry">提交询价</Link>。</div>}

      <section className="banner">
        <div><b>没找到想要的款？</b><span>发图片或官网链接给我们，客服找到后报价，接受报价即可下单。</span></div>
        <Link to="/inquiry" className="btn btn-primary">去询价</Link>
      </section>
    </div>
  );
}
