import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, qs } from '../api';
import { useAuth } from '../auth';
import { CUSTOMER_TYPE, dt, ORDER_STATUS, SETTLEMENT_STATUS, yen } from '../format';
import { Btn, Card, ErrorBox, Field, FormGrid, Input, KV, Modal, num, Page, Select, Stat, StatusTag, str, Table, Tag, useAction, useForm, useLoad } from '../ui';
import { CreditRequest, CreditTable } from './CreditRequests';
import { OrderRow } from './Orders';
import { CustomerTimeline } from './CustomerTimeline';

interface Customer {
  id: number; type: string; level: string; name: string; companyName: string | null; phone: string | null; email: string | null; currency: string;
  kycStatus: string; creditLimit: number; deposit: number; source: string | null; createdAt: string; ownerId: number | null; ownerName: string | null;
}
interface PortalUser { id: number; name: string; email: string; role: 'owner' | 'orderer' | 'finance'; active: boolean; lastLoginAt: string | null }
const PORTAL_ROLE: Record<string, string> = { owner: '主账号', orderer: '下单员', finance: '财务' };
interface Address { id: number; country: string; recipient: string; phone: string; address: string; isDefault: boolean }
const KYC: Record<string, [string, 'gray' | 'amber' | 'green']> = { none: ['未认证', 'gray'], pending: ['审核中', 'amber'], verified: ['已认证', 'green'] };

export function Customers() {
  const nav = useNavigate();
  const { can } = useAuth();
  const [type, setType] = useState('');
  const [q, setQ] = useState('');
  const [owner, setOwner] = useState('');
  const { data, error, reload } = useLoad(() => api.get<Customer[]>(`/admin/customers${qs({ type, owner })}`), [type, owner]);
  const [creating, setCreating] = useState(false);
  const rows = data?.filter((c) => !q || [c.name, c.companyName, c.phone, c.email].some((s) => s?.toLowerCase().includes(q.toLowerCase())));
  return (
    <Page title="客户" sub="同行（批发，可授信）· 零售 · 海外 三类客户共用一个客户库。客服 / 客户经理只看到自己负责的和公共池（未分配）的客户。"
      actions={can('cs', 'wholesale_manager') && <Btn kind="primary" onClick={() => setCreating(true)}>+ 新增客户</Btn>}>
      <Card>
        <div className="filters" style={{ marginBottom: 12 }}>
          <Select aria-label="类型" value={type} onChange={(e) => setType(e.target.value)} placeholder="全部类型" options={Object.entries(CUSTOMER_TYPE)} />
          <Select aria-label="负责人" value={owner} onChange={(e) => setOwner(e.target.value)} placeholder="全部负责人" options={[['mine', '我负责的'], ['pool', '公共池（未分配）']]} />
          <Input type="search" placeholder="名称 / 公司 / 电话 / 邮箱" aria-label="搜索" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 240 }} />
        </div>
        <ErrorBox error={error} />
        <Table<Customer>
          rows={rows}
          rowKey={(c) => c.id}
          onRow={(c) => nav(`/customers/${c.id}`)}
          cols={[
            { title: '名称', render: (c) => <><b>{c.name}</b>{c.companyName && <span className="muted"> · {c.companyName}</span>}</> },
            { title: '类型', render: (c) => CUSTOMER_TYPE[c.type] },
            { title: '等级', render: (c) => c.level },
            { title: '币种', render: (c) => c.currency },
            { title: '授信额度', align: 'right', render: (c) => (c.creditLimit ? yen(c.creditLimit) : '—') },
            { title: '实名', render: (c) => <Tag tone={KYC[c.kycStatus]?.[1]}>{KYC[c.kycStatus]?.[0] ?? c.kycStatus}</Tag> },
            { title: '联系方式', render: (c) => c.phone ?? c.email ?? '—' },
            { title: '来源', render: (c) => c.source ?? '—' },
            { title: '负责人', render: (c) => c.ownerName ?? <Tag>公共池</Tag> },
          ]}
        />
      </Card>
      <CustomerForm open={creating} onClose={() => setCreating(false)} onDone={(id) => { setCreating(false); reload(); if (id) nav(`/customers/${id}`); }} />
    </Page>
  );
}

function CustomerForm({ open, customer, onClose, onDone }: { open: boolean; customer?: Customer; onClose(): void; onDone(id?: number): void }) {
  const { can } = useAuth();
  const c = customer;
  const f = useForm({
    type: c?.type ?? 'wholesale', name: c?.name ?? '', companyName: c?.companyName ?? '', level: c?.level ?? '', phone: c?.phone ?? '',
    email: c?.email ?? '', currency: c?.currency ?? 'JPY', creditLimit: c ? String(c.creditLimit) : '', deposit: c ? String(c.deposit) : '',
    source: c?.source ?? '', kycStatus: c?.kycStatus ?? 'none',
  });
  const { run, busy } = useAction();
  const creditEditor = can('wholesale_manager', 'finance');
  const submit = async () => {
    const body: Record<string, unknown> = {
      name: f.v.name.trim(), companyName: str(f.v.companyName), level: str(f.v.level), phone: str(f.v.phone), email: str(f.v.email),
      currency: f.v.currency, source: str(f.v.source),
    };
    if (creditEditor) body.deposit = num(f.v.deposit);
    // 授信额度只在新建同行客户时填，会生成一张授信申请；之后调整走"申请调整授信"
    if (creditEditor && !c && f.v.type === 'wholesale' && num(f.v.creditLimit)) body.creditLimit = num(f.v.creditLimit);
    if (c) body.kycStatus = f.v.kycStatus; else body.type = f.v.type;
    // 只提交改过的保证金，避免客服保存资料时被拒
    if (c && body.deposit === c.deposit) delete body.deposit;
    const r = await run(() => (c ? api.patch<Customer>(`/admin/customers/${c.id}`, body) : api.post<Customer>('/admin/customers', body)), '已保存');
    if (r) onDone(r.id);
  };
  return (
    <Modal title={c ? '编辑客户' : '新增客户'} open={open} onClose={onClose} width={680} footer={<><Btn onClick={onClose}>取消</Btn><Btn kind="primary" disabled={busy || !f.v.name.trim()} onClick={submit}>保存</Btn></>}>
      <FormGrid>
        {!c && <Field label="类型"><Select {...f.bind('type')} options={Object.entries(CUSTOMER_TYPE)} /></Field>}
        <Field label="名称"><Input {...f.bind('name')} /></Field>
        <Field label="公司名"><Input {...f.bind('companyName')} /></Field>
        <Field label="等级" hint="对应报价规则里的客户等级"><Input {...f.bind('level')} placeholder="normal" /></Field>
        <Field label="电话"><Input {...f.bind('phone')} /></Field>
        <Field label="邮箱"><Input type="email" {...f.bind('email')} /></Field>
        <Field label="报价币种"><Select {...f.bind('currency')} options={['JPY', 'CNY', 'USD', 'HKD'].map((x) => [x, x])} /></Field>
        <Field label="来源"><Input {...f.bind('source')} placeholder="如 微信转介绍" /></Field>
        {c && <Field label="实名认证"><Select {...f.bind('kycStatus')} options={Object.entries(KYC).map(([k, [l]]) => [k, l])} /></Field>}
        {creditEditor && !c && f.v.type === 'wholesale' && <Field label="申请授信额度（日元）" hint="保存后生成授信申请，审批通过才生效"><Input type="number" min={0} {...f.bind('creditLimit')} /></Field>}
        {creditEditor && <Field label="保证金（日元）"><Input type="number" min={0} {...f.bind('deposit')} /></Field>}
      </FormGrid>
      {!creditEditor && <p className="muted" style={{ margin: 0 }}>授信额度和保证金由批发客户经理或财务设置。</p>}
      {creditEditor && c && <p className="muted" style={{ margin: 0 }}>授信额度在客户页点"申请调整授信"，审批后生效。</p>}
    </Modal>
  );
}

export function CustomerDetail() {
  const id = Number(useParams().id);
  const nav = useNavigate();
  const { can, me } = useAuth();
  const { run, busy } = useAction();
  const { data: c, error, reload } = useLoad(() => api.get<Customer & { addresses: Address[]; portalUsers: PortalUser[] }>(`/admin/customers/${id}`), [id]);
  const { data: credit, reload: reloadCredit } = useLoad(() => api.get<{ creditLimit: number; used: number; available: number }>(`/admin/customers/${id}/credit`), [id]);
  const { data: orders } = useLoad(() => api.get<OrderRow[]>(`/admin/orders?customerId=${id}`), [id]);
  const { data: statements } = useLoad(() => (can('finance', 'wholesale_manager') ? api.get<{ id: number; settlementNo: string; periodFrom: string; periodTo: string; amount: number; outstanding: number; status: string }[]>(`/admin/settlements?kind=wholesale_statement&customerId=${id}`) : Promise.resolve([])), [id]);
  const { data: creditReqs, reload: reloadReqs } = useLoad(() => (can('finance', 'wholesale_manager') ? api.get<CreditRequest[]>(`/admin/credit-requests?customerId=${id}`) : Promise.resolve([])), [id]);
  const [modal, setModal] = useState<null | 'edit' | 'address' | 'owner' | 'credit'>(null);
  const [account, setAccount] = useState<PortalUser | 'new' | null>(null);
  if (error) return <Page title="客户"><ErrorBox error={error} /></Page>;
  if (!c) return <Page title="客户">加载中…</Page>;
  return (
    <Page crumbs={[{ to: '/customers', label: '客户' }]} title={<>{c.name} <Tag tone="blue">{CUSTOMER_TYPE[c.type]}</Tag></>}
      sub={[c.companyName, c.phone, c.email, `创建于 ${dt(c.createdAt)}`].filter(Boolean).join(' · ')}
      actions={<>
        {!c.ownerId && can('cs', 'wholesale_manager') && !me?.roles.includes('super_admin') &&
          <Btn disabled={busy} onClick={() => run(() => api.post(`/admin/customers/${id}/claim`), '已认领，之后由你负责').then((x) => x && reload())}>认领</Btn>}
        {me?.roles.includes('super_admin') && <Btn onClick={() => setModal('owner')}>指定负责人</Btn>}
        {c.type === 'wholesale' && can('wholesale_manager', 'finance') && <Btn onClick={() => setModal('credit')}>申请调整授信</Btn>}
        {can('cs', 'wholesale_manager', 'finance') && <Btn onClick={() => setModal('edit')}>编辑</Btn>}
        {can('cs', 'wholesale_manager') && <Btn onClick={() => setModal('address')}>+ 收货地址</Btn>}
        {can('cs', 'wholesale_manager') && <Btn kind="primary" onClick={() => nav('/orders/new')}>新建订单</Btn>}
      </>}>
      {c.creditLimit > 0 && credit && (
        <section className="stats">
          <Stat label="保证金" value={yen(c.deposit)} />
          <Stat label="授信额度" value={yen(credit.creditLimit)} />
          <Stat label="已占用" value={yen(credit.used)} tone="amber" sub="授信订单未付清的商品款（邮费不占用）" />
          <Stat label="可用额度" value={yen(credit.available)} tone={credit.available > 0 ? 'green' : 'red'} />
        </section>
      )}
      <div className="cols">
        <Card className="grow2" title="资料">
          <KV cols={3} items={[['等级', c.level], ['报价币种', c.currency], ['实名', KYC[c.kycStatus]?.[0] ?? c.kycStatus], ['来源', c.source ?? '—'], ['负责人', c.ownerName ?? '公共池（未分配）']]} />
        </Card>
        <Card className="grow1" title="商城账号" extra={can('cs', 'wholesale_manager') && <Btn className="btn-sm" onClick={() => setAccount('new')}>+ 开通账号</Btn>}>
          {c.portalUsers.length ? (
            <Table<PortalUser> rows={c.portalUsers} rowKey={(u) => u.id} onRow={can('cs', 'wholesale_manager') ? (u) => setAccount(u) : undefined}
              rowClass={(u) => (u.active ? undefined : 'muted')} cols={[
                { title: '使用人', render: (u) => <>{u.name}<div className="small muted">{u.email}</div></> },
                { title: '角色', render: (u) => <Tag tone={u.role === 'owner' ? 'blue' : 'gray'}>{PORTAL_ROLE[u.role]}</Tag> },
                { title: '状态', render: (u) => (u.active ? <>启用<div className="small muted">{u.lastLoginAt ? `最近 ${dt(u.lastLoginAt)}` : '未登录过'}</div></> : <Tag tone="red">停用</Tag>) },
              ]} />
          ) : <p className="muted" style={{ margin: 0 }}>未开通。开通后客户可以登录同行商城看货、下单、查对账单；主账号可以自己再开下单员、财务子账号。</p>}
        </Card>
        <Card className="grow2" title="收货地址">
          <Table rows={c.addresses} rowKey={(a) => a.id} empty="暂无" cols={[
            { title: '国家', render: (a) => a.country },
            { title: '收件人', render: (a) => <>{a.recipient}{a.isDefault && <> <Tag tone="blue">默认</Tag></>}</> },
            { title: '电话', render: (a) => a.phone },
            { title: '地址', render: (a) => <span style={{ whiteSpace: 'normal' }}>{a.address}</span> },
          ]} />
        </Card>
      </div>
      {!!creditReqs?.length && (
        <Card title="授信申请">
          <CreditTable rows={creditReqs} onChanged={() => { reload(); reloadCredit(); reloadReqs(); }} />
        </Card>
      )}
      <CustomerTimeline customerId={c.id} />
      <Card title="订单">
        <Table<OrderRow> rows={orders} rowKey={(o) => o.id} onRow={(o) => nav(`/orders/${o.id}`)} empty="暂无订单" cols={[
          { title: '订单号', render: (o) => o.orderNo },
          { title: '状态', render: (o) => <StatusTag map={ORDER_STATUS} value={o.status} /> },
          { title: '商品', render: (o) => <>{o.firstItem}{o.itemCount > 1 && <span className="muted"> 等 {o.itemCount} 件</span>}</> },
          { title: '金额', align: 'right', render: (o) => yen(o.goodsAmount) },
          { title: '已收', align: 'right', render: (o) => yen(o.paidJpy) },
          { title: '下单时间', render: (o) => dt(o.createdAt) },
        ]} />
      </Card>
      {!!statements?.length && (
        <Card title="对账单">
          <Table rows={statements} rowKey={(s) => s.id} onRow={(s) => nav(`/settlements/${s.id}`)} cols={[
            { title: '单号', render: (s) => s.settlementNo },
            { title: '期间', render: (s) => `${s.periodFrom} ~ ${s.periodTo}` },
            { title: '状态', render: (s) => <StatusTag map={SETTLEMENT_STATUS} value={s.status} /> },
            { title: '应收', align: 'right', render: (s) => yen(s.amount) },
            { title: '未收', align: 'right', render: (s) => yen(s.outstanding) },
          ]} />
        </Card>
      )}
      <p className="muted"><Link to="/customers">← 返回客户列表</Link></p>
      <CustomerForm key={`${c.id}-${modal}`} open={modal === 'edit'} customer={c} onClose={() => setModal(null)} onDone={() => { setModal(null); reload(); reloadCredit(); }} />
      <CreditRequestModal key={`credit-${modal}`} open={modal === 'credit'} customer={c} onClose={() => setModal(null)} onDone={() => { setModal(null); reload(); reloadCredit(); reloadReqs(); }} />
      <OwnerModal key={`owner-${modal}`} open={modal === 'owner'} customer={c} onClose={() => setModal(null)} onDone={() => { setModal(null); reload(); }} />
      <PortalUserModal key={account === 'new' ? 'new' : account?.id ?? 'none'} customerId={c.id} user={account} first={!c.portalUsers.length}
        onClose={() => setAccount(null)} onDone={() => { setAccount(null); reload(); }} />
      <AddressModal open={modal === 'address'} customerId={c.id} onClose={() => setModal(null)} onDone={() => { setModal(null); reload(); }} />
    </Page>
  );
}

function AddressModal({ open, customerId, onClose, onDone }: { open: boolean; customerId: number; onClose(): void; onDone(): void }) {
  const f = useForm({ country: 'CN', recipient: '', phone: '', address: '', isDefault: false as boolean });
  const { run, busy } = useAction();
  const submit = async () => {
    const r = await run(() => api.post(`/admin/customers/${customerId}/addresses`, { ...f.v, country: f.v.country.toUpperCase() }), '地址已添加');
    if (r) { f.reset(); onDone(); }
  };
  return (
    <Modal title="新增收货地址" open={open} onClose={onClose} footer={<><Btn onClick={onClose}>取消</Btn><Btn kind="primary" disabled={busy || !f.v.recipient || !f.v.phone || !f.v.address} onClick={submit}>保存</Btn></>}>
      <FormGrid>
        <Field label="国家 / 地区"><Select {...f.bind('country')} options={[['CN', '中国大陆'], ['HK', '香港'], ['TW', '台湾'], ['US', '美国'], ['SG', '新加坡'], ['JP', '日本']]} /></Field>
        <Field label="收件人"><Input {...f.bind('recipient')} /></Field>
        <Field label="电话"><Input {...f.bind('phone')} /></Field>
        <Field label="默认地址"><label className="check"><input type="checkbox" {...f.check('isDefault')} />设为默认</label></Field>
        <Field label="地址" wide><Input {...f.bind('address')} /></Field>
      </FormGrid>
    </Modal>
  );
}

/** 开通 / 修改商城账号。第一个账号是主账号；主账号可以在商城里自己管理子账号 */
function PortalUserModal({ customerId, user, first, onClose, onDone }: { customerId: number; user: PortalUser | 'new' | null; first: boolean; onClose(): void; onDone(): void }) {
  const u = user && user !== 'new' ? user : undefined;
  const f = useForm({ name: u?.name ?? '', email: u?.email ?? '', role: u?.role ?? (first ? 'owner' : 'orderer'), password: '', active: u?.active === false ? '0' : '1' });
  const { run, busy } = useAction();
  const submit = async () => {
    const body = { name: f.v.name.trim(), email: f.v.email.trim(), role: f.v.role, password: str(f.v.password), ...(u ? { active: f.v.active === '1' } : {}) };
    const r = await run(() => (u ? api.patch(`/admin/portal-users/${u.id}`, body) : api.post(`/admin/customers/${customerId}/portal-users`, body)), u ? '已保存' : '商城账号已开通');
    if (r) onDone();
  };
  return (
    <Modal title={u ? `商城账号：${u.name}` : '开通商城账号'} open={!!user} onClose={onClose}
      footer={<><Btn onClick={onClose}>取消</Btn><Btn kind="primary" disabled={busy || !f.v.name.trim() || !f.v.email.trim() || (!u && !f.v.password)} onClick={submit}>保存</Btn></>}>
      <FormGrid>
        <Field label="使用人姓名"><Input {...f.bind('name')} /></Field>
        <Field label="登录邮箱"><Input type="email" autoComplete="off" {...f.bind('email')} /></Field>
        <Field label="角色" hint="主账号：全部功能、管理子账号；下单员：看货下单询价；财务：看订单和对账单">
          <Select {...f.bind('role')} options={Object.entries(PORTAL_ROLE)} />
        </Field>
        {u && <Field label="状态" hint="停用后立即无法登录"><Select {...f.bind('active')} options={[['1', '启用'], ['0', '停用']]} /></Field>}
        <Field label={u ? '重置密码' : '初始密码'} wide hint={`至少 10 位，含字母和数字。${u ? '不填则不改；重置后该账号已有的登录会失效。' : '把邮箱和密码告诉客户，登录后可以自己改。'}`}>
          <Input type="text" autoComplete="off" {...f.bind('password')} />
        </Field>
      </FormGrid>
    </Modal>
  );
}

/** 超级管理员指定 / 转交客户负责人（只能选客服、批发客户经理）；清空 = 放回公共池 */
function OwnerModal({ open, customer, onClose, onDone }: { open: boolean; customer: Customer; onClose(): void; onDone(): void }) {
  const { data: users } = useLoad(() => (open ? api.get<{ id: number; name: string; roles: string[]; active: boolean }[]>('/admin/users') : Promise.resolve([])), [open]);
  const [owner, setOwner] = useState(customer.ownerId ? String(customer.ownerId) : '');
  const { run, busy } = useAction();
  const options = (users ?? []).filter((u) => u.active && u.roles.some((r) => r === 'cs' || r === 'wholesale_manager')).map((u) => [String(u.id), u.name] as [string, string]);
  return (
    <Modal title="指定负责人" open={open} onClose={onClose} footer={<><Btn onClick={onClose}>取消</Btn>
      <Btn kind="primary" disabled={busy} onClick={() => run(() => api.patch(`/admin/customers/${customer.id}`, { ownerId: owner ? Number(owner) : null }), '已保存').then((x) => x && onDone())}>保存</Btn></>}>
      <Field label="负责人" hint="只有客服、批发客户经理可以负责客户；不选 = 放回公共池，所有客服可见可认领">
        <Select value={owner} onChange={(e) => setOwner(e.target.value)} placeholder="公共池（未分配）" options={options} />
      </Field>
    </Modal>
  );
}

/** 申请调整授信额度：调低直接生效；调高需财务（≤200 万日元）或超级管理员审批 */
function CreditRequestModal({ open, customer, onClose, onDone }: { open: boolean; customer: Customer; onClose(): void; onDone(): void }) {
  const f = useForm({ requestedLimit: String(customer.creditLimit), reason: '' });
  const { run, busy } = useAction();
  const v = num(f.v.requestedLimit);
  const submit = () => run(() => api.post<{ status: string }>(`/admin/customers/${customer.id}/credit-requests`, { requestedLimit: v, reason: str(f.v.reason) }),
    v !== undefined && v < customer.creditLimit ? '额度已调低' : '已提交，等待审批').then((x) => x && onDone());
  return (
    <Modal title="申请调整授信" open={open} onClose={onClose} footer={<><Btn onClick={onClose}>取消</Btn>
      <Btn kind="primary" disabled={busy || v === undefined || v === customer.creditLimit} onClick={submit}>提交</Btn></>}>
      <FormGrid>
        <Field label="当前额度"><Input disabled value={yen(customer.creditLimit)} /></Field>
        <Field label="新额度（日元）" hint={v !== undefined && v > 2_000_000 ? '超过 200 万日元，需超级管理员审批' : v !== undefined && v < customer.creditLimit ? '调低直接生效' : '财务审批'}>
          <Input type="number" min={0} {...f.bind('requestedLimit')} />
        </Field>
        <Field label="理由" wide><Input {...f.bind('reason')} placeholder="如：月采购量上升、回款记录良好" /></Field>
      </FormGrid>
    </Modal>
  );
}
