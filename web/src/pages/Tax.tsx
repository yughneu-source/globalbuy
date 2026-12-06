import { useState } from 'react';
import { api, download, qs } from '../api';
import { day, MISSING_DOC, monthJst, TAX_STATUS, todayJst, yen } from '../format';
import { Btn, Card, ErrorBox, Field, Input, Modal, Page, Select, Stat, StatusTag, Table, useAction, useLoad } from '../ui';

interface Row {
  id: number; status: string; period: string | null; taxAmount: number; missingDocs: string[] | null; purchaseRecordId: number;
  storeName: string; paidAmount: number; invoiceRegNo: string | null; purchasedAt: string; description: string; orderNo: string;
  barcode: string | null; shipmentNo: string | null; exportDeclarationNo: string | null; trackingNo: string | null; carrier: string | null; shippedAt: string | null;
}

/** 退税台账：申报期 = 出口月份（日本时间）；缺单据的不区分期间 */
export function Tax() {
  const [period, setPeriod] = useState(() => new URLSearchParams(location.search).get('period') ?? monthJst());
  const [status, setStatus] = useState('');
  const { data: summary, reload: reloadSummary } = useLoad(() => api.get<{ status: string; count: number; amount: number }[]>(`/admin/tax-ledger/summary${qs({ period })}`), [period]);
  // 缺单据的记录还没有申报期，按期间筛选时单独查
  const { data: rows, error, reload } = useLoad(() => api.get<Row[]>(`/admin/tax-ledger${qs({ period: status === 'pending_docs' ? undefined : period, status })}`), [period, status]);
  const { run, busy } = useAction();
  const [filing, setFiling] = useState(false);
  const [filedAt, setFiledAt] = useState(todayJst());
  const s = (k: string) => summary?.find((x) => x.status === k) ?? { count: 0, amount: 0 };

  return (
    <Page title="退税台账" sub="每件商品：已核验凭证 + 入库 + 出口许可书 + 运单号 四项齐全后自动变为可申报；申报期 = 出口月份"
      actions={<>
        <Input type="month" aria-label="申报期" value={period} onChange={(e) => e.target.value && setPeriod(e.target.value)} style={{ width: 'auto' }} />
        <Btn disabled={busy || !s('ready').count} onClick={() => run(() => download(`/admin/tax-ledger/export?period=${period}`, `tax-ledger-${period}.csv`))}>导出可申报明细（给税理士）</Btn>
        <Btn kind="primary" disabled={!s('ready').count} onClick={() => setFiling(true)}>标记已申报</Btn>
      </>}>
      <section className="stats">
        <Stat label={`${period} 可申报`} value={yen(s('ready').amount)} tone="blue" sub={`${s('ready').count} 件`} />
        <Stat label="缺单据（在途，不分期间）" value={yen(s('pending_docs').amount)} tone="amber" sub={`${s('pending_docs').count} 件`} />
        <Stat label={`${period} 已申报`} value={yen(s('filed').amount)} tone="green" sub={`${s('filed').count} 件`} />
        <Stat label={`${period} 已退税`} value={yen(s('refunded').amount)} sub={`${s('refunded').count} 件`} />
      </section>
      <Card title="明细" extra={<Select aria-label="状态" value={status} onChange={(e) => setStatus(e.target.value)} placeholder="当期全部" style={{ width: 'auto' }}
        options={Object.entries(TAX_STATUS).map(([k, [l]]) => [k, l])} />}>
        <ErrorBox error={error} />
        <Table<Row>
          rows={rows}
          rowKey={(r) => r.id}
          rowClass={(r) => (r.status === 'pending_docs' ? 'warn' : undefined)}
          cols={[
            { title: '状态', render: (r) => <StatusTag map={TAX_STATUS} value={r.status} /> },
            { title: '订单', render: (r) => r.orderNo },
            { title: '商品', render: (r) => <span style={{ whiteSpace: 'normal', display: 'block', maxWidth: 240 }}>{r.description}</span> },
            { title: '购买店铺', render: (r) => r.storeName },
            { title: '购买日', render: (r) => day(r.purchasedAt) },
            { title: '实付', align: 'right', render: (r) => yen(r.paidAmount) },
            { title: '消费税', align: 'right', render: (r) => yen(r.taxAmount) },
            { title: '登记号', render: (r) => r.invoiceRegNo ?? '—' },
            { title: '出口', render: (r) => (r.shipmentNo ? <>{r.shipmentNo}<div className="muted small">{day(r.shippedAt)}</div></> : '—') },
            { title: '缺', render: (r) => (r.missingDocs?.length ? <span className="wait">{r.missingDocs.map((m) => MISSING_DOC[m] ?? m).join('、')}</span> : <span className="ok">齐全</span>) },
          ]}
        />
      </Card>
      <Modal title={`标记 ${period} 已申报`} open={filing} onClose={() => setFiling(false)} footer={<>
        <Btn onClick={() => setFiling(false)}>取消</Btn>
        <Btn kind="primary" disabled={busy} onClick={() => run(() => api.post<{ count: number; totalTax: number }>('/admin/tax-ledger/file', { period, filedAt }))
          .then((r) => { if (r) { setFiling(false); reload(); reloadSummary(); } })}>确定</Btn>
      </>}>
        <p style={{ margin: 0 }}>将 {period} 的 {s('ready').count} 件可申报记录（消费税合计 {yen(s('ready').amount)}）标记为已申报。</p>
        <Field label="申报日期"><Input type="date" value={filedAt} onChange={(e) => setFiledAt(e.target.value)} /></Field>
      </Modal>
    </Page>
  );
}
