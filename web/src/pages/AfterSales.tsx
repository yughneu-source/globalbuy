import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, qs } from '../api';
import { useAuth } from '../auth';
import { dt, PAYMENT_METHOD, yen } from '../format';
import {
  Btn, Card, ErrorBox, Field, FormGrid, Input, Modal, Note, num, Page, ReasonModal, Select, str, Table, Tabs, Tag, TextArea, useAction, useForm, useLoad,
} from '../ui';

export const AFTER_SALE_TYPE: Record<string, string> = {
  qc_issue: '质量问题', damaged: '运输损坏', wrong_item: '发错货', customer_return: '客户退货（无理由）', other: '其他',
};
export const AFTER_SALE_STATUS: Record<string, [string, 'amber' | 'blue' | 'green' | 'red' | 'gray']> = {
  open: ['待财务处理', 'amber'], awaiting_return: ['等待退货', 'blue'], resolved: ['已处理', 'green'], rejected: ['已驳回', 'gray'],
};
export const RESOLUTION: Record<string, string> = { refund: '全额退款', partial_refund: '部分退款', reship: '补发 / 换货', none: '不处理' };
export const REFUND_STATUS: Record<string, [string, 'amber' | 'green' | 'gray']> = { pending: ['待退款', 'amber'], paid: ['已退款', 'green'], rejected: ['不退', 'gray'] };
export const REFUND_SOURCE: Record<string, string> = { order_cancel: '取消订单', item_cancel: '取消单件', after_sale: '售后', qc_cancel: '质检不合格取消' };

interface Case {
  id: number; caseNo: string; orderId: number; orderNo: string; customerName: string; orderItemId: number | null; itemDescription: string | null;
  type: string; description: string; photos: string[]; status: string; resolution: string | null; refundAmount: number | null; needsReturn: boolean;
  returnedAt: string | null; decisionNote: string | null; taxNote: string | null; createdAt: string; decidedAt: string | null;
}
interface Refund {
  id: number; refundNo: string; orderId: number; orderNo: string; customerName: string; source: string; amount: number; reason: string;
  status: string; method: string | null; reference: string | null; note: string | null; caseNo: string | null; createdAt: string; decidedAt: string | null;
  currency: string; fxRate: number | null;
}
interface QcRow {
  inbound: { id: number; barcode: string; qcNote: string | null; qcChecklist: Record<string, boolean> | null; photos: string[]; receivedAt: string };
  warehouse: string; orderId: number; orderNo: string; customerName: string; description: string; storeName: string;
}
type TabKey = 'cases' | 'refunds' | 'qc';

export const QC_ITEMS: [string, string][] = [['body', '商品本体'], ['dustBag', '防尘袋'], ['box', '盒子'], ['card', '保卡 / 证书'], ['receipt', '小票'], ['accessories', '配件']];

/** 售后 / 退款 / 质检异常 */
export function AfterSales() {
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const items: [TabKey, string][] = [
    ...(can('cs', 'wholesale_manager', 'finance', 'warehouse') ? [['cases', '售后单'] as [TabKey, string]] : []),
    ...(can('finance', 'cs', 'wholesale_manager') ? [['refunds', '退款'] as [TabKey, string]] : []),
    ...(can('purchase_lead', 'warehouse', 'cs', 'wholesale_manager') ? [['qc', '质检异常'] as [TabKey, string]] : []),
  ];
  const tab = (params.get('tab') as TabKey) ?? items[0]?.[0];
  return (
    <Page title="售后 / 退款" sub="客服 / 客户经理发起售后 → 财务决定退款或补发 → 需退货的仓库收到后退款。取消订单和取消单件产生的应退金额也在这里由财务执行。">
      <Tabs value={tab} onChange={(t) => setParams({ tab: t })} items={items} />
      {tab === 'cases' && <CasesTab />}
      {tab === 'refunds' && <RefundsTab />}
      {tab === 'qc' && <QcTab />}
    </Page>
  );
}

function CasesTab() {
  const { can } = useAuth();
  const [status, setStatus] = useState(can('finance') ? 'open' : can('warehouse') ? 'awaiting_return' : '');
  const { data, error, reload } = useLoad(() => api.get<Case[]>(`/admin/after-sales${qs({ status })}`), [status]);
  const [cur, setCur] = useState<Case>();
  const [rejecting, setRejecting] = useState<Case>();
  const { run, busy } = useAction();
  const receive = (c: Case) => run(() => api.post(`/admin/after-sales/${c.id}/receive-return`, {}), '已确认收到退货，退款已生成').then((x) => x && reload());
  return (
    <Card>
      <div className="filters" style={{ marginBottom: 12 }}>
        <Select aria-label="状态" value={status} onChange={(e) => setStatus(e.target.value)} placeholder="全部" options={Object.entries(AFTER_SALE_STATUS).map(([k, [l]]) => [k, l])} />
      </div>
      <ErrorBox error={error} />
      <Table<Case> rows={data} rowKey={(c) => c.id} empty="没有售后单" cols={[
        { title: '售后单', render: (c) => <><b>{c.caseNo}</b><div className="small muted">{dt(c.createdAt)}</div></> },
        { title: '订单 / 客户', render: (c) => <><Link to={`/orders/${c.orderId}`}>{c.orderNo}</Link><div className="small muted">{c.customerName}</div></> },
        { title: '商品', render: (c) => <span style={{ whiteSpace: 'normal' }}>{c.itemDescription ?? '整单'}</span> },
        { title: '类型 / 问题', render: (c) => <><Tag tone="purple">{AFTER_SALE_TYPE[c.type]}</Tag><div style={{ whiteSpace: 'normal', maxWidth: 260 }}>{c.description}</div></> },
        { title: '处理', render: (c) => (c.resolution ? <>{RESOLUTION[c.resolution]}{c.refundAmount ? ` ${yen(c.refundAmount)}` : ''}{c.needsReturn && <div className="small muted">需退货{c.returnedAt ? ` · ${dt(c.returnedAt)} 已收到` : ''}</div>}{c.taxNote && <div className="small wait">{c.taxNote}</div>}</> : '—') },
        { title: '状态', render: (c) => <Tag tone={AFTER_SALE_STATUS[c.status][1]}>{AFTER_SALE_STATUS[c.status][0]}</Tag> },
        { title: '操作', render: (c) => (
          <div className="row-gap">
            {c.status === 'open' && can('finance') && <><Btn className="btn-sm" kind="primary" onClick={() => setCur(c)}>处理</Btn><Btn className="btn-sm" onClick={() => setRejecting(c)}>驳回</Btn></>}
            {c.status === 'awaiting_return' && can('warehouse') && <Btn className="btn-sm" kind="primary" disabled={busy} onClick={() => receive(c)}>收到退货</Btn>}
            {c.decisionNote && c.status !== 'open' && <span className="small muted">{c.decisionNote}</span>}
          </div>
        ) },
      ]} />
      {cur && <DecideModal c={cur} onClose={() => setCur(undefined)} onDone={() => { setCur(undefined); reload(); }} />}
      <ReasonModal title="驳回售后" label="驳回原因（会显示给客服）" open={!!rejecting} onClose={() => setRejecting(undefined)}
        onSubmit={(note) => run(() => api.post(`/admin/after-sales/${rejecting!.id}/decide`, { approve: false, note }), '已驳回').then((x) => { if (x) { setRejecting(undefined); reload(); } })} />
    </Card>
  );
}

function DecideModal({ c, onClose, onDone }: { c: Case; onClose(): void; onDone(): void }) {
  const f = useForm({ resolution: c.type === 'damaged' ? 'partial_refund' : 'refund', refundAmount: '', needsReturn: c.type === 'wrong_item' || c.type === 'customer_return', note: '' });
  const { run, busy } = useAction();
  const refund = f.v.resolution === 'refund' || f.v.resolution === 'partial_refund';
  const submit = () => run(() => api.post(`/admin/after-sales/${c.id}/decide`, {
    approve: true, resolution: f.v.resolution, refundAmount: refund ? num(f.v.refundAmount) : undefined, needsReturn: f.v.needsReturn, note: str(f.v.note),
  }), '已处理').then((x) => x && onDone());
  return (
    <Modal title={`处理售后：${c.caseNo}`} open onClose={onClose} footer={<><Btn onClick={onClose}>取消</Btn>
      <Btn kind="primary" disabled={busy || (f.v.resolution === 'partial_refund' && !f.v.refundAmount)} onClick={submit}>确定</Btn></>}>
      <p style={{ marginTop: 0 }}><Tag tone="purple">{AFTER_SALE_TYPE[c.type]}</Tag> {c.itemDescription ?? '整单'}：{c.description}</p>
      <FormGrid>
        <Field label="处理方式"><Select {...f.bind('resolution')} options={Object.entries(RESOLUTION)} /></Field>
        {refund && <Field label="退款金额（日元）" hint={f.v.resolution === 'refund' ? '留空 = 该商品全部金额' : undefined}><Input type="number" min={1} {...f.bind('refundAmount')} /></Field>}
        {c.orderItemId && <Field label="退货"><label className="check"><input type="checkbox" {...f.check('needsReturn')} />需要客户把商品寄回，仓库收到后才退款</label></Field>}
        <Field label="说明" wide><Input {...f.bind('note')} placeholder="如：补偿外盒损坏" /></Field>
      </FormGrid>
      <Note>退款金额会从订单应收中扣除（授信占用、对账单同步）；客户已付款的部分自动生成退款单，在"退款"里执行。退货收到后，未申报的退税台账自动作废。</Note>
    </Modal>
  );
}

function RefundsTab() {
  const { can } = useAuth();
  const [status, setStatus] = useState('pending');
  const { data, error, reload } = useLoad(() => api.get<Refund[]>(`/admin/refunds${qs({ status })}`), [status]);
  const [cur, setCur] = useState<Refund>();
  const [rejecting, setRejecting] = useState<Refund>();
  const { run, busy } = useAction();
  const f = useForm({ method: 'bank', reference: '', note: '' });
  const total = (data ?? []).filter((r) => r.status === 'pending').reduce((s, r) => s + r.amount, 0);
  return (
    <Card title={status === 'pending' && data ? `待退款合计 ${yen(total)}` : undefined}>
      <div className="filters" style={{ marginBottom: 12 }}>
        <Select aria-label="状态" value={status} onChange={(e) => setStatus(e.target.value)} placeholder="全部" options={Object.entries(REFUND_STATUS).map(([k, [l]]) => [k, l])} />
      </div>
      <ErrorBox error={error} />
      <Table<Refund> rows={data} rowKey={(r) => r.id} empty="没有退款单" cols={[
        { title: '退款单', render: (r) => <><b>{r.refundNo}</b><div className="small muted">{dt(r.createdAt)}</div></> },
        { title: '订单 / 客户', render: (r) => <><Link to={`/orders/${r.orderId}`}>{r.orderNo}</Link><div className="small muted">{r.customerName}</div></> },
        { title: '来源', render: (r) => <>{REFUND_SOURCE[r.source] ?? r.source}{r.caseNo && <div className="small muted">{r.caseNo}</div>}</> },
        { title: '原因', render: (r) => <span style={{ whiteSpace: 'normal' }}>{r.reason}</span> },
        { title: '金额', align: 'right', render: (r) => <><b>{yen(r.amount)}</b>{r.currency !== 'JPY' && r.fxRate && <div className="small muted">≈ {r.currency} {(r.amount / r.fxRate).toFixed(2)}</div>}</> },
        { title: '状态', render: (r) => <><Tag tone={REFUND_STATUS[r.status][1]}>{REFUND_STATUS[r.status][0]}</Tag>{r.decidedAt && <div className="small muted">{dt(r.decidedAt)}{r.method ? ` · ${PAYMENT_METHOD[r.method] ?? r.method}` : ''}</div>}{r.note && <div className="small muted">{r.note}</div>}</> },
        { title: '操作', render: (r) => r.status === 'pending' && can('finance') && (
          <div className="row-gap"><Btn className="btn-sm" kind="primary" onClick={() => { f.reset(); setCur(r); }}>退款</Btn><Btn className="btn-sm" onClick={() => setRejecting(r)}>不退</Btn></div>
        ) },
      ]} />
      <Modal title={`执行退款：${cur?.refundNo ?? ''} ${yen(cur?.amount)}`} open={!!cur} onClose={() => setCur(undefined)} footer={<><Btn onClick={() => setCur(undefined)}>取消</Btn>
        <Btn kind="primary" disabled={busy} onClick={() => run(() => api.post(`/admin/refunds/${cur!.id}/pay`, { method: f.v.method, reference: str(f.v.reference), note: str(f.v.note) }), '已退款，订单实收已更新').then((x) => { if (x) { setCur(undefined); reload(); } })}>确认已退款</Btn></>}>
        <FormGrid>
          <Field label="退款方式"><Select {...f.bind('method')} options={Object.entries(PAYMENT_METHOD)} /></Field>
          <Field label="流水号 / 凭证"><Input {...f.bind('reference')} /></Field>
          <Field label="备注" wide><Input {...f.bind('note')} /></Field>
        </FormGrid>
        <Note>请先在银行 / 微信 / 支付宝完成退款，再在这里登记。人民币订单按下单汇率折算，实际退款以原支付渠道为准。</Note>
      </Modal>
      <ReasonModal title="不退款" label="原因（如客户同意转为下次货款）" open={!!rejecting} onClose={() => setRejecting(undefined)}
        onSubmit={(note) => run(() => api.post(`/admin/refunds/${rejecting!.id}/reject`, { note }), '已记录').then((x) => { if (x) { setRejecting(undefined); reload(); } })} />
    </Card>
  );
}

const QC_ACTION: Record<string, [string, string]> = {
  release: ['客户同意照发', '视为质检通过，可以发货'],
  repurchase: ['退回门店重买', '买手退回门店（退款到公司卡），这张小票作废、退税台账作废，自动派新的采购任务'],
  cancel: ['退回门店并取消', '退回门店后取消该商品，订单应收减少，已付款的生成退款单'],
};

function QcTab() {
  const { can } = useAuth();
  const { data, error, reload } = useLoad(() => api.get<QcRow[]>('/admin/inbounds/qc-failed'));
  const [cur, setCur] = useState<QcRow>();
  const f = useForm({ action: 'release', note: '' });
  const { run, busy } = useAction();
  return (
    <Card>
      <ErrorBox error={error} />
      <Table<QcRow> rows={data} rowKey={(r) => r.inbound.id} empty="没有待处理的质检不合格商品" cols={[
        { title: '条码', render: (r) => <><b>{r.inbound.barcode}</b><div className="small muted">{r.warehouse} · {dt(r.inbound.receivedAt)}</div></> },
        { title: '订单 / 客户', render: (r) => <><Link to={`/orders/${r.orderId}`}>{r.orderNo}</Link><div className="small muted">{r.customerName}</div></> },
        { title: '商品', render: (r) => <span style={{ whiteSpace: 'normal' }}>{r.description}<div className="small muted">{r.storeName}</div></span> },
        { title: '问题', render: (r) => <span style={{ whiteSpace: 'normal' }}>{r.inbound.qcNote ?? '—'}
          {r.inbound.qcChecklist && <div className="small muted">缺：{QC_ITEMS.filter(([k]) => r.inbound.qcChecklist![k] === false).map(([, l]) => l).join('、') || '—'}</div>}</span> },
        { title: '操作', render: (r) => (can('purchase_lead') ? <Btn className="btn-sm" kind="primary" onClick={() => { f.reset(); setCur(r); }}>处理</Btn> : <span className="small muted">待采购主管处理</span>) },
      ]} />
      <Modal title={`质检不合格：${cur?.description ?? ''}`} open={!!cur} onClose={() => setCur(undefined)} footer={<><Btn onClick={() => setCur(undefined)}>取消</Btn>
        <Btn kind="primary" disabled={busy || !f.v.note.trim()} onClick={() => run(() => api.post(`/admin/inbounds/${cur!.inbound.id}/qc-resolve`, { action: f.v.action, note: f.v.note.trim() }), '已处理').then((x) => { if (x) { setCur(undefined); reload(); } })}>确定</Btn></>}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 12 }}>
          {Object.entries(QC_ACTION).map(([k, [l, d]]) => (
            <label key={k} className="check" style={{ alignItems: 'flex-start' }}><input type="radio" name="qc-action" checked={f.v.action === k} onChange={() => f.setV((s) => ({ ...s, action: k }))} />
              <span><b>{l}</b><div className="small muted">{d}</div></span></label>
          ))}
        </div>
        <Field label="说明（必填，如：已和客户确认）"><TextArea {...f.bind('note')} /></Field>
      </Modal>
    </Card>
  );
}
