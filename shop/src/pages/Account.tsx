import { useState } from 'react';
import { api, tokenStore } from '../api';
import { useAuth } from '../auth';
import { COUNTRY, yen } from '../format';
import { Btn, Field, Tag, useAction, useLoad } from '../ui';

export function Account() {
  const { me, refresh, logout, can } = useAuth();
  const { run, busy } = useAction();
  const [addr, setAddr] = useState({ country: 'CN', recipient: '', phone: '', address: '', isDefault: false });
  const [pw, setPw] = useState({ oldPassword: '', newPassword: '' });
  const [adding, setAdding] = useState(false);
  if (!me) return null;
  const c = me.credit;
  const addAddress = async () => {
    if (await run(() => api.post('/shop/addresses', addr), '地址已添加')) { setAddr({ country: 'CN', recipient: '', phone: '', address: '', isDefault: false }); setAdding(false); refresh(); }
  };
  const changePassword = async () => {
    const r = await run(() => api.post<{ token: string }>('/shop/password', pw), '密码已修改，其他设备需要重新登录');
    if (r) { tokenStore.set(r.token); setPw({ oldPassword: '', newPassword: '' }); }
  };
  return (
    <div className="page">
      <div className="page-head"><div><h1>账户</h1><p className="muted">{me.companyName ?? me.name} · {me.user?.name}（{PORTAL_ROLE[me.user?.role ?? ''] ?? ''}）· {me.email}</p></div><Btn onClick={logout}>退出登录</Btn></div>
      {c.creditLimit > 0 && (
        <div className="stats">
          <div className="stat"><span>授信额度</span><b>{yen(c.creditLimit)}</b></div>
          <div className="stat"><span>已占用</span><b>{yen(c.used)}</b><small>授信订单未付清的商品款</small></div>
          <div className="stat"><span>可用额度</span><b className={c.available > 0 ? 'gold' : 'warn-text'}>{yen(c.available)}</b></div>
          {me.deposit > 0 && <div className="stat"><span>保证金</span><b>{yen(me.deposit)}</b></div>}
        </div>
      )}
      <div className="cart-layout">
        <div className="panel">
          <div className="sec-head"><h2>收货地址</h2>{!adding && can('orderer') && <Btn onClick={() => setAdding(true)}>+ 新增地址</Btn>}</div>
          {me.addresses.length === 0 && !adding && <p className="muted">还没有收货地址。</p>}
          {me.addresses.map((a) => (
            <div key={a.id} className="line addr"><span><b>{a.recipient}</b> {a.phone} {a.isDefault && <Tag tone="gold">默认</Tag>}<br /><span className="muted">{COUNTRY[a.country] ?? a.country} · {a.address}</span></span></div>
          ))}
          {adding && (
            <div className="form" style={{ marginTop: 12 }}>
              <div className="row2">
                <Field label="国家 / 地区"><select className="input" value={addr.country} onChange={(e) => setAddr({ ...addr, country: e.target.value })}>{Object.entries(COUNTRY).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
                <Field label="收件人"><input className="input" value={addr.recipient} onChange={(e) => setAddr({ ...addr, recipient: e.target.value })} /></Field>
              </div>
              <Field label="电话"><input className="input" value={addr.phone} onChange={(e) => setAddr({ ...addr, phone: e.target.value })} /></Field>
              <Field label="详细地址"><input className="input" value={addr.address} onChange={(e) => setAddr({ ...addr, address: e.target.value })} /></Field>
              <label className="check"><input type="checkbox" checked={addr.isDefault} onChange={(e) => setAddr({ ...addr, isDefault: e.target.checked })} />设为默认地址</label>
              <div className="row"><Btn kind="primary" disabled={busy || !addr.recipient.trim() || !addr.phone.trim() || !addr.address.trim()} onClick={addAddress}>保存</Btn><Btn onClick={() => setAdding(false)}>取消</Btn></div>
            </div>
          )}
        </div>
        <aside className="panel form">
          <h2>修改密码</h2>
          <Field label="原密码"><input className="input" type="password" autoComplete="current-password" value={pw.oldPassword} onChange={(e) => setPw({ ...pw, oldPassword: e.target.value })} /></Field>
          <Field label="新密码" hint="至少 10 位，含字母和数字"><input className="input" type="password" autoComplete="new-password" value={pw.newPassword} onChange={(e) => setPw({ ...pw, newPassword: e.target.value })} /></Field>
          <Btn disabled={busy || !pw.oldPassword || pw.newPassword.length < 10} onClick={changePassword}>修改密码</Btn>
        </aside>
      </div>
      {me.user?.role === 'owner' && <SubAccounts selfId={me.user.id} />}
    </div>
  );
}

export const PORTAL_ROLE: Record<string, string> = { owner: '主账号', orderer: '下单员', finance: '财务' };
interface PortalUser { id: number; name: string; email: string; role: string; active: boolean; lastLoginAt: string | null }

/** 主账号管理子账号：下单员（看货、下单、询价）、财务（看订单和对账单） */
function SubAccounts({ selfId }: { selfId: number }) {
  const { data, reload } = useLoad(() => api.get<PortalUser[]>('/shop/users'));
  const { run, busy } = useAction();
  const blank = { name: '', email: '', role: 'orderer', password: '' };
  const [f, setF] = useState(blank);
  const [open, setOpen] = useState(false);
  const create = async () => {
    if (await run(() => api.post('/shop/users', f), '子账号已开通，请把邮箱和密码告诉使用人')) { setF(blank); setOpen(false); reload(); }
  };
  const patch = (u: PortalUser, body: object, msg: string) => run(() => api.patch(`/shop/users/${u.id}`, body), msg).then((x) => x && reload());
  return (
    <div className="panel" style={{ marginTop: 16 }}>
      <div className="sec-head"><h2>子账号</h2>{!open && <Btn onClick={() => setOpen(true)}>+ 开通子账号</Btn>}</div>
      <p className="muted">下单员：看货、下单、询价，看不到对账单；财务：看订单和对账单，不能下单。改角色或停用后对方需重新登录。</p>
      {data?.map((u) => (
        <div key={u.id} className="line addr">
          <span><b>{u.name}</b> <Tag tone={u.role === 'owner' ? 'gold' : 'gray'}>{PORTAL_ROLE[u.role]}</Tag>{!u.active && <Tag tone="red">已停用</Tag>}<br />
            <span className="muted">{u.email}{u.lastLoginAt ? ` · 最近登录 ${new Date(u.lastLoginAt).toLocaleDateString()}` : ' · 未登录过'}</span></span>
          {u.id !== selfId && (
            <span className="row">
              <select className="input" aria-label={`${u.name} 的角色`} value={u.role} disabled={busy} onChange={(e) => patch(u, { role: e.target.value }, '角色已修改')}>
                {Object.entries(PORTAL_ROLE).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
              <Btn disabled={busy} onClick={() => patch(u, { active: !u.active }, u.active ? '已停用' : '已启用')}>{u.active ? '停用' : '启用'}</Btn>
            </span>
          )}
        </div>
      ))}
      {open && (
        <div className="form" style={{ marginTop: 12 }}>
          <div className="row2">
            <Field label="使用人姓名"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
            <Field label="角色"><select className="input" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>{Object.entries(PORTAL_ROLE).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
          </div>
          <div className="row2">
            <Field label="登录邮箱"><input className="input" type="email" autoComplete="off" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
            <Field label="初始密码" hint="至少 10 位，含字母和数字"><input className="input" autoComplete="off" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></Field>
          </div>
          <div className="row"><Btn kind="primary" disabled={busy || !f.name.trim() || !f.email.trim() || f.password.length < 10} onClick={create}>开通</Btn><Btn onClick={() => setOpen(false)}>取消</Btn></div>
        </div>
      )}
    </div>
  );
}
