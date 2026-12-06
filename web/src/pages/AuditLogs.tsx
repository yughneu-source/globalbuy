import { useState } from 'react';
import { api, qs } from '../api';
import { dt } from '../format';
import { Btn, Card, ErrorBox, Field, Input, Page, Pager, Select, Table, Tag, useLoad } from '../ui';

interface Log { id: number; actorType: string; actorId: number | null; actorName: string | null; entity: string; entityId: number; action: string; detail: unknown; createdAt: string }

/** 常见对象 / 动作的中文名；没有的直接显示原文 */
const ENTITY: Record<string, string> = {
  order: '订单', order_item: '订单商品', task: '买手任务', purchase_record: '采购凭证', inbound: '入库', shipment: '发货单', tax_period: '退税申报期',
  settlement: '结算单', customer: '客户', credit_request: '授信申请', admin_user: '员工账号', portal_user: '商城账号', buyer: '买手',
  after_sale: '售后单', refund: '退款单', setting: '系统参数', demand: '需求单', product: '商品', price_rule: '报价规则',
};
const ACTION: Record<string, string> = {
  created: '创建', updated: '修改', approved: '批准', rejected: '驳回', cancelled: '取消', login: '登录', locked: '锁定', password_changed: '改密码',
  filed: '申报', refund_received: '退税到账', reset: '恢复默认', confirmed: '确认', paid: '付款', verified: '核验',
};
const ACTOR: Record<string, string> = { admin: '员工', buyer: '买手', customer: '商城客户', system: '系统' };

const detailText = (d: unknown) => {
  if (d === null || d === undefined) return '';
  const s = JSON.stringify(d);
  return s.length > 160 ? `${s.slice(0, 160)}…` : s;
};

export function AuditLogs() {
  const [f, setF] = useState({ entity: '', entityId: '', action: '', from: '', to: '' });
  const [q, setQ] = useState({ ...f, page: 1 });
  const { data: facets } = useLoad(() => api.get<{ entities: string[]; actions: Record<string, string[]> }>('/admin/audit-logs/facets'));
  const { data, error } = useLoad(() => api.get<{ total: number; page: number; pageSize: number; rows: Log[] }>(`/admin/audit-logs${qs({ ...q, from: q.from && q.to ? q.from : '', to: q.from && q.to ? q.to : '' })}`), [JSON.stringify(q)]);
  const actions = f.entity ? facets?.actions[f.entity] ?? [] : [];
  return (
    <Page title="操作日志" sub="谁在什么时候对哪条数据做了什么。日志只增不改，不能删除。">
      <Card>
        <div className="row-gap" style={{ alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <Field label="对象"><Select value={f.entity} onChange={(e) => setF({ ...f, entity: e.target.value, action: '' })} placeholder="全部"
            options={(facets?.entities ?? []).map((e) => [e, ENTITY[e] ?? e])} /></Field>
          <Field label="编号 ID"><Input value={f.entityId} onChange={(e) => setF({ ...f, entityId: e.target.value.replace(/\D/g, '') })} style={{ width: 100 }} /></Field>
          <Field label="动作"><Select value={f.action} onChange={(e) => setF({ ...f, action: e.target.value })} placeholder="全部" options={actions.map((a) => [a, ACTION[a] ?? a])} /></Field>
          <Field label="从"><Input type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></Field>
          <Field label="到"><Input type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></Field>
          <Btn kind="primary" onClick={() => setQ({ ...f, page: 1 })}>查询</Btn>
        </div>
      </Card>
      <Card>
        <ErrorBox error={error} />
        <Table<Log> rows={data?.rows} rowKey={(r) => r.id} empty="没有记录" cols={[
          { title: '时间', render: (r) => dt(r.createdAt) },
          { title: '操作人', render: (r) => <>{r.actorName ?? (r.actorId ? `#${r.actorId}` : '')} <Tag>{ACTOR[r.actorType] ?? r.actorType}</Tag></> },
          { title: '对象', render: (r) => `${ENTITY[r.entity] ?? r.entity}${r.entityId ? ` #${r.entityId}` : ''}` },
          { title: '动作', render: (r) => ACTION[r.action] ?? r.action },
          { title: '内容', render: (r) => <code className="small" style={{ whiteSpace: 'normal', wordBreak: 'break-all' }}>{detailText(r.detail)}</code> },
        ]} />
        {data && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => setQ({ ...q, page: p })} />}
      </Card>
    </Page>
  );
}
