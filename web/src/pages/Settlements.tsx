import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, download, qs } from '../api';
import { useAuth } from '../auth';
import { dt, PAYMENT_METHOD, SETTLEMENT_STATUS, todayJst, yen } from '../format';
import {
  Btn, Card, ErrorBox, Field, FormGrid, Input, KV, Modal, num, Page, Select, StatusTag, str, Table, Tabs, Tag, useAction, useForm, useLoad, useToast,
} from '../ui';

type Kind = 'buyer_commission' | 'wholesale_statement';
interface Settlement {
  id: number; settlementNo: string; kind: Kind; buyerId: number | null; customerId: number | null; periodFrom: string; periodTo: string;
  amount: number; paidAmount: number; outstanding: number; status: string; partyName: string | null; createdAt: string; confirmedAt: string | null; paidAt: string | null;
}
interface Detail extends Settlement {
  lines: { id: number; lineType: string; taskId: number | null; orderId: number | null; description: string; amount: number }[];
  payments: { id: number; amount: number; method: string; reference: string | null; paidAt: string; allocation: { allocations?: { orderId: number; goods: number; shipping: number }[]; writeOffs?: { orderId: number; goods: number; shipping: number }[] } | null }[];
}
const KIND: Record<Kind, string> = { buyer_commission: '买手佣金', wholesale_statement: '同行对账单' };
const firstOfMonth = () => `${todayJst().slice(0, 8)}01`;

export function Settlements() {
  const nav = useNavigate();
  const { can } = useAuth();
  const defaultKind: Kind = can('purchase_lead') && !can('wholesale_manager') ? 'buyer_commission' : can('wholesale_manager') && !can('purchase_lead') ? 'wholesale_statement' : 'buyer_commission';
  const [kind, setKind] = useState<Kind>(defaultKind);
  const [status, setStatus] = useState('');
  const { data, error, reload } = useLoad(() => api.get<Settlement[]>(`/admin/settlements${qs({ kind, status })}`), [kind, status]);
  const [gen, setGen] = useState(false);
  const canGen = kind === 'buyer_commission' ? can('finance', 'purchase_lead') : can('finance', 'wholesale_manager');

  return (
    <Page title="结算 / 对账" sub="买手佣金：按期间汇总已交货任务；同行对账单：按期间汇总已发货的授信订单。草稿可调整，财务确认后才能付款 / 收款。"
      actions={canGen && <Btn kind="primary" onClick={() => setGen(true)}>生成{KIND[kind]}</Btn>}>
      <Card>
        <div className="row-gap" style={{ justifyContent: 'space-between' }}>
          <Tabs<Kind> value={kind} onChange={setKind} items={[['buyer_commission', '买手佣金'], ['wholesale_statement', '同行对账单']]} />
          <Select aria-label="状态" value={status} onChange={(e) => setStatus(e.target.value)} placeholder="全部状态" style={{ width: 'auto' }}
            options={Object.entries(SETTLEMENT_STATUS).map(([k, [l]]) => [k, l])} />
        </div>
        <ErrorBox error={error} />
        <div style={{ marginTop: 8 }}>
          <Table<Settlement>
            rows={data}
            rowKey={(s) => s.id}
            onRow={(s) => nav(`/settlements/${s.id}`)}
            cols={[
              { title: '单号', render: (s) => <b>{s.settlementNo}</b> },
              { title: kind === 'buyer_commission' ? '买手' : '客户', render: (s) => s.partyName },
              { title: '期间', render: (s) => `${s.periodFrom} ~ ${s.periodTo}` },
              { title: '状态', render: (s) => <StatusTag map={SETTLEMENT_STATUS} value={s.status} /> },
              { title: kind === 'buyer_commission' ? '应付' : '应收', align: 'right', render: (s) => yen(s.amount) },
              { title: '已付', align: 'right', render: (s) => yen(s.paidAmount) },
              { title: '未付', align: 'right', render: (s) => <b className={s.outstanding > 0 && s.status !== 'draft' ? 'wait' : ''}>{yen(s.outstanding)}</b> },
              { title: '生成时间', render: (s) => dt(s.createdAt) },
            ]}
          />
        </div>
      </Card>
      <GenerateModal kind={kind} open={gen} onClose={() => setGen(false)} onDone={() => { setGen(false); reload(); }} />
    </Page>
  );
}

function GenerateModal({ kind, open, onClose, onDone }: { kind: Kind; open: boolean; onClose(): void; onDone(): void }) {
  const f = useForm({ from: firstOfMonth(), to: todayJst() });
  const { run, busy } = useAction();
  const toast = useToast();
  const path = kind === 'buyer_commission' ? 'buyer-commissions' : 'wholesale-statements';
  const submit = async () => {
    const r = await run(() => api.post<Settlement[]>(`/admin/settlements/${path}/generate`, { from: f.v.from, to: f.v.to }));
    if (r) { onDone(); toast(r.length ? `已生成 ${r.length} 张草稿` : '这个期间没有需要结算的记录（已结算过的不会重复生成）'); }
  };
  return (
    <Modal title={`生成${KIND[kind]}`} open={open} onClose={onClose} footer={<>
      <Btn onClick={onClose}>取消</Btn><Btn kind="primary" disabled={busy || !f.v.from || !f.v.to} onClick={submit}>生成草稿</Btn>
    </>}>
      <p className="muted" style={{ margin: 0 }}>
        {kind === 'buyer_commission' ? '汇总期间内已交货（入库）且未结算过的任务，每位买手一张。' : '汇总期间内已发货、仍有未收款的授信订单，每个同行一张。'}按日本时间。
      </p>
      <FormGrid>
        <Field label="开始日期"><Input type="date" {...f.bind('from')} /></Field>
        <Field label="结束日期"><Input type="date" {...f.bind('to')} /></Field>
      </FormGrid>
    </Modal>
  );
}

export function SettlementDetail() {
  const id = Number(useParams().id);
  const nav = useNavigate();
  const { can } = useAuth();
  const { data: s, error, reload } = useLoad(() => api.get<Detail>(`/admin/settlements/${id}`), [id]);
  const { run, busy } = useAction();
  const [modal, setModal] = useState<null | 'adjust' | 'pay'>(null);
  if (error) return <Page title="结算单"><ErrorBox error={error} /></Page>;
  if (!s) return <Page title="结算单">加载中…</Page>;

  const draft = s.status === 'draft';
  const editor = s.kind === 'buyer_commission' ? can('finance', 'purchase_lead') : can('finance', 'wholesale_manager');
  const act = async (fn: () => Promise<unknown>, ok: string) => { const r = await run(fn, ok); if (r) { setModal(null); reload(); } return r; };
  const isBuyer = s.kind === 'buyer_commission';

  return (
    <Page
      crumbs={[{ to: '/settlements', label: '结算 / 对账' }]}
      title={<>{s.settlementNo} <StatusTag map={SETTLEMENT_STATUS} value={s.status} /></>}
      sub={`${KIND[s.kind]} · ${s.partyName} · ${s.periodFrom} ~ ${s.periodTo}`}
      actions={<>
        <Btn onClick={() => run(() => download(`/admin/settlements/${id}/export`, `${s.settlementNo}.csv`))}>导出 CSV</Btn>
        {draft && editor && <Btn onClick={() => setModal('adjust')}>加调整项</Btn>}
        {draft && can('finance') && <Btn kind="primary" disabled={busy || s.amount <= 0} onClick={() => act(() => api.post(`/admin/settlements/${id}/confirm`), '已确认')}>财务确认</Btn>}
        {!draft && s.outstanding > 0 && can('finance') && <Btn kind="primary" onClick={() => setModal('pay')}>{isBuyer ? '登记付款' : '登记收款'}</Btn>}
        {draft && editor && <Btn kind="danger" disabled={busy} onClick={() => confirm('作废后明细会释放，可重新生成。确定作废？') && act(() => api.del(`/admin/settlements/${id}`), '已作废').then((r) => r && nav('/settlements'))}>作废草稿</Btn>}
      </>}
    >
      {draft && <div className="alert alert-info">草稿：可以移除明细或加调整项（扣款为负数）。财务确认后{isBuyer ? '买手端才能看到，' : ''}不能再修改。</div>}
      <section className="stats">
        <div className="card stat"><div className="stat-label">{isBuyer ? '应付买手' : '应收同行'}</div><div className="stat-value">{yen(s.amount)}</div></div>
        <div className="card stat"><div className="stat-label">已{isBuyer ? '付' : '收'}</div><div className="stat-value t-green">{yen(s.paidAmount)}</div></div>
        <div className="card stat"><div className="stat-label">未{isBuyer ? '付' : '收'}</div><div className="stat-value t-amber">{yen(s.outstanding)}</div></div>
      </section>
      <Card title="明细">
        <Table
          rows={s.lines}
          rowKey={(l) => l.id}
          cols={[
            { title: '类型', render: (l) => (l.lineType === 'adjustment' ? <Tag tone="purple">调整</Tag> : l.lineType === 'task' ? '任务' : '订单') },
            { title: '说明', render: (l) => <span style={{ whiteSpace: 'normal' }}>{l.description}</span> },
            { title: '关联', render: (l) => (l.orderId ? <Link to={`/orders/${l.orderId}`}>查看订单</Link> : '') },
            { title: '金额', align: 'right', render: (l) => <span className={l.amount < 0 ? 'bad' : ''}>{yen(l.amount)}</span> },
            { title: '', render: (l) => draft && editor && <Btn kind="link" disabled={busy} onClick={() => act(() => api.del(`/admin/settlements/${id}/lines/${l.id}`), '已移除')}>移除</Btn> },
          ]}
        />
      </Card>
      <Card title={isBuyer ? '付款记录' : '收款记录'}>
        <Table
          rows={s.payments}
          rowKey={(p) => p.id}
          empty="暂无"
          cols={[
            { title: '日期', render: (p) => dt(p.paidAt) },
            { title: '方式', render: (p) => PAYMENT_METHOD[p.method] ?? p.method },
            { title: '参考号', render: (p) => p.reference ?? '—' },
            { title: '金额', align: 'right', render: (p) => yen(p.amount) },
            ...(!isBuyer ? [{
              title: '冲账', render: (p: Detail['payments'][number]) => (
                <span className="muted small" style={{ whiteSpace: 'normal' }}>
                  {p.allocation?.allocations?.map((a) => `#${a.orderId} 货款 ${yen(a.goods)}${a.shipping ? ` 邮费 ${yen(a.shipping)}` : ''}`).join('；')}
                  {!!p.allocation?.writeOffs?.length && ` · 对账调整结平 ${p.allocation.writeOffs.length} 单`}
                </span>
              ),
            }] : []),
          ]}
        />
      </Card>
      <AdjustModal open={modal === 'adjust'} onClose={() => setModal(null)} onSubmit={(b) => act(() => api.post(`/admin/settlements/${id}/adjustments`, b), '已添加')} />
      <PayModal open={modal === 'pay'} outstanding={s.outstanding} isBuyer={isBuyer} onClose={() => setModal(null)}
        onSubmit={(b) => act(() => api.post(`/admin/settlements/${id}/payments`, b), isBuyer ? '付款已登记' : '收款已登记，已按订单冲账')} />
      <KV items={[['确认时间', dt(s.confirmedAt)], ['结清时间', dt(s.paidAt)]]} cols={4} />
    </Page>
  );
}

function AdjustModal({ open, onClose, onSubmit }: { open: boolean; onClose(): void; onSubmit(b: object): void }) {
  const f = useForm({ description: '', amount: '' });
  return (
    <Modal title="加调整项" open={open} onClose={onClose} footer={<>
      <Btn onClick={onClose}>取消</Btn><Btn kind="primary" disabled={!f.v.description.trim() || !num(f.v.amount)} onClick={() => onSubmit({ description: f.v.description.trim(), amount: num(f.v.amount) })}>添加</Btn>
    </>}>
      <FormGrid>
        <Field label="说明" wide><Input {...f.bind('description')} placeholder="如：超时扣款 / 月度折让 / 奖励" /></Field>
        <Field label="金额（日元）" hint="扣款或折让填负数"><Input type="number" {...f.bind('amount')} /></Field>
      </FormGrid>
    </Modal>
  );
}

function PayModal({ open, outstanding, isBuyer, onClose, onSubmit }: { open: boolean; outstanding: number; isBuyer: boolean; onClose(): void; onSubmit(b: object): void }) {
  const f = useForm({ amount: String(outstanding), method: 'bank', reference: '', paidAt: todayJst() });
  return (
    <Modal title={isBuyer ? '登记付款' : '登记收款'} open={open} onClose={onClose} footer={<>
      <Btn onClick={onClose}>取消</Btn>
      <Btn kind="primary" disabled={!num(f.v.amount)} onClick={() => onSubmit({ amount: num(f.v.amount), method: f.v.method, reference: str(f.v.reference), paidAt: str(f.v.paidAt) })}>确定</Btn>
    </>}>
      <p className="muted" style={{ margin: 0 }}>未{isBuyer ? '付' : '收'} {yen(outstanding)}，不能超过。{!isBuyer && '收款按订单先后、先货款后邮费自动冲账；收齐后折让尾差自动结平。'}</p>
      <FormGrid>
        <Field label="金额（日元）"><Input type="number" min={1} max={outstanding} {...f.bind('amount')} /></Field>
        <Field label="方式"><Select {...f.bind('method')} options={['bank', 'cash', 'wechat', 'alipay', 'other'].map((m) => [m, PAYMENT_METHOD[m]])} /></Field>
        <Field label="参考号"><Input {...f.bind('reference')} placeholder="振込番号 / 流水号" /></Field>
        <Field label="日期"><Input type="date" {...f.bind('paidAt')} /></Field>
      </FormGrid>
    </Modal>
  );
}
