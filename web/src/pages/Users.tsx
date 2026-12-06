import { useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { dt, ROLE } from '../format';
import { Btn, Card, ErrorBox, Field, FormGrid, Input, Modal, Page, Select, str, Table, Tag, useAction, useForm, useLoad } from '../ui';

interface Warehouse { id: number; code: string; name: string }
interface User { id: number; name: string; email: string; roles: string[]; warehouseId: number | null; active: boolean; lastLoginAt: string | null; createdAt: string }

/** 员工账号（仅超级管理员）：改角色、停用、重置密码后，该员工的旧登录立即失效 */
export function Users() {
  const { me } = useAuth();
  const { data, error, reload } = useLoad(() => api.get<User[]>('/admin/users'));
  const { data: warehouses } = useLoad(() => api.get<Warehouse[]>('/admin/warehouses'));
  const [edit, setEdit] = useState<User | 'new' | null>(null);
  return (
    <Page title="员工账号" sub="改角色、停用、重置密码后，该员工已登录的设备立即失效。"
      actions={<Btn kind="primary" onClick={() => setEdit('new')}>+ 新增员工</Btn>}>
      <Card>
        <ErrorBox error={error} />
        <Table<User> rows={data} rowKey={(u) => u.id} onRow={(u) => setEdit(u)} rowClass={(u) => (u.active ? undefined : 'muted')} cols={[
          { title: '姓名', render: (u) => <><b>{u.name}</b>{u.id === me?.id && <span className="muted">（我）</span>}</> },
          { title: '邮箱', render: (u) => u.email },
          { title: '角色', render: (u) => u.roles.map((r) => ROLE[r] ?? r).join('、') },
          { title: '所属仓库', render: (u) => warehouses?.find((w) => w.id === u.warehouseId)?.name ?? '—' },
          { title: '状态', render: (u) => (u.active ? <Tag tone="green">启用</Tag> : <Tag>停用</Tag>) },
          { title: '最近登录', render: (u) => dt(u.lastLoginAt) },
          { title: '创建时间', render: (u) => dt(u.createdAt) },
        ]} />
      </Card>
      <UserModal key={edit === 'new' ? 'new' : edit?.id ?? 'none'} user={edit} warehouses={warehouses ?? []} self={edit !== 'new' && edit?.id === me?.id} onClose={() => setEdit(null)} onDone={() => { setEdit(null); reload(); }} />
    </Page>
  );
}

function UserModal({ user, warehouses, self, onClose, onDone }: { user: User | 'new' | null; warehouses: Warehouse[]; self: boolean; onClose(): void; onDone(): void }) {
  const u = user && user !== 'new' ? user : undefined;
  const f = useForm({ name: u?.name ?? '', email: u?.email ?? '', active: u?.active === false ? '0' : '1', password: '', warehouseId: u?.warehouseId ? String(u.warehouseId) : '' });
  const [roles, setRoles] = useState<string[]>(u?.roles ?? ['cs']);
  const toggle = (r: string) => setRoles((cur) => (r === 'super_admin' ? (cur.includes(r) ? [] : [r])
    : cur.includes(r) ? cur.filter((x) => x !== r) : [...cur.filter((x) => x !== 'super_admin'), r]));
  const { run, busy } = useAction();
  const warehouseId = roles.includes('warehouse') && f.v.warehouseId ? Number(f.v.warehouseId) : null;
  const submit = async () => {
    const r = await run(() => (u
      ? api.patch(`/admin/users/${u.id}`, {
        name: f.v.name.trim(), warehouseId, ...(self ? {} : { roles, active: f.v.active === '1' }), ...(f.v.password ? { password: f.v.password } : {}),
      })
      : api.post('/admin/users', { name: f.v.name.trim(), email: f.v.email.trim(), roles, password: f.v.password, warehouseId })), '已保存');
    if (r) onDone();
  };
  return (
    <Modal title={u ? `编辑：${u.name}` : '新增员工'} open={!!user} onClose={onClose} footer={<><Btn onClick={onClose}>取消</Btn>
      <Btn kind="primary" disabled={busy || !f.v.name.trim() || !roles.length || (!u && (!f.v.email.trim() || !f.v.password))} onClick={submit}>保存</Btn></>}>
      <FormGrid>
        <Field label="姓名"><Input {...f.bind('name')} /></Field>
        <Field label="邮箱"><Input type="email" disabled={!!u} {...f.bind('email')} /></Field>
        <fieldset className="field field-wide" style={{ border: 0, padding: 0, margin: 0 }}>
          <legend className="field-label">角色</legend>
          <div className="row-gap" style={{ flexWrap: 'wrap' }}>
            {Object.entries(ROLE).map(([k, label]) => (
              <label key={k} style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
                <input type="checkbox" disabled={self} checked={roles.includes(k)} onChange={() => toggle(k)} />{label}
              </label>
            ))}
          </div>
          <span className="muted small">可兼多个岗位，权限取并集；只兼客服 / 客户经理的，只能看到自己负责的客户和公共池</span>
        </fieldset>
        {roles.includes('warehouse') && <Field label="所属仓库" hint="只做仓库岗位的员工只能操作所属仓库；不选 = 所有仓">
          <Select {...f.bind('warehouseId')} options={[['', '不限'], ...warehouses.map((w): [string, string] => [String(w.id), `${w.name}（${w.code}）`])]} />
        </Field>}
        {u && <Field label="状态"><Select disabled={self} {...f.bind('active')} options={[['1', '启用'], ['0', '停用']]} /></Field>}
        <Field label={u ? '重置密码（留空不改）' : '初始密码'} hint="至少 10 位，含字母和数字"><Input type="password" autoComplete="new-password" {...f.bind('password')} /></Field>
      </FormGrid>
      {self && <p className="muted" style={{ margin: 0 }}>不能修改自己的角色或停用自己。</p>}
      {str(f.v.password) && u && <p className="muted" style={{ margin: 0 }}>重置密码后请把新密码当面或通过安全渠道告诉该员工。</p>}
    </Modal>
  );
}
