/** 通用界面组件：页面框架、卡片、表格、标签、按钮、表单、弹窗、提示 */
import {
  ButtonHTMLAttributes, createContext, DependencyList, InputHTMLAttributes, ReactNode, SelectHTMLAttributes,
  TextareaHTMLAttributes, useCallback, useContext, useEffect, useRef, useState,
} from 'react';
import { Link } from 'react-router-dom';
import { ApiError } from './api';
import { Tone } from './format';

// ---------- 数据加载 ----------

export function useLoad<T>(fn: () => Promise<T>, deps: DependencyList = []) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(true);
  const seq = useRef(0);
  const reload = useCallback(() => {
    const n = ++seq.current;
    setLoading(true);
    return fn().then((d) => { if (n === seq.current) { setData(d); setError(undefined); } })
      .catch((e: Error) => { if (n === seq.current) setError(e.message); })
      .finally(() => { if (n === seq.current) setLoading(false); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => { reload(); }, [reload]);
  return { data, error, loading, reload, setData };
}

// ---------- 提示 ----------

type Toast = { id: number; text: string; tone: 'ok' | 'err' };
const ToastCtx = createContext<(text: string, tone?: 'ok' | 'err') => void>(() => {});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [list, setList] = useState<Toast[]>([]);
  const push = useCallback((text: string, tone: 'ok' | 'err' = 'ok') => {
    const id = Date.now() + Math.random();
    setList((l) => [...l, { id, text, tone }]);
    setTimeout(() => setList((l) => l.filter((t) => t.id !== id)), tone === 'err' ? 6000 : 3000);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {list.map((t) => <div key={t.id} className={`toast toast-${t.tone}`}>{t.text}</div>)}
      </div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);

/** 执行一个操作：出错时提示错误信息，成功时可提示一句话；返回是否成功 */
export function useAction() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const run = useCallback(async <T,>(fn: () => Promise<T>, ok?: string): Promise<T | undefined> => {
    setBusy(true);
    try {
      const r = await fn();
      if (ok) toast(ok);
      return r;
    } catch (e) {
      toast(e instanceof ApiError || e instanceof Error ? e.message : '操作失败', 'err');
      return undefined;
    } finally {
      setBusy(false);
    }
  }, [toast]);
  return { run, busy };
}

// ---------- 布局 ----------

export function Page({ title, sub, crumbs, actions, children }: {
  title: ReactNode; sub?: ReactNode; crumbs?: { to: string; label: string }[]; actions?: ReactNode; children: ReactNode;
}) {
  return (
    <div className="page">
      <header className="page-head">
        <div>
          {crumbs && (
            <div className="muted crumbs">
              {crumbs.map((c) => <span key={c.to}><Link to={c.to}>{c.label}</Link> / </span>)}
            </div>
          )}
          <h1>{title}</h1>
          {sub && <p className="page-sub">{sub}</p>}
        </div>
        {actions && <div className="row-gap">{actions}</div>}
      </header>
      {children}
    </div>
  );
}

export function Card({ title, extra, children, className = '', pad = true }: {
  title?: ReactNode; extra?: ReactNode; children: ReactNode; className?: string; pad?: boolean;
}) {
  return (
    <section className={`card ${pad ? '' : 'card-flush'} ${className}`}>
      {(title || extra) && <div className="card-head"><h2>{title}</h2>{extra}</div>}
      {children}
    </section>
  );
}

export function Stat({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: ReactNode; tone?: Tone }) {
  return (
    <div className="card stat">
      <div className="stat-label">{label}</div>
      <div className={`stat-value ${tone ? `t-${tone}` : ''}`}>{value}</div>
      {sub && <div className="muted small">{sub}</div>}
    </div>
  );
}

export const Tag = ({ tone = 'gray', children }: { tone?: Tone; children: ReactNode }) => <span className={`tag tag-${tone}`}>{children}</span>;

export function StatusTag({ map, value }: { map: Record<string, [string, Tone]>; value: string }) {
  const [label, tone] = map[value] ?? [value, 'gray' as Tone];
  return <Tag tone={tone}>{label}</Tag>;
}

export function KV({ items, cols = 2 }: { items: [ReactNode, ReactNode][]; cols?: number }) {
  return (
    <div className="kv" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
      {items.map(([k, v], i) => <div key={i}><div className="muted small">{k}</div><div className="kv-v">{v}</div></div>)}
    </div>
  );
}

export function Tabs<T extends string>({ value, onChange, items }: { value: T; onChange(v: T): void; items: [T, ReactNode][] }) {
  return (
    <div className="tabs" role="tablist">
      {items.map(([k, label]) => (
        <button key={k} type="button" role="tab" aria-selected={value === k} className={value === k ? 'tab on' : 'tab'} onClick={() => onChange(k)}>{label}</button>
      ))}
    </div>
  );
}

// ---------- 商品图 ----------

/** 商品缩略图：外链图片不带来源页，加载失败时显示占位 */
export function Thumb({ src, size = 44, alt = '' }: { src?: string | null; size?: number; alt?: string }) {
  const [bad, setBad] = useState(false);
  useEffect(() => setBad(false), [src]);
  const style = { width: size, height: size };
  if (!src || bad) return <span className="thumb thumb-empty" style={style} aria-hidden="true">无图</span>;
  return <img className="thumb" style={style} src={src} alt={alt} loading="lazy" referrerPolicy="no-referrer" onError={() => setBad(true)} />;
}

/** 分页 */
export function Pager({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage(p: number): void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="pager">
      <span className="muted">共 {total} 条 · 第 {page} / {pages} 页</span>
      <Btn className="btn-sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>上一页</Btn>
      <Btn className="btn-sm" disabled={page >= pages} onClick={() => onPage(page + 1)}>下一页</Btn>
    </div>
  );
}

// ---------- 表格 ----------

export interface Col<T> { title: ReactNode; render: (r: T) => ReactNode; align?: 'right'; width?: number }

export function Table<T>({ rows, cols, empty = '暂无数据', rowKey, onRow, rowClass }: {
  rows: T[] | undefined; cols: Col<T>[]; empty?: ReactNode; rowKey: (r: T) => string | number;
  onRow?: (r: T) => void; rowClass?: (r: T) => string | undefined;
}) {
  return (
    <div className="tbl-wrap">
      <table className="tbl">
        <thead><tr>{cols.map((c, i) => <th key={i} className={c.align === 'right' ? 'r' : ''} style={c.width ? { width: c.width } : undefined}>{c.title}</th>)}</tr></thead>
        <tbody>
          {rows === undefined && <tr><td colSpan={cols.length} className="muted center">加载中…</td></tr>}
          {rows?.length === 0 && <tr><td colSpan={cols.length} className="muted center">{empty}</td></tr>}
          {rows?.map((r) => (
            <tr key={rowKey(r)} onClick={onRow ? () => onRow(r) : undefined} className={[onRow ? 'clickable' : '', rowClass?.(r) ?? ''].join(' ')}>
              {cols.map((c, i) => <td key={i} className={c.align === 'right' ? 'r' : ''}>{c.render(r)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export const ErrorBox = ({ error }: { error?: string }) => (error ? <div className="alert alert-err">{error}</div> : null);
export const Note = ({ children, tone = 'info' }: { children: ReactNode; tone?: 'info' | 'warn' | 'err' }) => <div className={`alert alert-${tone}`}>{children}</div>;

// ---------- 按钮与表单 ----------

export function Btn({ kind = 'default', className = '', ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { kind?: 'primary' | 'default' | 'danger' | 'link' }) {
  return <button type="button" className={`btn btn-${kind} ${className}`} {...p} />;
}

export function Field({ label, hint, children, wide }: { label: ReactNode; hint?: ReactNode; children: ReactNode; wide?: boolean }) {
  return (
    <label className={`field ${wide ? 'field-wide' : ''}`}>
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="muted small">{hint}</span>}
    </label>
  );
}
export const Input = (p: InputHTMLAttributes<HTMLInputElement>) => <input className="input" {...p} />;
export const TextArea = (p: TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea className="input" rows={3} {...p} />;
export function Select({ options, placeholder, ...p }: SelectHTMLAttributes<HTMLSelectElement> & { options: [string | number, string][]; placeholder?: string }) {
  return (
    <select className="input" {...p}>
      {placeholder !== undefined && <option value="">{placeholder}</option>}
      {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select>
  );
}
export const FormGrid = ({ children }: { children: ReactNode }) => <div className="form-grid">{children}</div>;

/** 简单表单状态：值都存成字符串，提交时再转换 */
export function useForm<T extends Record<string, string | boolean>>(initial: T) {
  const [v, setV] = useState<T>(initial);
  const bind = (k: keyof T) => ({
    value: String(v[k] ?? ''),
    onChange: (e: { target: { value: string } }) => setV((s) => ({ ...s, [k]: e.target.value })),
  });
  const check = (k: keyof T) => ({
    checked: Boolean(v[k]),
    onChange: (e: { target: { checked: boolean } }) => setV((s) => ({ ...s, [k]: e.target.checked })),
  });
  return { v, setV, bind, check, reset: () => setV(initial) };
}
/** 表单值转换：空字符串 → undefined */
export const num = (s: string | boolean | undefined) => (s === '' || s === undefined || typeof s === 'boolean' ? undefined : Number(s));
export const str = (s: string | boolean | undefined) => (s === '' || s === undefined || typeof s === 'boolean' ? undefined : s.trim());

// ---------- 弹窗 ----------

export function Modal({ title, open, onClose, children, footer, width = 520 }: {
  title: ReactNode; open: boolean; onClose(): void; children: ReactNode; footer?: ReactNode; width?: number;
}) {
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="modal-mask" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : undefined} style={{ maxWidth: width }}>
        <div className="modal-head"><h2>{title}</h2><button type="button" className="x" aria-label="关闭" onClick={onClose}>×</button></div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

/** 只需一个原因 / 备注的操作（取消、驳回、关闭……） */
export function ReasonModal({ title, label = '原因', open, onClose, onSubmit, danger, required = true }: {
  title: string; label?: string; open: boolean; onClose(): void; onSubmit(reason: string): Promise<unknown>; danger?: boolean; required?: boolean;
}) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) setText(''); }, [open]);
  const submit = async () => { setBusy(true); try { await onSubmit(text.trim()); } finally { setBusy(false); } };
  return (
    <Modal title={title} open={open} onClose={onClose} footer={<>
      <Btn onClick={onClose}>取消</Btn>
      <Btn kind={danger ? 'danger' : 'primary'} disabled={busy || (required && !text.trim())} onClick={submit}>确定</Btn>
    </>}>
      <Field label={label}><TextArea autoFocus value={text} onChange={(e) => setText(e.target.value)} /></Field>
    </Modal>
  );
}
