import { Link } from 'react-router-dom';
import { api } from '../api';
import { DEMAND_STATUS, dt, ORDER_STATUS, PAY_MODE, todayJst, yen } from '../format';
import { Btn, Card, ErrorBox, Input, Select, StatusTag, Tag, TextArea, useAction, useForm, useLoad } from '../ui';
import { AFTER_SALE_STATUS, AFTER_SALE_TYPE } from './AfterSales';

export const FOLLOWUP_CHANNEL: Record<string, string> = { phone: '电话', wechat: '微信', line: 'LINE', email: '邮件', visit: '拜访', other: '其他' };

type Item =
  | { kind: 'followup'; id: number; at: string; channel: string; content: string; nextAt: string | null; doneAt: string | null; by: string | null }
  | { kind: 'order'; id: number; at: string; no: string; status: string; amount: number; payMode: string }
  | { kind: 'demand'; id: number; at: string; no: string; status: string; description: string }
  | { kind: 'after_sale'; id: number; at: string; no: string; status: string; type: string; description: string };

/** 客户详情里的"跟进记录"：新增跟进 + 时间线（跟进、需求单、订单、售后） */
export function CustomerTimeline({ customerId }: { customerId: number }) {
  const { data, error, reload } = useLoad(() => api.get<Item[]>(`/admin/customers/${customerId}/timeline`), [customerId]);
  const { run, busy } = useAction();
  const f = useForm({ channel: 'wechat', content: '', nextAt: '' });
  const add = () => run(() => api.post(`/admin/customers/${customerId}/followups`, {
    channel: f.v.channel, content: f.v.content.trim(), nextAt: f.v.nextAt || undefined,
  }), '已记录').then((x) => { if (x) { f.reset(); reload(); } });
  const done = (id: number) => run(() => api.post(`/admin/followups/${id}/done`), '已完成').then((x) => x && reload());
  const today = todayJst();
  return (
    <Card title="跟进记录">
      <div className="row-gap" style={{ alignItems: 'flex-start', flexWrap: 'wrap', marginBottom: 14 }}>
        <Select aria-label="沟通方式" {...f.bind('channel')} options={Object.entries(FOLLOWUP_CHANNEL)} style={{ width: 'auto' }} />
        <div style={{ flex: 1, minWidth: 260 }}><TextArea aria-label="沟通内容" rows={2} {...f.bind('content')} placeholder="沟通要点：客户要什么、报了什么价、答应了什么" /></div>
        <label className="small muted" style={{ display: 'grid', gap: 4 }}>下次跟进<Input type="date" aria-label="下次跟进" min={today} {...f.bind('nextAt')} /></label>
        <Btn kind="primary" disabled={busy || !f.v.content.trim()} onClick={add}>记录</Btn>
      </div>
      <ErrorBox error={error} />
      {data && !data.length && <p className="muted">还没有记录</p>}
      <div className="timeline">
        {data?.map((it) => (
          <div key={`${it.kind}-${it.id}`} className="line-row" style={{ alignItems: 'flex-start', gap: 12, padding: '8px 0' }}>
            <span className="small muted" style={{ width: 120, flex: 'none' }}>{dt(it.at)}</span>
            <div style={{ flex: 1, whiteSpace: 'pre-wrap' }}>
              {it.kind === 'followup' && <>
                <Tag tone="blue">{FOLLOWUP_CHANNEL[it.channel] ?? it.channel}</Tag> {it.content}
                <div className="small muted">
                  {it.by ?? ''}
                  {it.nextAt && <> · 下次跟进 {it.nextAt} {it.doneAt ? <Tag tone="green">已跟进</Tag> : it.nextAt <= today ? <Tag tone="red">到期</Tag> : null}</>}
                </div>
              </>}
              {it.kind === 'order' && <><Tag>订单</Tag> <Link to={`/orders/${it.id}`}>{it.no}</Link> {yen(it.amount)} · {PAY_MODE[it.payMode] ?? it.payMode} <StatusTag map={ORDER_STATUS} value={it.status} /></>}
              {it.kind === 'demand' && <><Tag>需求单</Tag> <Link to={`/demands/${it.id}`}>{it.no}</Link> {it.description} <StatusTag map={DEMAND_STATUS} value={it.status} /></>}
              {it.kind === 'after_sale' && <><Tag tone="amber">售后</Tag> {it.no} {AFTER_SALE_TYPE[it.type] ?? it.type}：{it.description} <StatusTag map={AFTER_SALE_STATUS} value={it.status} /></>}
            </div>
            {it.kind === 'followup' && it.nextAt && !it.doneAt && <Btn className="btn-sm" disabled={busy} onClick={() => done(it.id)}>已跟进</Btn>}
          </div>
        ))}
      </div>
    </Card>
  );
}
