import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, qs } from '../api';
import { useAuth } from '../auth';
import { day, monthJst, pct, todayJst, yen } from '../format';
import { Btn, Card, ErrorBox, Field, FormGrid, Input, Modal, Note, num, Page, Select, Stat, str, Table, Tabs, Tag, useAction, useForm, useLoad } from '../ui';

interface ProfitRow { key: string; label: string; orders: number; items: number; revenue: number; refunds: number; cost: number; taxRefund: number; commission: number; grossProfit: number; margin: number | null }
interface Profit { rows: ProfitRow[]; total: ProfitRow }
interface Aging {
  today: string;
  rows: {
    customerId: number; customerName: string; ownerName: string | null; creditLimit: number; creditUsage: number | null;
    inProgress: number; unbilled: number; draft: number; d0_30: number; d31_60: number; d61_90: number; d90: number; total: number; oldestDays: number | null;
    statements: { id: number; settlementNo: string; outstanding: number; days: number; periodTo: string }[];
  }[];
  total: Aging['rows'][number] | null;
}
interface Period {
  period: string; pending: number; ready: number; filed: number; rejected: number; filedAt: string | null; refundedAt: string | null;
  received: number; diff: number | null; receipts: { id: number; amount: number; receivedAt: string; reference: string | null }[];
}
type TabKey = 'profit' | 'aging' | 'tax';

const GROUPS: [string, string][] = [['month', '按月'], ['brand', '按品牌'], ['customer', '按客户'], ['buyer', '按买手'], ['channel', '按采购渠道']];

/** 客户端生成 CSV（Excel 可直接打开） */
function saveCsv(name: string, header: string[], rows: (string | number | null)[][]) {
  const esc = (v: string | number | null) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const blob = new Blob(['﻿' + [header, ...rows].map((r) => r.map(esc).join(',')).join('\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); URL.revokeObjectURL(a.href);
}

export function Reports() {
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const items: [TabKey, string][] = [
    ...(can('finance') ? [['profit', '利润'] as [TabKey, string]] : []),
    ['aging', '应收账龄'],
    ...(can('finance') ? [['tax', '退税到账'] as [TabKey, string]] : []),
  ];
  const tab = (params.get('tab') as TabKey) ?? items[0][0];
  return (
    <Page title="财务报表" sub="利润按采购凭证的购买日计入当期；应收账龄只统计同行授信；退税按申报期登记税务署的到账金额。">
      <Tabs value={tab} onChange={(t) => setParams({ tab: t })} items={items} />
      {tab === 'profit' && <ProfitTab />}
      {tab === 'aging' && <AgingTab />}
      {tab === 'tax' && <TaxTab />}
    </Page>
  );
}

function ProfitTab() {
  const [q, setQ] = useState({ from: `${monthJst()}-01`, to: todayJst(), group: 'month' });
  const { data, error } = useLoad(() => api.get<Profit>(`/admin/reports/profit${qs(q)}`), [q.from, q.to, q.group]);
  const t = data?.total;
  const label = GROUPS.find(([k]) => k === q.group)![1].replace('按', '');
  const csv = () => data && saveCsv(`profit-${q.group}-${q.from}_${q.to}.csv`,
    [label, '订单数', '件数', '售价', '售后退款', '采购实付', '退税', '买手佣金', '毛利', '毛利率'],
    [...data.rows, data.total].map((r) => [r.label, r.orders, r.items, r.revenue, r.refunds, r.cost, r.taxRefund, r.commission, r.grossProfit, r.margin === null ? '' : pct(r.margin)]));
  return (
    <>
      <Card>
        <div className="row-gap" style={{ alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <Field label="开始"><Input type="date" value={q.from} onChange={(e) => setQ({ ...q, from: e.target.value })} /></Field>
          <Field label="结束"><Input type="date" value={q.to} onChange={(e) => setQ({ ...q, to: e.target.value })} /></Field>
          <Field label="汇总方式"><Select value={q.group} onChange={(e) => setQ({ ...q, group: e.target.value })} options={GROUPS} /></Field>
          <Btn onClick={csv} disabled={!data?.rows.length}>导出 CSV</Btn>
        </div>
      </Card>
      <ErrorBox error={error} />
      <section className="stats">
        <Stat label="售价（扣售后退款）" value={t ? yen(t.revenue - t.refunds) : '—'} sub={t && `${t.orders} 单 · ${t.items} 件`} />
        <Stat label="采购实付" value={t ? yen(t.cost) : '—'} />
        <Stat label="退税" value={t ? yen(t.taxRefund) : '—'} tone="green" />
        <Stat label="毛利" value={t ? yen(t.grossProfit) : '—'} tone={t && t.grossProfit < 0 ? 'red' : undefined} sub={t && `毛利率 ${pct(t.margin)} · 已扣佣金 ${yen(t.commission)}`} />
      </section>
      <Card>
        <Table<ProfitRow> rows={data?.rows} rowKey={(r) => r.key} empty="该期间没有已核验的采购" cols={[
          { title: label, render: (r) => r.label },
          { title: '订单 / 件', align: 'right', render: (r) => `${r.orders} / ${r.items}` },
          { title: '售价', align: 'right', render: (r) => yen(r.revenue) },
          { title: '售后退款', align: 'right', render: (r) => (r.refunds ? yen(-r.refunds) : '—') },
          { title: '采购实付', align: 'right', render: (r) => yen(r.cost) },
          { title: '退税', align: 'right', render: (r) => yen(r.taxRefund) },
          { title: '佣金', align: 'right', render: (r) => yen(r.commission) },
          { title: '毛利', align: 'right', render: (r) => <b style={{ color: r.grossProfit < 0 ? 'var(--red)' : undefined }}>{yen(r.grossProfit)}</b> },
          { title: '毛利率', align: 'right', render: (r) => (r.margin !== null && r.margin < 0.05 ? <Tag tone="red">{pct(r.margin)}</Tag> : pct(r.margin)) },
        ]} />
        <p className="small muted" style={{ margin: '10px 0 0' }}>毛利 = 售价 − 售后退款 − 采购实付（含税）+ 退税 − 买手佣金。物流成本、汇兑损益、整单售后补偿未计入。退税台账已作废的（退回门店、退货）不计退税。</p>
      </Card>
    </>
  );
}

function AgingTab() {
  const { data, error } = useLoad(() => api.get<Aging>('/admin/reports/ar-aging'));
  const t = data?.total;
  return (
    <>
      <ErrorBox error={error} />
      <section className="stats">
        <Stat label="同行应收合计" value={t ? yen(t.total) : '—'} />
        <Stat label="未出账" value={t ? yen(t.inProgress + t.unbilled + t.draft) : '—'} sub={t && `采购中 ${yen(t.inProgress)} · 已发货 ${yen(t.unbilled)} · 草稿 ${yen(t.draft)}`} />
        <Stat label="已出账 0–30 天" value={t ? yen(t.d0_30) : '—'} />
        <Stat label="超过 30 天" value={t ? yen(t.d31_60 + t.d61_90 + t.d90) : '—'} tone="red" sub={t && `60 天以上 ${yen(t.d61_90 + t.d90)}`} />
      </section>
      <Card>
        <Table rows={data?.rows} rowKey={(r) => r.customerId} empty="没有未收的同行应收" cols={[
          { title: '客户', render: (r) => <><Link to={`/customers/${r.customerId}`}>{r.customerName}</Link><div className="small muted">{r.ownerName ?? '公共池'}</div></> },
          { title: '采购中', align: 'right', render: (r) => (r.inProgress ? yen(r.inProgress) : '—') },
          { title: '已发货未出账', align: 'right', render: (r) => (r.unbilled + r.draft ? yen(r.unbilled + r.draft) : '—') },
          { title: '0–30 天', align: 'right', render: (r) => (r.d0_30 ? yen(r.d0_30) : '—') },
          { title: '31–60 天', align: 'right', render: (r) => (r.d31_60 ? <span style={{ color: 'var(--amber)' }}>{yen(r.d31_60)}</span> : '—') },
          { title: '61–90 天', align: 'right', render: (r) => (r.d61_90 ? <b style={{ color: 'var(--red)' }}>{yen(r.d61_90)}</b> : '—') },
          { title: '90 天以上', align: 'right', render: (r) => (r.d90 ? <b style={{ color: 'var(--red)' }}>{yen(r.d90)}</b> : '—') },
          { title: '合计', align: 'right', render: (r) => <b>{yen(r.total)}</b> },
          { title: '授信占用', align: 'right', render: (r) => (r.creditUsage === null ? '—' : r.creditUsage >= 0.9 ? <Tag tone="red">{pct(r.creditUsage, 0)}</Tag> : pct(r.creditUsage, 0)) },
          { title: '对账单', render: (r) => r.statements.map((s) => <div key={s.id} className="small"><Link to={`/settlements/${s.id}`}>{s.settlementNo}</Link> {yen(s.outstanding)} · {s.days} 天</div>) },
        ]} />
        <p className="small muted" style={{ margin: '10px 0 0' }}>账龄从对账单的账期结束日算起。同行付款期限（❓待定）确定后，超期的会在工作台提醒并可停止授信下单。</p>
      </Card>
    </>
  );
}

function TaxTab() {
  const { data, error, reload } = useLoad(() => api.get<Period[]>('/admin/tax-ledger/periods'));
  const [cur, setCur] = useState<Period>();
  const { run, busy } = useAction();
  const f = useForm({ amount: '', receivedAt: todayJst(), reference: '', note: '' });
  const open = (p: Period) => { f.setV({ amount: String(p.filed - p.received), receivedAt: todayJst(), reference: '', note: '' }); setCur(p); };
  return (
    <Card>
      <ErrorBox error={error} />
      <Table<Period> rows={data} rowKey={(p) => p.period} empty="还没有出口记录" cols={[
        { title: '申报期', render: (p) => <Link to={`/tax?period=${p.period}`}>{p.period}</Link> },
        { title: '单据齐全未申报', align: 'right', render: (p) => (p.ready ? yen(p.ready) : '—') },
        { title: '已申报', align: 'right', render: (p) => (p.filed ? <>{yen(p.filed)}<div className="small muted">{p.filedAt && day(p.filedAt)}</div></> : '—') },
        { title: '已到账', align: 'right', render: (p) => (p.received ? <>{yen(p.received)}<div className="small muted">{p.receipts.map((r) => `${day(r.receivedAt)}${r.reference ? ` ${r.reference}` : ''}`).join('；')}</div></> : '—') },
        { title: '差额', align: 'right', render: (p) => (p.diff === null ? '—' : p.diff === 0 ? <Tag tone="green">一致</Tag> : <Tag tone="red">{p.diff > 0 ? '+' : ''}{yen(p.diff)}</Tag>) },
        { title: '作废', align: 'right', render: (p) => (p.rejected ? yen(p.rejected) : '—') },
        { title: '操作', render: (p) => (p.filed > 0 ? <Btn className="btn-sm" onClick={() => open(p)}>登记到账</Btn> : <span className="small muted">申报后可登记</span>) },
      ]} />
      <Modal title={`登记退税到账：${cur?.period ?? ''}`} open={!!cur} onClose={() => setCur(undefined)} footer={<>
        <Btn onClick={() => setCur(undefined)}>取消</Btn>
        <Btn kind="primary" disabled={busy || !num(f.v.amount)} onClick={() => run(() => api.post('/admin/tax-ledger/refund-receipts', {
          period: cur!.period, amount: num(f.v.amount), receivedAt: f.v.receivedAt, reference: str(f.v.reference), note: str(f.v.note),
        }), '已登记，该期台账标记为已到账').then((x) => { if (x) { setCur(undefined); reload(); } })}>确定</Btn>
      </>}>
        {cur && <Note>本期已申报 {yen(cur.filed)}{cur.received ? `，已登记到账 ${yen(cur.received)}` : ''}。金额不一致时登记实际到账数，差额会显示在列表里，交税理士核对。</Note>}
        <FormGrid>
          <Field label="到账金额（日元）"><Input type="number" min={1} {...f.bind('amount')} /></Field>
          <Field label="到账日"><Input type="date" {...f.bind('receivedAt')} /></Field>
          <Field label="银行流水 / 通知书编号"><Input {...f.bind('reference')} /></Field>
          <Field label="备注" wide><Input {...f.bind('note')} /></Field>
        </FormGrid>
      </Modal>
    </Card>
  );
}
