import { useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { dt, pct, yen } from '../format';
import { Btn, Card, ErrorBox, Input, Note, Page, Tag, useAction, useLoad } from '../ui';

interface Setting {
  key: string; group: string; label: string; kind: 'rate' | 'factor' | 'int' | 'yen' | 'bool'; min?: number; max?: number; help: string;
  value: number | boolean; default: number | boolean; overridden: boolean; updatedAt: string | null; updatedBy: string | null;
}

const show = (s: Setting, v: number | boolean) =>
  s.kind === 'bool' ? (v ? '开' : '关') : s.kind === 'rate' ? pct(v as number) : s.kind === 'yen' ? yen(v as number) : s.kind === 'factor' ? `× ${v}` : String(v);
/** 比例在界面上按百分数输入 */
const toInput = (s: Setting, v: number | boolean) => (s.kind === 'rate' ? String(Math.round((v as number) * 10000) / 100) : String(v));
const fromInput = (s: Setting, t: string) => (s.kind === 'rate' ? Number(t) / 100 : Number(t));

export function Settings() {
  const { can } = useAuth();
  const edit = can('super_admin');
  const { data, error, reload } = useLoad(() => api.get<Setting[]>('/admin/settings'));
  const groups = [...new Set((data ?? []).map((s) => s.group))];
  return (
    <Page title="系统参数" sub="业务参数的默认值来自部署配置；在这里修改后立即生效，并记入操作日志。">
      <ErrorBox error={error} />
      {!edit && <Note>只有超级管理员可以修改。</Note>}
      {groups.map((g) => (
        <Card key={g} title={g}>
          {data!.filter((s) => s.group === g).map((s) => <Row key={s.key} s={s} edit={edit} onDone={reload} />)}
        </Card>
      ))}
    </Page>
  );
}

function Row({ s, edit, onDone }: { s: Setting; edit: boolean; onDone(): void }) {
  const [v, setV] = useState(toInput(s, s.value));
  const { run, busy } = useAction();
  const save = (value: number | boolean) => run(() => api.put(`/admin/settings/${s.key}`, { value }), `${s.label} 已保存`).then((x) => x && onDone());
  const reset = () => run(() => api.del(`/admin/settings/${s.key}`), `${s.label} 已恢复默认`).then((x) => { if (x) { setV(toInput(s, s.default)); onDone(); } });
  const unit = s.kind === 'rate' ? '%' : s.kind === 'yen' ? '日元' : '';
  return (
    <div className="line-row" style={{ alignItems: 'center', gap: 16, padding: '10px 0' }}>
      <div style={{ flex: 1 }}>
        <b>{s.label}</b> {s.overridden && <Tag tone="blue">已修改</Tag>}
        <div className="small muted">{s.help}。默认 {show(s, s.default)}{s.updatedAt && ` · ${s.updatedBy ?? ''} ${dt(s.updatedAt)} 修改`}</div>
      </div>
      {s.kind === 'bool' ? (
        edit ? <label className="check"><input type="checkbox" aria-label={s.label} checked={s.value as boolean} disabled={busy} onChange={(e) => save(e.target.checked)} />{s.value ? '开' : '关'}</label> : <b>{show(s, s.value)}</b>
      ) : edit ? (
        <div className="row-gap" style={{ alignItems: 'center' }}>
          <Input aria-label={s.label} type="number" step="any" value={v} onChange={(e) => setV(e.target.value)} style={{ width: 130 }} />
          <span className="small muted" style={{ width: 28 }}>{unit}</span>
          <Btn className="btn-sm" kind="primary" disabled={busy || v === '' || v === toInput(s, s.value)} onClick={() => save(fromInput(s, v))}>保存</Btn>
        </div>
      ) : <b>{show(s, s.value)}</b>}
      {edit && <Btn className="btn-sm" kind="link" disabled={busy || !s.overridden} onClick={reset}>恢复默认</Btn>}
    </div>
  );
}
