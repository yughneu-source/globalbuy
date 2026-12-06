import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, qs } from '../api';
import { useAuth } from '../auth';
import { dt, yen } from '../format';
import { Btn, Card, ErrorBox, Page, ReasonModal, Select, Table, Tag, useAction, useLoad } from '../ui';

export interface CreditRequest {
  id: number; customerId: number; customerName: string; currentLimit: number; requestedLimit: number; reason: string | null;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled'; requestedBy: number; requestedByName: string;
  decidedByName: string | null; decidedAt: string | null; decisionNote: string | null; createdAt: string; needsSuperAdmin: boolean;
}
export const CREDIT_STATUS: Record<string, [string, 'amber' | 'green' | 'red' | 'gray']> = {
  pending: ['待审批', 'amber'], approved: ['已生效', 'green'], rejected: ['已驳回', 'red'], cancelled: ['已撤回', 'gray'],
};

/** 授信审批：财务批 ≤ 审批线（默认 200 万日元）的申请，超过需超级管理员；申请人不能批自己的 */
export function CreditRequests() {
  const [status, setStatus] = useState('pending');
  const { data, error, reload } = useLoad(() => api.get<CreditRequest[]>(`/admin/credit-requests${qs({ status })}`), [status]);
  return (
    <Page title="授信审批" sub="调高授信额度需审批：新额度 200 万日元以内由财务批准，超过需超级管理员；申请人不能批自己的申请。调低额度直接生效。">
      <Card>
        <div className="filters" style={{ marginBottom: 12 }}>
          <Select aria-label="状态" value={status} onChange={(e) => setStatus(e.target.value)} placeholder="全部" options={Object.entries(CREDIT_STATUS).map(([k, [l]]) => [k, l])} />
        </div>
        <ErrorBox error={error} />
        <CreditTable rows={data} onChanged={reload} showCustomer />
      </Card>
    </Page>
  );
}

export function CreditTable({ rows, onChanged, showCustomer }: { rows?: CreditRequest[]; onChanged(): void; showCustomer?: boolean }) {
  const { me, can } = useAuth();
  const { run, busy } = useAction();
  const [rejecting, setRejecting] = useState<CreditRequest>();
  const superAdmin = !!me?.roles.includes('super_admin');
  const approve = (r: CreditRequest) => run(() => api.post(`/admin/credit-requests/${r.id}/decide`, { approve: true }), '已批准，额度已生效').then((x) => x && onChanged());
  const cancel = (r: CreditRequest) => run(() => api.post(`/admin/credit-requests/${r.id}/cancel`), '已撤回').then((x) => x && onChanged());
  const actions = (r: CreditRequest) => {
    if (r.status !== 'pending') return r.decisionNote ? <span className="small muted">{r.decisionNote}</span> : null;
    const mine = r.requestedBy === me?.id;
    const canDecide = can('finance') && (!mine || superAdmin) && (!r.needsSuperAdmin || superAdmin);
    return (
      <div className="row-gap">
        {canDecide && <Btn className="btn-sm" kind="primary" disabled={busy} onClick={() => approve(r)}>批准</Btn>}
        {canDecide && <Btn className="btn-sm" kind="danger" onClick={() => setRejecting(r)}>驳回</Btn>}
        {!canDecide && can('finance') && <span className="small muted">{mine ? '本人申请，需同事审批' : '需超级管理员审批'}</span>}
        {mine && <Btn className="btn-sm" disabled={busy} onClick={() => cancel(r)}>撤回</Btn>}
      </div>
    );
  };
  return (
    <>
      <Table<CreditRequest> rows={rows} rowKey={(r) => r.id} empty="没有授信申请" cols={[
        ...(showCustomer ? [{ title: '客户', render: (r: CreditRequest) => <Link to={`/customers/${r.customerId}`}>{r.customerName}</Link> }] : []),
        { title: '调整', align: 'right', render: (r) => <>{yen(r.currentLimit)} → <b>{yen(r.requestedLimit)}</b></> },
        { title: '审批级别', render: (r) => (r.requestedLimit < r.currentLimit ? <Tag>调低</Tag> : r.needsSuperAdmin ? <Tag tone="purple">超级管理员</Tag> : <Tag tone="blue">财务</Tag>) },
        { title: '理由', render: (r) => <span style={{ whiteSpace: 'normal' }}>{r.reason ?? '—'}</span> },
        { title: '申请人', render: (r) => <>{r.requestedByName}<div className="small muted">{dt(r.createdAt)}</div></> },
        { title: '状态', render: (r) => <><Tag tone={CREDIT_STATUS[r.status][1]}>{CREDIT_STATUS[r.status][0]}</Tag>{r.decidedByName && <div className="small muted">{r.decidedByName} · {dt(r.decidedAt)}</div>}</> },
        { title: '操作', render: actions },
      ]} />
      <ReasonModal title="驳回授信申请" label="驳回原因" danger open={!!rejecting} onClose={() => setRejecting(undefined)}
        onSubmit={(note) => run(() => api.post(`/admin/credit-requests/${rejecting!.id}/decide`, { approve: false, note }), '已驳回').then((x) => { if (x) { setRejecting(undefined); onChanged(); } })} />
    </>
  );
}
