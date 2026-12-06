import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { BUYER_LEVEL, levelTone, dt, duration, minutesFromNow, MODE, pct, RECEIPT_FLAG, TASK_STATUS, yen } from '../format';
import { Btn, Card, ErrorBox, Input, KV, Note, Page, Select, StatusTag, Tag, useAction, useLoad } from '../ui';

interface Task {
  id: number; taskNo: string; status: string; mode: string; buyerId: number | null; buyerName: string | null; budget: number; commission: number;
  deadline: string | null; acceptedAt: string | null; arrivedAt: string | null; failReason: string | null; orderItemId: number; orderId: number;
  description: string; qty: number; listPrice: number; brandId: number; brandName: string; procurement: string;
  channelId: number | null; channelName: string | null; channelCity: string | null; createdAt: string; overdue: boolean; receiptFlags: string[] | null;
}
interface Candidate {
  id: number; name: string; level: number; city: string; perOrderLimit: number; creditScore: number; brandRelation: boolean; sameCity: boolean;
  successRate: number | null; activeTasks: number; recentSameStore: number; excluded: boolean;
}

const COLUMNS: { title: string; statuses: string[]; limit?: number }[] = [
  { title: '待派单', statuses: ['waiting_dispatch'] },
  { title: '已接单 · 去店中', statuses: ['accepted', 'arrived'] },
  { title: '已付款 · 待核验', statuses: ['paid_unverified', 'verified'] },
  { title: '已交货', statuses: ['delivered'], limit: 20 },
  { title: '异常（超时 / 买不到）', statuses: ['timeout', 'failed'], limit: 20 },
];

export function Dispatch() {
  const [params, setParams] = useSearchParams();
  const selectedId = Number(params.get('task')) || null;
  const [city, setCity] = useState('');
  const [kind, setKind] = useState('');
  const [q, setQ] = useState('');
  const { data: tasks, error, reload } = useLoad(() => api.get<Task[]>('/admin/tasks'));
  const { run, busy } = useAction();

  const cities = useMemo(() => [...new Set((tasks ?? []).map((t) => t.channelCity).filter(Boolean) as string[])], [tasks]);
  const shown = (tasks ?? []).filter((t) =>
    (!city || t.channelCity === city) && (!kind || (kind === 'C' ? t.mode === 'directed' : t.mode !== 'directed'))
    && (!q || [t.taskNo, t.description, t.brandName, t.buyerName].some((s) => s?.toLowerCase().includes(q.toLowerCase()))));
  const selected = tasks?.find((t) => t.id === selectedId);
  const select = (id: number) => setParams({ task: String(id) }, { replace: true });

  const tag = (t: Task) => {
    if (t.overdue && t.deadline) return <Tag tone="red">超时 {duration(-minutesFromNow(t.deadline))}</Tag>;
    if (t.status === 'paid_unverified') return <Tag tone="amber">{t.receiptFlags?.length ? RECEIPT_FLAG[t.receiptFlags[0]] ?? '待核验' : '待核验'}</Tag>;
    if (t.mode === 'directed') return <Tag tone="blue">C 类</Tag>;
    return t.status === 'waiting_dispatch' || t.status === 'accepted' || t.status === 'arrived' ? <Tag tone="gray">{t.procurement} 类</Tag> : <StatusTag map={TASK_STATUS} value={t.status} />;
  };
  const line = (t: Task) => {
    const store = t.channelName ?? '门店未定';
    switch (t.status) {
      case 'waiting_dispatch': return `${store} · 预算 ${yen(t.budget)}${t.mode === 'grab' ? ` · 抢单中 ${duration(-minutesFromNow(t.createdAt))}` : ''}`;
      case 'accepted': return `买手 ${t.buyerName} · ${store} · ${t.deadline ? `${dt(t.deadline)} 前` : ''}`;
      case 'arrived': return `买手 ${t.buyerName} · 已到店 ${dt(t.arrivedAt)}`;
      case 'paid_unverified': return `买手 ${t.buyerName} · 凭证已上传`;
      case 'verified': return `买手 ${t.buyerName} · 待交货入库`;
      case 'delivered': return `买手 ${t.buyerName} · ${store}`;
      default: return `${t.buyerName ? `买手 ${t.buyerName} · ` : ''}${t.failReason ?? ''}`;
    }
  };

  return (
    <Page title="派单看板" sub="B 类门店单进抢单大厅；C 类只定向派给 4 级以上买手；超时每分钟自动检查并改派"
      actions={<>
        <Select aria-label="城市" value={city} onChange={(e) => setCity(e.target.value)} placeholder="全部城市" options={cities.map((c) => [c, c])} style={{ width: 'auto' }} />
        <Select aria-label="类型" value={kind} onChange={(e) => setKind(e.target.value)} placeholder="全部类型" options={[['B', 'B 类'], ['C', 'C 类']]} style={{ width: 'auto' }} />
        <Input type="search" placeholder="单号 / 品牌 / 买手" aria-label="搜索" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 170 }} />
        <Btn disabled={busy} onClick={() => run(() => api.post<unknown[]>('/admin/tasks/process-timeouts'), '已检查超时').then(reload)}>立即检查超时</Btn>
        <Btn onClick={reload}>刷新</Btn>
      </>}>
      <ErrorBox error={error} />
      <div className="cols">
        <section className="board grow3" style={{ flex: '3 1 640px' }}>
          {COLUMNS.map((c) => {
            const list = shown.filter((t) => c.statuses.includes(t.status));
            return (
              <div className="col" key={c.title}>
                <div className="colh"><span>{c.title}</span><span>{list.length}</span></div>
                {list.slice(0, c.limit ?? 200).map((t) => (
                  <button type="button" key={t.id} className={`tcard ${t.id === selectedId ? 'sel' : ''} ${t.overdue ? 'late' : ''}`} onClick={() => select(t.id)}>
                    <div className="tcard-top"><b>{t.taskNo}</b>{tag(t)}</div>
                    <div>{t.brandName} {t.description}</div>
                    <div className="muted small">{line(t)}</div>
                  </button>
                ))}
                {list.length === 0 && <div className="muted small center" style={{ padding: 8 }}>无</div>}
              </div>
            );
          })}
        </section>
        <aside className="grow1" style={{ flex: '1 1 300px', maxWidth: 420 }}>
          {selected ? <TaskPanel key={selected.id} task={selected} onChanged={reload} /> : (
            <Card><p className="muted" style={{ margin: 0 }}>点选左侧任务查看详情。待派单的任务可以在这里指派买手（C 类只推荐 4 级以上买手）。</p></Card>
          )}
        </aside>
      </div>
    </Page>
  );
}

function TaskPanel({ task: t, onChanged }: { task: Task; onChanged(): void }) {
  const waiting = t.status === 'waiting_dispatch';
  const { data: cands, error } = useLoad(() => (waiting ? api.get<Candidate[]>(`/admin/tasks/${t.id}/candidates`) : Promise.resolve([])), [t.id, waiting]);
  const { run, busy } = useAction();
  const assign = (b: Candidate) => run(() => api.post(`/admin/tasks/${t.id}/assign`, { buyerId: b.id }), `已派给 ${b.name}`).then((r) => r && onChanged());
  const recentlyBusyStore = cands?.some((c) => c.excluded);
  return (
    <Card>
      <div className="muted">{waiting ? (t.mode === 'directed' ? '定向派单' : '指派买手') : '任务详情'}</div>
      <h2 style={{ margin: '4px 0 14px', fontSize: 17 }}>{t.taskNo} · {t.brandName} {t.description}</h2>
      <KV items={[
        ['官网含税价', yen(t.listPrice)], ['预算上限', yen(t.budget)], ['门店', t.channelName ?? '未定'], ['方式', `${t.procurement} 类 · ${MODE[t.mode]}`],
        ['状态', <StatusTag map={TASK_STATUS} value={t.status} />], ['买手', t.buyerName ?? '—'], ['截止', dt(t.deadline)], ['佣金', yen(t.commission)],
      ]} />
      <p style={{ margin: '12px 0 0' }}><Link to={`/orders/${t.orderId}`}>查看订单 →</Link></p>
      {t.failReason && <Note tone="warn">{t.failReason}</Note>}
      {waiting && (
        <>
          <div className="divider" style={{ margin: '14px 0 10px' }} />
          <div className="strong" style={{ marginBottom: 10 }}>推荐买手{t.mode === 'directed' ? `（4 级以上，有${t.brandName}关系优先）` : ''}</div>
          <ErrorBox error={error} />
          <div className="stack" style={{ gap: 10 }}>
            {cands?.length === 0 && <p className="muted" style={{ margin: 0 }}>没有符合条件的买手（在岗、额度够{t.mode === 'directed' ? '、4 级以上' : ''}）。</p>}
            {cands?.map((b, i) => (
              <div key={b.id} className={`cand ${b.excluded ? 'excluded' : ''}`}>
                <div>
                  <b>{b.name}</b> <Tag tone={levelTone(b.level)}>{BUYER_LEVEL[b.level] ?? b.level}</Tag>
                  {b.brandRelation && <> <Tag tone="blue">有品牌关系</Tag></>}
                  <div className="muted small">
                    {b.city} · 成功率 {b.successRate === null ? '暂无' : pct(b.successRate, 0)} · 额度 {yen(b.perOrderLimit)} · 进行中 {b.activeTasks}
                    {b.recentSameStore > 0 && ` · 近 30 天在此店已购 ${b.recentSameStore} 次`}
                  </div>
                  {b.excluded && <div className="small bad">近期在同店频繁购买，已排除</div>}
                </div>
                <Btn kind={i === 0 && !b.excluded ? 'primary' : 'default'} disabled={busy || b.excluded} onClick={() => assign(b)}>派单</Btn>
              </div>
            ))}
          </div>
          {recentlyBusyStore && <p className="muted" style={{ margin: '12px 0 0', lineHeight: 1.6 }}>近 30 天在同一门店买过该品牌 3 次及以上的买手已排除，避免账户被品牌限购。</p>}
        </>
      )}
    </Card>
  );
}
