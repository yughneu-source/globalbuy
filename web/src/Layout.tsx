import { useEffect, useState } from 'react';
import { api } from './api';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from './auth';
import { ROLE } from './format';
import { NAV } from './nav';

export function Layout() {
  const { me, can, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  // 待办数量：切换页面时和每分钟刷新一次
  const [todo, setTodo] = useState(0);
  useEffect(() => {
    let alive = true;
    const load = () => api.get<{ count: number }>('/admin/dashboard/todo').then((r) => alive && setTodo(r.count), () => {});
    load();
    const timer = setInterval(load, 60_000);
    return () => { alive = false; clearInterval(timer); };
  }, [loc.pathname]);
  return (
    <div className="shell">
      <aside className={`side ${open ? 'open' : ''}`}>
        <div className="side-top">
          <div className="logo"><b>G</b>GlobalBuy 后台</div>
          <button type="button" className="menu-btn" aria-expanded={open} onClick={() => setOpen(!open)}>菜单</button>
        </div>
        <nav className="nav" onClick={() => setOpen(false)}>
          {NAV.filter((n) => can(...(n.roles ?? []))).map((n) => (
            <NavLink key={n.to} to={n.to} end={n.to === '/'} className={({ isActive }) => (isActive || (n.to !== '/' && loc.pathname.startsWith(n.to)) ? 'active' : '')}>
              {n.label}
              {n.to === '/' && todo > 0 && <span className="badge" title="需要处理的事项">{todo}</span>}
            </NavLink>
          ))}
        </nav>
        <div className="side-foot">
          <b>{me?.name}</b>
          <span>{me?.roles.map((r) => ROLE[r]).join('、')} · {me?.email}</span>
          <NavLink to="/account" style={{ color: '#C9D1E0' }}>修改密码</NavLink>
          <button type="button" onClick={logout}>退出登录</button>
        </div>
      </aside>
      <main className="main"><Outlet /></main>
    </div>
  );
}
