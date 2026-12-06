import { useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { dt, RECEIPT_FLAG, yen } from '../format';
import { Btn, Card, ErrorBox, Page, ReasonModal, Table, Tag, useAction, useLoad } from '../ui';

interface Row {
  record: {
    id: number; orderItemId: number; taskId: number | null; storeName: string; paidAmount: number; consumptionTax: number;
    registeredBy: number | null; invoiceRegNo: string | null; receiptImages: string[] | null; flags: string[] | null; purchasedAt: string;
  };
  registeredByName: string | null; taskNo: string | null; budget: number | null; description: string;
}

/** 凭证核验：对比小票金额、税额（实付 × 10/110）、登记号、预算 */
export function Receipts() {
  const { data, error, reload } = useLoad(() => api.get<Row[]>('/admin/purchase-records/pending'));
  const { me } = useAuth();
  const { run, busy } = useAction();
  const [rejecting, setRejecting] = useState<Row>();
  const approve = (r: Row) => run(() => api.post(`/admin/purchase-records/${r.record.id}/verify`, { approve: true }), '核验通过').then((x) => x && reload());

  return (
    <Page title="凭证核验" sub="核验通过后商品计为已买到，凭证进入退税台账；登记号无效的凭证不能通过，需驳回补正。员工登记的凭证必须由登记人以外的同事核验。">
      <Card>
        <ErrorBox error={error} />
        <Table<Row>
          rows={data}
          rowKey={(r) => r.record.id}
          empty="没有待核验的凭证"
          rowClass={(r) => (r.record.flags?.includes('invalid_invoice_reg_no') ? 'bad' : r.record.flags?.length ? 'warn' : undefined)}
          cols={[
            { title: '任务', render: (r) => r.taskNo ?? <><Tag tone="purple">员工登记</Tag>{r.registeredByName && <div className="small muted">{r.registeredByName}</div>}</> },
            { title: '商品', render: (r) => <span style={{ whiteSpace: 'normal', display: 'block', maxWidth: 260 }}>{r.description}</span> },
            { title: '店铺', render: (r) => r.record.storeName },
            { title: '购买时间', render: (r) => dt(r.record.purchasedAt) },
            { title: '实付（含税）', align: 'right', render: (r) => <>{yen(r.record.paidAmount)}{r.budget !== null && <div className={`small ${r.record.paidAmount > r.budget ? 'bad' : 'muted'}`}>预算 {yen(r.budget)}</div>}</> },
            { title: '消费税', align: 'right', render: (r) => { const exp = Math.round((r.record.paidAmount * 10) / 110); return <>{yen(r.record.consumptionTax)}{r.record.consumptionTax !== exp && <div className="small bad">应为 {yen(exp)}</div>}</>; } },
            { title: '登记号', render: (r) => r.record.invoiceRegNo ?? <span className="bad">无</span> },
            { title: '小票', render: (r) => (r.record.receiptImages?.length ? `${r.record.receiptImages.length} 张` : <span className="muted">未上传</span>) },
            { title: '检查', render: (r) => (r.record.flags?.length ? <div className="row-gap" style={{ gap: 4 }}>{r.record.flags.map((f) => <Tag key={f} tone={f === 'invalid_invoice_reg_no' ? 'red' : 'amber'}>{RECEIPT_FLAG[f] ?? f}</Tag>)}</div> : <Tag tone="green">一致</Tag>) },
            { title: '操作', render: (r) => (
              <div className="row-gap">
                {r.record.registeredBy === me?.id && !me?.roles.includes('super_admin')
                  ? <span className="small muted">本人登记，需同事核验</span>
                  : <Btn className="btn-sm" kind="primary" disabled={busy || !!r.record.flags?.includes('invalid_invoice_reg_no')} onClick={() => approve(r)}>通过</Btn>}
                <Btn className="btn-sm" kind="danger" onClick={() => setRejecting(r)}>驳回</Btn>
              </div>
            ) },
          ]}
        />
      </Card>
      <ReasonModal title="驳回凭证" label="驳回原因（买手会看到，需重新上传）" danger open={!!rejecting} onClose={() => setRejecting(undefined)}
        onSubmit={(note) => run(() => api.post(`/admin/purchase-records/${rejecting!.record.id}/verify`, { approve: false, note }), '已驳回').then((x) => { if (x) { setRejecting(undefined); reload(); } })} />
    </Page>
  );
}
