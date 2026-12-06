import { FormEvent, useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from './api';
import { useAuth } from './auth';
import { useCart } from './cart';
import { Category } from './types';
import { useLoad } from './ui';

export function Layout() {
  const { me, logout, can } = useAuth();
  const { count } = useCart();
  const nav = useNavigate();
  const loc = useLocation();
  const [params] = useSearchParams();
  const [q, setQ] = useState(params.get('q') ?? '');
  const [open, setOpen] = useState(false);
  const { data: cats } = useLoad(() => api.get<Category[]>('/shop/categories'));
  useEffect(() => { setOpen(false); window.scrollTo(0, 0); }, [loc.pathname, loc.search]);
  useEffect(() => { if (loc.pathname === '/products') setQ(params.get('q') ?? ''); }, [loc.pathname, params]);
  const search = (e: FormEvent) => { e.preventDefault(); nav(`/products${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ''}`); };
  const activeCat = loc.pathname === '/products' ? params.get('categoryId') : null;

  return (
    <div className="shop">
      <header className="top">
        <div className="top-in">
          <Link to="/" className="logo"><b>G</b><span>GlobalBuy<small>同行商城</small></span></Link>
          <form className="search" role="search" onSubmit={search}>
            <input type="search" aria-label="搜索商品" placeholder="搜品牌、款式、型号" value={q} onChange={(e) => setQ(e.target.value)} />
            <button type="submit">搜索</button>
          </form>
          <button type="button" className="menu-btn" aria-expanded={open} onClick={() => setOpen(!open)}>菜单</button>
          <nav className={`links ${open ? 'open' : ''}`} aria-label="主导航">
            <NavLink to="/products">全部商品</NavLink>
            <NavLink to="/brands">品牌</NavLink>
            {can('orderer') && <NavLink to="/inquiry">询价找货</NavLink>}
            <NavLink to="/orders">订单</NavLink>
            {can('finance') && <NavLink to="/statements">对账单</NavLink>}
            <NavLink to="/account" title={me?.name}>账户</NavLink>
            {can('orderer') && <NavLink to="/cart" className="cart-link">购物车{count > 0 && <em>{count}</em>}</NavLink>}
          </nav>
        </div>
        <nav className="cats" aria-label="分类">
          <div className="cats-in">
            {cats?.filter((c) => c.count > 0).map((c) => (
              <Link key={c.id} to={`/products?categoryId=${c.id}`} className={activeCat === String(c.id) || c.children.some((k) => String(k.id) === activeCat) ? 'on' : ''}>{c.name}</Link>
            ))}
            <Link to="/products?tag=hot">热门</Link>
            <Link to="/products?tag=new">新品</Link>
          </div>
        </nav>
      </header>
      <main className="main"><Outlet /></main>
      <footer className="foot">
        <div className="foot-in">
          <span>价格为日元供货价（官网含税价 × 供货折扣），邮费另计。商品图片来自品牌官网，仅供合作同行内部选品参考。</span>
          <span>{me?.companyName ?? me?.name} · <button type="button" onClick={logout}>退出登录</button></span>
        </div>
      </footer>
    </div>
  );
}
