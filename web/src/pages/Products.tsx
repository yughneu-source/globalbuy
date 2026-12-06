import { DragEvent, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, qs } from '../api';
import { useAuth } from '../auth';
import { dt, PRODUCT_TAG, yen } from '../format';
import { BrandSelect } from '../pickers';
import { downloadCsv, readSheetFile, readSheetText, SheetRows } from '../sheet';
import {
  Btn, Card, ErrorBox, Field, FormGrid, Input, Modal, Note, Page, Pager, Select, StatusTag, Table, Tag, TextArea, Thumb, useAction, useForm, useLoad,
} from '../ui';

export interface CategoryNode { id: number; parentId: number | null; name: string; sort: number; active: boolean; productCount: number; listedCount: number; children: CategoryNode[] }
interface Row {
  id: number; brandId: number; brandName: string; brandNameEn: string; name: string; nameZh: string | null; series: string | null; modelNo: string | null;
  categoryId: number | null; categoryName: string | null; image: string | null; imageCount: number; tags: string[]; listed: boolean;
  listedAt: string | null; active: boolean; skuCount: number; minPrice: number | null; maxPrice: number | null;
}

export const loadCategories = () => api.get<CategoryNode[]>('/admin/categories');
/** 分类下拉：一级作分组，只能选二级 */
export function CategorySelect({ tree, value, onChange, placeholder = '选择分类', leafOnly = true, label = '分类' }: {
  tree: CategoryNode[] | undefined; value: string; onChange(v: string): void; placeholder?: string; leafOnly?: boolean; label?: string;
}) {
  return (
    <select className="input" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{placeholder}</option>
      {tree?.map((t) => (leafOnly ? (
        <optgroup key={t.id} label={t.name}>{t.children.map((c) => <option key={c.id} value={c.id}>{c.name}{c.active ? '' : '（停用）'}</option>)}</optgroup>
      ) : [
        <option key={t.id} value={t.id}>{t.name}（全部）</option>,
        ...t.children.map((c) => <option key={c.id} value={c.id}>　{c.name}</option>),
      ]))}
    </select>
  );
}
export const priceRange = (min: number | null, max: number | null) => (min === null ? '—' : min === max || max === null ? yen(min) : `${yen(min)} ~ ${yen(max)}`);

// ---------- 商品库 ----------

export function Products() {
  const nav = useNavigate();
  const { can } = useAuth();
  const merch = can('merchandiser');
  const [params, setParams] = useSearchParams();
  const f = { brandId: params.get('brandId') ?? '', categoryId: params.get('categoryId') ?? '', listed: params.get('listed') ?? '', tag: params.get('tag') ?? '', q: params.get('q') ?? '', page: Number(params.get('page')) || 1 };
  // 从当前地址栏读取筛选条件：搜索框的延时更新可能晚于其他筛选的修改，用闭包里的旧值会把它们改回去
  const set = (patch: Partial<Record<keyof typeof f, string>>) => {
    const cur = Object.fromEntries(new URLSearchParams(window.location.search));
    const next = { ...cur, page: '1', ...patch } as Record<string, string | number>;
    setParams(Object.fromEntries(Object.entries(next).filter(([k, v]) => v !== '' && !(k === 'page' && String(v) === '1')).map(([k, v]) => [k, String(v)])), { replace: true });
  };
  const [q, setQ] = useState(f.q);
  useEffect(() => { const t = setTimeout(() => { if (q !== f.q) set({ q }); }, 300); return () => clearTimeout(t); /* eslint-disable-next-line */ }, [q]);

  const { data: tree } = useLoad(loadCategories);
  const { data, error, reload } = useLoad(
    () => api.get<{ rows: Row[]; total: number; page: number; pageSize: number }>(`/admin/catalog/products${qs({ ...f, uncategorized: f.categoryId === 'none' && '1', categoryId: f.categoryId === 'none' ? '' : f.categoryId })}`),
    [f.brandId, f.categoryId, f.listed, f.tag, f.q, f.page],
  );
  const [picked, setPicked] = useState<Set<number>>(new Set());
  useEffect(() => setPicked(new Set()), [data]);
  const { run, busy } = useAction();

  const bulk = async (listed: boolean) => {
    const r = await run(() => api.post<{ updated: number; skipped: { id: number; reason: string }[] }>('/admin/catalog/products/listing', { ids: [...picked], listed }));
    if (!r) return;
    const names = new Map(data?.rows.map((x) => [x.id, x.name]));
    setResult({ listed, updated: r.updated, skipped: r.skipped.map((s) => ({ name: names.get(s.id) ?? `#${s.id}`, reason: s.reason })) });
    reload();
  };
  const [result, setResult] = useState<{ listed: boolean; updated: number; skipped: { name: string; reason: string }[] } | null>(null);
  const toggle = (id: number) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const allPicked = !!data?.rows.length && data.rows.every((r) => picked.has(r.id));

  return (
    <Page title="商品库" sub="款式、图片、分类和上下架。上架的款式会出现在同行商城；价格按报价规则自动计算"
      actions={<>
        <Btn onClick={() => nav('/categories')}>分类管理</Btn>
        {merch && <Btn kind="primary" onClick={() => nav('/products/import')}>批量导入</Btn>}
      </>}>
      <Card>
        <div className="filters" style={{ marginBottom: 12 }}>
          <BrandSelect value={f.brandId} onChange={(v) => set({ brandId: v })} placeholder="全部品牌" />
          <select className="input" aria-label="分类" value={f.categoryId} onChange={(e) => set({ categoryId: e.target.value })}>
            <option value="">全部分类</option>
            <option value="none">未分类</option>
            {tree?.map((t) => [<option key={t.id} value={t.id}>{t.name}（{t.productCount}）</option>, ...t.children.map((c) => <option key={c.id} value={c.id}>　{c.name}（{c.productCount}）</option>)])}
          </select>
          <Select aria-label="上架状态" value={f.listed} onChange={(e) => set({ listed: e.target.value })} placeholder="全部状态" options={[['1', '已上架'], ['0', '未上架']]} />
          <Select aria-label="标签" value={f.tag} onChange={(e) => set({ tag: e.target.value })} placeholder="全部标签" options={Object.entries(PRODUCT_TAG).map(([k, [l]]) => [k, l])} />
          <Input type="search" placeholder="款式 / 型号 / 系列 / 品牌" aria-label="搜索" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 220 }} />
          {merch && picked.size > 0 && <>
            <span className="muted">已选 {picked.size} 款</span>
            <Btn className="btn-sm" disabled={busy} onClick={() => bulk(true)}>上架</Btn>
            <Btn className="btn-sm" disabled={busy} onClick={() => bulk(false)}>下架</Btn>
          </>}
        </div>
        <ErrorBox error={error} />
        {result && (
          <Note tone={result.skipped.length ? 'warn' : 'info'}>
            已{result.listed ? '上架' : '下架'} {result.updated} 款{result.skipped.length > 0 && <>；{result.skipped.length} 款没有上架：{result.skipped.slice(0, 6).map((s) => `${s.name}（${s.reason}）`).join('、')}{result.skipped.length > 6 && ' 等'}</>}
            {' '}<Btn kind="link" onClick={() => setResult(null)}>知道了</Btn>
          </Note>
        )}
        <Table<Row>
          rows={data?.rows}
          rowKey={(r) => r.id}
          empty={<>没有符合条件的款式。{merch && <> <Link to="/products/import">批量导入</Link>，或到品牌页逐个新增。</>}</>}
          rowClass={(r) => (r.active ? undefined : 'muted')}
          cols={[
            ...(merch ? [{
              title: <input type="checkbox" aria-label="全选本页" checked={allPicked} onChange={() => setPicked(allPicked ? new Set() : new Set(data?.rows.map((r) => r.id)))} />,
              render: (r: Row) => <input type="checkbox" aria-label={`选择 ${r.name}`} checked={picked.has(r.id)} onChange={() => toggle(r.id)} />, width: 36,
            }] : []),
            { title: '款式', render: (r) => (
              <Link to={`/products/${r.id}`} className="prod-cell" style={{ color: 'inherit' }}>
                <Thumb src={r.image} alt="" />
                <div><b>{r.nameZh ?? r.name}</b><div className="muted small">{[r.nameZh && r.name, r.series, r.modelNo].filter(Boolean).join(' · ') || '—'}</div></div>
              </Link>
            ) },
            { title: '品牌', render: (r) => <>{r.brandName} <span className="muted">{r.brandNameEn}</span></> },
            { title: '分类', render: (r) => r.categoryName ?? <span className="wait">未分类</span> },
            { title: '规格', align: 'right', render: (r) => r.skuCount },
            { title: '官网含税价', align: 'right', render: (r) => (r.minPrice === null ? <span className="wait">未填</span> : priceRange(r.minPrice, r.maxPrice)) },
            { title: '图片', align: 'right', render: (r) => (r.imageCount ? r.imageCount : <span className="wait">无</span>) },
            { title: '标签', render: (r) => (r.tags.length ? <span className="row-gap" style={{ gap: 4 }}>{r.tags.map((t) => <StatusTag key={t} map={PRODUCT_TAG} value={t} />)}</span> : '—') },
            { title: '商城', render: (r) => (r.listed ? <Tag tone="green">已上架</Tag> : <Tag>未上架</Tag>) },
            { title: '上架时间', render: (r) => dt(r.listedAt) },
          ]}
        />
        {data && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => set({ page: String(p) })} />}
      </Card>
    </Page>
  );
}

// ---------- 分类管理 ----------

export function Categories() {
  const { can } = useAuth();
  const merch = can('merchandiser');
  const { data: tree, error, reload } = useLoad(loadCategories);
  const { run, busy } = useAction();
  const [edit, setEdit] = useState<{ node?: CategoryNode; parent?: CategoryNode } | null>(null);
  const remove = async (c: CategoryNode) => {
    if (!window.confirm(`删除分类"${c.name}"？`)) return;
    if (await run(() => api.del(`/admin/categories/${c.id}`), '已删除')) reload();
  };
  return (
    <Page crumbs={[{ to: '/products', label: '商品库' }]} title="分类管理" sub="两级分类，全站统一；商城按它导航。款式只能挂在二级分类下"
      actions={merch && <Btn kind="primary" onClick={() => setEdit({})}>+ 一级分类</Btn>}>
      <ErrorBox error={error} />
      <Card>
        {!tree && <p className="muted">加载中…</p>}
        {tree?.map((t) => (
          <div key={t.id}>
            <div className="tree-top">
              <div><b style={{ fontSize: 15 }}>{t.name}</b>{!t.active && <> <Tag>停用</Tag></>} <span className="muted">· {t.productCount} 款，已上架 {t.listedCount}</span></div>
              {merch && <div className="row-gap">
                <Btn className="btn-sm" onClick={() => setEdit({ parent: t })}>+ 二级分类</Btn>
                <Btn className="btn-sm" onClick={() => setEdit({ node: t })}>编辑</Btn>
                {t.children.length === 0 && <Btn className="btn-sm btn-danger" disabled={busy} onClick={() => remove(t)}>删除</Btn>}
              </div>}
            </div>
            <div className="tree-kids">
              {t.children.length === 0 && <span className="muted">还没有二级分类</span>}
              {t.children.map((c) => (
                <span key={c.id} className={`chip ${c.active ? '' : 'off'}`}>
                  <Link to={`/products?categoryId=${c.id}`} style={{ color: 'inherit' }}>{c.name}</Link>
                  <span className="muted small">{c.productCount}</span>
                  {merch && <button type="button" onClick={() => setEdit({ node: c })}>编辑</button>}
                  {merch && c.productCount === 0 && <button type="button" style={{ color: '#B91C1C' }} disabled={busy} onClick={() => remove(c)}>删除</button>}
                </span>
              ))}
            </div>
          </div>
        ))}
      </Card>
      <CategoryModal key={edit ? `${edit.node?.id ?? 'new'}-${edit.parent?.id ?? ''}` : 'none'} edit={edit} onClose={() => setEdit(null)} onDone={() => { setEdit(null); reload(); }} />
    </Page>
  );
}

function CategoryModal({ edit, onClose, onDone }: { edit: { node?: CategoryNode; parent?: CategoryNode } | null; onClose(): void; onDone(): void }) {
  const n = edit?.node;
  const f = useForm({ name: n?.name ?? '', sort: n ? String(n.sort) : '', active: n ? (n.active ? '1' : '0') : '1' });
  const { run, busy } = useAction();
  const submit = async () => {
    const sort = f.v.sort === '' ? undefined : Number(f.v.sort);
    const r = await run(() => (n
      ? api.patch(`/admin/categories/${n.id}`, { name: f.v.name.trim(), sort, active: f.v.active === '1' })
      : api.post('/admin/categories', { name: f.v.name.trim(), parentId: edit?.parent?.id ?? null, sort })), '已保存');
    if (r) onDone();
  };
  return (
    <Modal title={n ? `编辑分类 · ${n.name}` : edit?.parent ? `在"${edit.parent.name}"下新增二级分类` : '新增一级分类'} open={!!edit} onClose={onClose}
      footer={<><Btn onClick={onClose}>取消</Btn><Btn kind="primary" disabled={busy || !f.v.name.trim()} onClick={submit}>保存</Btn></>}>
      <FormGrid>
        <Field label="名称"><Input autoFocus {...f.bind('name')} maxLength={30} /></Field>
        <Field label="排序" hint="数字小的排前面"><Input type="number" {...f.bind('sort')} /></Field>
        {n && <Field label="状态" hint="停用后商城不再显示该分类"><Select {...f.bind('active')} options={[['1', '启用'], ['0', '停用']]} /></Field>}
      </FormGrid>
    </Modal>
  );
}

// ---------- 批量导入 ----------

interface Template { columns: { field: string; header: string; hint: string }[]; example: Record<string, string>; maxRows: number }
interface ImportResult {
  dryRun: boolean; rows: number; ignoredColumns: string[]; productsCreated: number; productsUpdated: number; skusCreated: number; skusUpdated: number;
  priceChanged: number; listed: number; notListable: { row: number; name: string; reason: string }[]; errors: { row: number; message: string }[];
}

export function ProductImport() {
  const { data: tpl } = useLoad(() => api.get<Template>('/admin/catalog/import-template'));
  const [sheet, setSheet] = useState<(SheetRows & { name: string }) | null>(null);
  const [check, setCheck] = useState<ImportResult | null>(null);
  const [done, setDone] = useState<ImportResult | null>(null);
  const [over, setOver] = useState(false);
  const [paste, setPaste] = useState(false);
  const [readError, setReadError] = useState<string>();
  const fileRef = useRef<HTMLInputElement>(null);
  const { run, busy } = useAction();

  const load = async (rows: SheetRows, name: string) => {
    setDone(null); setCheck(null); setReadError(undefined);
    if (!rows.rows.length) { setSheet(null); setReadError('文件里没有数据行（第一行应为表头）'); return; }
    setSheet({ ...rows, name });
    const r = await run(() => api.post<ImportResult>('/admin/catalog/import', { rows: rows.rows, dryRun: true }));
    if (r) setCheck(r);
  };
  const onFile = async (file?: File | null) => {
    if (!file) return;
    try { await load(await readSheetFile(file), file.name); } catch (e) { setSheet(null); setReadError(e instanceof Error ? e.message : '文件读取失败'); }
    if (fileRef.current) fileRef.current.value = '';
  };
  const onDrop = (e: DragEvent) => { e.preventDefault(); setOver(false); onFile(e.dataTransfer.files[0]); };
  const commit = async () => {
    if (!sheet) return;
    const r = await run(() => api.post<ImportResult>('/admin/catalog/import', { rows: sheet.rows }), '导入完成');
    if (r) { setDone(r); setCheck(null); setSheet(null); }
  };
  const template = () => tpl && downloadCsv('商品导入模板.csv', [tpl.columns.map((c) => c.header), tpl.columns.map((c) => tpl.example[c.header] ?? '')]);
  const errorRows = useMemo(() => new Map(check?.errors.map((e) => [e.row, e.message])), [check]);
  const ok = check && check.errors.length === 0;

  return (
    <Page crumbs={[{ to: '/products', label: '商品库' }]} title="批量导入商品" sub="Excel（.xlsx）或 CSV。一行一个规格；同一款式的多个颜色 / 尺寸写成多行"
      actions={<Btn onClick={template} disabled={!tpl}>下载模板</Btn>}>
      <div className="steps"><span><b>1</b> 下载模板填写</span>›<span><b>2</b> 上传，系统先检查不写入</span>›<span><b>3</b> 没有错误后确认导入</span></div>

      {done && (
        <Note>
          导入完成：新建款式 {done.productsCreated}，更新款式 {done.productsUpdated}，新建规格 {done.skusCreated}，更新规格 {done.skusUpdated}（其中官网价变动 {done.priceChanged}），上架 {done.listed} 款。
          {done.notListable.length > 0 && <> 有 {done.notListable.length} 款没能上架：{done.notListable.slice(0, 5).map((n) => `${n.name}（${n.reason}）`).join('、')}。</>}
          {' '}<Link to="/products">查看商品库 →</Link>
        </Note>
      )}

      <Card>
        <div className={`drop ${over ? 'over' : ''}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={onDrop}>
          <p style={{ margin: '0 0 12px' }}><b>把文件拖到这里</b>，或</p>
          <div className="row-gap" style={{ justifyContent: 'center' }}>
            <Btn kind="primary" disabled={busy} onClick={() => fileRef.current?.click()}>选择文件</Btn>
            <Btn disabled={busy} onClick={() => setPaste(true)}>从表格粘贴</Btn>
          </div>
          <input ref={fileRef} type="file" accept=".xlsx,.csv,.tsv,.txt" hidden aria-label="选择导入文件" onChange={(e) => onFile(e.target.files?.[0])} />
          <p className="muted" style={{ margin: '12px 0 0' }}>一次最多 {tpl?.maxRows ?? 2000} 行。已存在的款式（同品牌同型号）会更新：只覆盖表里填了的列，官网价变动自动记入价格历史。</p>
        </div>
        <ErrorBox error={readError} />
      </Card>

      {sheet && (
        <Card title={`${sheet.name} · ${sheet.rows.length} 行`} extra={
          <div className="row-gap">
            {busy && <span className="muted">检查中…</span>}
            <Btn onClick={() => { setSheet(null); setCheck(null); }}>取消</Btn>
            <Btn kind="primary" disabled={!ok || busy} onClick={commit}>确认导入</Btn>
          </div>}>
          {check && (ok ? (
            <Note>
              检查通过：将新建款式 {check.productsCreated}、更新款式 {check.productsUpdated}，新建规格 {check.skusCreated}、更新规格 {check.skusUpdated}（官网价变动 {check.priceChanged}），上架 {check.listed} 款。
              {check.notListable.length > 0 && <> 其中 {check.notListable.length} 款标了上架但条件不够，会先保存为未上架：{check.notListable.slice(0, 5).map((n) => `第 ${n.row} 行 ${n.name}（${n.reason}）`).join('、')}。</>}
              {check.ignoredColumns.length > 0 && <> 不认识的列已忽略：{check.ignoredColumns.join('、')}。</>}
            </Note>
          ) : (
            <Note tone="err">有 {check.errors.length} 处问题，改好后重新上传（有错误时整批都不会写入）。{check.ignoredColumns.length > 0 && <> 不认识的列：{check.ignoredColumns.join('、')}。</>}</Note>
          ))}
          {check && check.errors.length > 0 && (
            <Table rows={check.errors.slice(0, 100)} rowKey={(e) => `${e.row}-${e.message}`} cols={[
              { title: '行号', render: (e) => `第 ${e.row} 行`, width: 90 },
              { title: '问题', render: (e) => <span style={{ whiteSpace: 'normal' }}>{e.message}</span> },
            ]} />
          )}
          <div className="strong" style={{ margin: '14px 0 6px' }}>预览（前 20 行）</div>
          <Table rows={sheet.rows.slice(0, 20).map((r, i) => ({ r, n: i + 2 }))} rowKey={(x) => x.n} rowClass={(x) => (errorRows.has(x.n) ? 'bad' : undefined)}
            cols={[{ title: '行', render: (x: { r: Record<string, string>; n: number }) => x.n }, ...sheet.headers.map((h) => ({
              title: h, render: (x: { r: Record<string, string>; n: number }) => <span title={x.r[h]} style={{ display: 'inline-block', maxWidth: 180, overflow: 'hidden', textOverflow: 'ellipsis' }}>{x.r[h]}</span>,
            }))]} />
        </Card>
      )}

      <Card title="模板列说明">
        <Table rows={tpl?.columns} rowKey={(c) => c.field} cols={[
          { title: '列名', render: (c) => <b>{c.header}</b>, width: 130 },
          { title: '说明', render: (c) => <span style={{ whiteSpace: 'normal' }}>{c.hint || '—'}</span> },
          { title: '示例', render: (c) => <span className="muted" style={{ whiteSpace: 'normal', wordBreak: 'break-all' }}>{tpl?.example[c.header] || '—'}</span> },
        ]} />
        <p className="muted" style={{ marginBottom: 0 }}>图片先填官网图片链接（https://…）。官网图片版权归品牌方，仅用于需登录的同行商城；对公众开放的零售端上线前建议换成自拍图或取得授权。</p>
      </Card>

      <PasteModal open={paste} onClose={() => setPaste(false)} onRows={(rows) => { setPaste(false); load(rows, '粘贴的内容'); }} />
    </Page>
  );
}

function PasteModal({ open, onClose, onRows }: { open: boolean; onClose(): void; onRows(r: SheetRows): void }) {
  const [text, setText] = useState('');
  useEffect(() => { if (open) setText(''); }, [open]);
  return (
    <Modal title="从表格粘贴" open={open} onClose={onClose} width={720}
      footer={<><Btn onClick={onClose}>取消</Btn><Btn kind="primary" disabled={!text.trim()} onClick={() => onRows(readSheetText(text))}>检查</Btn></>}>
      <Field label="在 Excel / 飞书表格里选中包含表头的区域，复制后粘贴到这里">
        <TextArea autoFocus rows={10} value={text} onChange={(e) => setText(e.target.value)} placeholder={'品牌\t款式名称\t型号\t分类\t颜色\t官网含税价\nDior\tBook Tote 中号\tM1296ZRIW\t托特包\t蓝色\t510000'} style={{ fontFamily: 'ui-monospace, monospace', fontSize: 12 }} />
      </Field>
    </Modal>
  );
}
