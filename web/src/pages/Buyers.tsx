import { useMemo, useState } from 'react';
import { api, qs } from '../api';
import { BUYER_LEVEL, BUYER_STATUS, dt, LEVEL_DEFAULTS, levelTone, pct, yen } from '../format';
import { brandLabel, loadBrands } from '../pickers';
import { Btn, Card, ErrorBox, Field, FormGrid, Input, Modal, num, Page, Select, StatusTag, str, Table, Tag, useAction, useForm, useLoad } from '../ui';

interface Buyer {
  id: number; name: string; phone: string; lineId: string | null; city: string; areas: string[] | null; brandIds: number[]; level: number;
  perOrderLimit: number; creditScore: number; deposit: number; commissionRate: number; status: string; createdAt: string;
}

/** 买手档案：等级 1–5 决定默认额度、佣金和能接的任务（C 类只派 4 级以上）；单笔额度决定抢单大厅能看到的任务 */
export function Buyers() {
  const [status, setStatus] = useState('active');
  const [q, setQ] = useState('');
  const { data, error, reload } = useLoad(() => api.get<Buyer[]>(`/admin/buyers${qs({ status })}`), [status]);
  const { data: brands } = useLoad(loadBrands);
  const brandName = useMemo(() => new Map((brands ?? []).map((b) => [b.id, b.nameZh])), [brands]);
  const [edit, setEdit] = useState<Buyer | 'new' | null>(null);
  const rows = data?.filter((b) => !q || [b.name, b.phone, b.city, ...(b.areas ?? [])].some((s) => s.toLowerCase().includes(q.toLowerCase())));
  return (
    <Page title="买手" sub="买手分 1–5 级：只能抢单笔额度内的 B 类单；4 级以上可接 C 类配货定向单。超时一次扣信用分。买手用手机号 + 验证码登录买手端。"
      actions={<Btn kind="primary" onClick={() => setEdit('new')}>+ 登记买手</Btn>}>
      <Card>
        <div className="filters" style={{ marginBottom: 12 }}>
          <Select aria-label="状态" value={status} onChange={(e) => setStatus(e.target.value)} placeholder="全部" options={Object.entries(BUYER_STATUS).map(([k, [l]]) => [k, l])} />
          <Input type="search" placeholder="姓名 / 手机 / 城市 / 区域" aria-label="搜索" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 240 }} />
        </div>
        <ErrorBox error={error} />
        <Table<Buyer>
          rows={rows}
          rowKey={(b) => b.id}
          onRow={(b) => setEdit(b)}
          cols={[
            { title: '姓名', render: (b) => <b>{b.name}</b> },
            { title: '等级', render: (b) => <Tag tone={levelTone(b.level)}>{BUYER_LEVEL[b.level] ?? b.level}</Tag> },
            { title: '状态', render: (b) => <StatusTag map={BUYER_STATUS} value={b.status} /> },
            { title: '城市 / 区域', render: (b) => `${b.city}${b.areas?.length ? ` · ${b.areas.join('、')}` : ''}` },
            { title: '品牌关系', render: (b) => <span style={{ whiteSpace: 'normal', display: 'block', maxWidth: 220 }}>{b.brandIds.map((i) => brandName.get(i) ?? `#${i}`).join('、') || '—'}</span> },
            { title: '单笔额度', align: 'right', render: (b) => yen(b.perOrderLimit) },
            { title: '佣金率', align: 'right', render: (b) => pct(b.commissionRate) },
            { title: '信用分', align: 'right', render: (b) => <span className={b.creditScore < 80 ? 'bad' : ''}>{b.creditScore}</span> },
            { title: '手机', render: (b) => b.phone },
            { title: '登记时间', render: (b) => dt(b.createdAt) },
          ]}
        />
      </Card>
      <BuyerModal key={edit === 'new' ? 'new' : edit?.id ?? 'none'} buyer={edit} onClose={() => setEdit(null)} onDone={() => { setEdit(null); reload(); }} />
    </Page>
  );
}

function BuyerModal({ buyer, onClose, onDone }: { buyer: Buyer | 'new' | null; onClose(): void; onDone(): void }) {
  const b = buyer && buyer !== 'new' ? buyer : undefined;
  const { data: brands } = useLoad(loadBrands);
  const f = useForm({
    name: b?.name ?? '', phone: b?.phone ?? '', lineId: b?.lineId ?? '', city: b?.city ?? '东京', areas: b?.areas?.join('、') ?? '',
    level: String(b?.level ?? 1), perOrderLimit: String(b?.perOrderLimit ?? 300000), deposit: String(b?.deposit ?? 0),
    commissionRate: String(+((b?.commissionRate ?? 0.02) * 100).toFixed(2)), status: b?.status ?? 'active', creditScore: String(b?.creditScore ?? 100),
  });
  const [brandIds, setBrandIds] = useState<number[]>(b?.brandIds ?? []);
  const [addBrand, setAddBrand] = useState('');
  const { run, busy } = useAction();
  const submit = async () => {
    const body: Record<string, unknown> = {
      name: f.v.name.trim(), phone: f.v.phone.trim(), lineId: str(f.v.lineId), city: f.v.city.trim(),
      areas: f.v.areas.split(/[、,，\s]+/).map((x) => x.trim()).filter(Boolean), brandIds, level: Number(f.v.level),
      perOrderLimit: num(f.v.perOrderLimit), deposit: num(f.v.deposit), commissionRate: (num(f.v.commissionRate) ?? 2) / 100,
    };
    if (b) { body.status = f.v.status; body.creditScore = num(f.v.creditScore); }
    const r = await run(() => (b ? api.patch(`/admin/buyers/${b.id}`, body) : api.post('/admin/buyers', body)), '已保存');
    if (r) onDone();
  };
  return (
    <Modal title={b ? `买手：${b.name}` : '登记买手'} open={!!buyer} onClose={onClose} width={720} footer={<><Btn onClick={onClose}>取消</Btn><Btn kind="primary" disabled={busy || !f.v.name.trim() || !f.v.phone.trim() || !f.v.city.trim()} onClick={submit}>保存</Btn></>}>
      <FormGrid>
        <Field label="姓名"><Input {...f.bind('name')} /></Field>
        <Field label="手机号" hint="用于买手端验证码登录"><Input {...f.bind('phone')} placeholder="090-0000-0000" /></Field>
        <Field label="LINE ID"><Input {...f.bind('lineId')} /></Field>
        <Field label="城市"><Input {...f.bind('city')} /></Field>
        <Field label="常去区域" hint="用顿号分隔"><Input {...f.bind('areas')} placeholder="银座、新宿" /></Field>
        <Field label="等级" hint="改等级会把额度、佣金填成该级默认值，可再手动改">
          <Select value={f.v.level} options={Object.entries(BUYER_LEVEL)} onChange={(e) => {
            const d = LEVEL_DEFAULTS[Number(e.target.value)];
            f.setV((s) => ({ ...s, level: e.target.value, perOrderLimit: String(d.perOrderLimit), commissionRate: String(+(d.commissionRate * 100).toFixed(2)) }));
          }} />
        </Field>
        <Field label="单笔额度（日元）"><Input type="number" min={0} {...f.bind('perOrderLimit')} /></Field>
        <Field label="保证金（日元）"><Input type="number" min={0} {...f.bind('deposit')} /></Field>
        <Field label="佣金率（%）"><Input type="number" step="0.1" min={0} max={20} {...f.bind('commissionRate')} /></Field>
        {b && <Field label="状态" hint="冻结后买手端立即不能用"><Select {...f.bind('status')} options={Object.entries(BUYER_STATUS).map(([k, [l]]) => [k, l])} /></Field>}
        {b && <Field label="信用分"><Input type="number" min={0} max={200} {...f.bind('creditScore')} /></Field>}
      </FormGrid>
      <Field label="品牌关系（C 类定向派单时优先推荐）">
        <div className="row-gap">
          {brandIds.map((id) => (
            <Tag key={id} tone="blue">{brands?.find((x) => x.id === id)?.nameZh ?? `#${id}`} <button type="button" aria-label="移除" onClick={() => setBrandIds((l) => l.filter((x) => x !== id))} style={{ border: 0, background: 'none', cursor: 'pointer', padding: 0, color: 'inherit' }}>×</button></Tag>
          ))}
          <Select aria-label="添加品牌" value={addBrand} placeholder="+ 添加品牌" style={{ width: 'auto' }}
            onChange={(e) => { const v = Number(e.target.value); if (v && !brandIds.includes(v)) setBrandIds((l) => [...l, v]); setAddBrand(''); }}
            options={(brands ?? []).filter((x) => !brandIds.includes(x.id)).map((x) => [x.id, brandLabel(x)])} />
        </div>
      </Field>
    </Modal>
  );
}
