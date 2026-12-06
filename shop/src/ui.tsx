/** 商城通用组件 */
import { ButtonHTMLAttributes, createContext, DependencyList, ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { factor, range, TAG, Tone, yen } from './format';
import { ProductCard as Card } from './types';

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
  return { data, error, loading, reload };
}

type Toast = { id: number; text: string; tone: 'ok' | 'err' };
const ToastCtx = createContext<(text: string, tone?: 'ok' | 'err') => void>(() => {});
export function ToastProvider({ children }: { children: ReactNode }) {
  const [list, setList] = useState<Toast[]>([]);
  const push = useCallback((text: string, tone: 'ok' | 'err' = 'ok') => {
    const id = Date.now() + Math.random();
    setList((l) => [...l, { id, text, tone }]);
    setTimeout(() => setList((l) => l.filter((t) => t.id !== id)), tone === 'err' ? 6000 : 2800);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">{list.map((t) => <div key={t.id} className={`toast toast-${t.tone}`}>{t.text}</div>)}</div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);

/** 执行一个操作：出错时提示；返回结果（失败为 undefined） */
export function useAction() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const run = useCallback(async <T,>(fn: () => Promise<T>, ok?: string): Promise<T | undefined> => {
    setBusy(true);
    try { const r = await fn(); if (ok) toast(ok); return r; }
    catch (e) { toast(e instanceof Error ? e.message : '操作失败', 'err'); return undefined; }
    finally { setBusy(false); }
  }, [toast]);
  return { run, busy };
}

export function Btn({ kind = 'default', className = '', ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { kind?: 'primary' | 'default' | 'ghost' | 'link' }) {
  return <button type="button" className={`btn btn-${kind} ${className}`} {...p} />;
}
export const Tag = ({ tone = 'gray', children }: { tone?: Tone; children: ReactNode }) => <span className={`tag tag-${tone}`}>{children}</span>;
export function StatusTag({ map, value }: { map: Record<string, [string, Tone]>; value: string }) {
  const [label, tone] = map[value] ?? [value, 'gray' as Tone];
  return <Tag tone={tone}>{label}</Tag>;
}
export const ErrorBox = ({ error }: { error?: string }) => (error ? <div className="alert alert-err" role="alert">{error}</div> : null);
export const Note = ({ children, tone = 'info' }: { children: ReactNode; tone?: 'info' | 'warn' | 'ok' }) => <div className={`alert alert-${tone}`}>{children}</div>;
export const Empty = ({ children }: { children: ReactNode }) => <div className="empty">{children}</div>;
export function Field({ label, hint, children }: { label: ReactNode; hint?: ReactNode; children: ReactNode }) {
  return <label className="field"><span className="field-label">{label}</span>{children}{hint && <span className="hint">{hint}</span>}</label>;
}

/**
 * 商品图：外链（品牌官网图）不带来源页；没有图或加载失败时显示品牌名占位。
 */
export function Img({ src, alt, label, className = '' }: { src?: string | null; alt: string; label?: string; className?: string }) {
  const [bad, setBad] = useState(false);
  useEffect(() => setBad(false), [src]);
  if (!src || bad) return <div className={`img img-empty ${className}`} role="img" aria-label={alt}><span>{label ?? alt}</span></div>;
  return <img className={`img ${className}`} src={src} alt={alt} loading="lazy" referrerPolicy="no-referrer" onError={() => setBad(true)} />;
}

export function Price({ p }: { p: Pick<Card, 'priceMin' | 'priceMax' | 'listPriceMin' | 'listPriceMax' | 'factor'> }) {
  const supply = range(p.priceMin, p.priceMax);
  return (
    <div className="price">
      {supply ? <b>{supply}</b> : <b className="ask">询价</b>}
      {p.factor !== null && p.factor !== 1 && <span className="off">{factor(p.factor)}</span>}
      {p.listPriceMin !== null && <span className="list">官网 {yen(p.listPriceMin)}</span>}
    </div>
  );
}

export function ProductCard({ p }: { p: Card }) {
  return (
    <Link to={`/p/${p.id}`} className="pcard">
      <div className="pcard-img">
        <Img src={p.image} alt={`${p.brandName} ${p.name}`} label={p.brandNameEn} />
        {p.tags.length > 0 && <div className="badges">{p.tags.map((t) => <span key={t} className={`badge badge-${t}`}>{TAG[t] ?? t}</span>)}</div>}
      </div>
      <div className="pcard-brand">{p.brandNameEn}</div>
      <div className="pcard-name">{p.nameZh ?? p.name}</div>
      <Price p={p} />
    </Link>
  );
}
export const ProductGrid = ({ rows }: { rows: Card[] }) => <div className="pgrid">{rows.map((p) => <ProductCard key={p.id} p={p} />)}</div>;

export function Pager({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage(p: number): void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;
  return (
    <div className="pager">
      <Btn disabled={page <= 1} onClick={() => onPage(page - 1)}>上一页</Btn>
      <span className="muted">{page} / {pages}</span>
      <Btn disabled={page >= pages} onClick={() => onPage(page + 1)}>下一页</Btn>
    </div>
  );
}

export function Qty({ value, onChange, label = '数量' }: { value: number; onChange(n: number): void; label?: string }) {
  return (
    <span className="qty">
      <button type="button" aria-label="减少" disabled={value <= 1} onClick={() => onChange(value - 1)}>−</button>
      <input aria-label={label} inputMode="numeric" value={value} onChange={(e) => onChange(Number(e.target.value.replace(/\D/g, '')) || 1)} />
      <button type="button" aria-label="增加" disabled={value >= 99} onClick={() => onChange(value + 1)}>＋</button>
    </span>
  );
}
