import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { CUSTOMER_TYPE, dt, factor, pct, PRODUCT_TAG, PROCUREMENT, yen } from '../format';
import { Brand, skuLabel } from '../pickers';
import {
  Btn, Card, ErrorBox, Field, FormGrid, Input, KV, Modal, Note, num, Page, Select, StatusTag, str, Table, Tag, TextArea, Thumb, useAction, useForm, useLoad,
} from '../ui';
import { CategoryNode, CategorySelect, loadCategories } from './Products';

interface BrandFull extends Brand { siteUrl: string | null; siteType: string | null; onlinePurchasable: string | null; limitNote: string | null; logisticsNote: string | null; notes: string | null }
export interface Rule {
  id: number; brandId: number | null; productId: number | null; skuId: number | null; customerType: string; customerLevel: string | null;
  priceFactor: number; scarcityPremium: number; minMargin: number | null; validFrom: string | null; validTo: string | null;
}
interface Product {
  id: number; brandId: number; name: string; nameZh: string | null; series: string | null; modelNo: string | null; category: string | null; procurement: string | null; scarcity: number;
  sourceUrl: string | null; active: boolean; material: string | null; images: string[]; categoryId: number | null; tags: string[]; description: string | null;
  listed: boolean; listedAt: string | null;
}
interface Sku { id: number; color: string | null; size: string | null; skuCode: string | null; listPrice: number | null; stockStatus: string }

/** 品牌级同行供货系数（不分等级的那条） */
export const wholesaleFactor = (rules: Rule[] | undefined, brandId: number) =>
  rules?.find((r) => r.brandId === brandId && !r.productId && !r.skuId && r.customerType === 'wholesale' && !r.customerLevel)?.priceFactor;

export function Brands() {
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('');
  const { data, error } = useLoad(() => api.get<BrandFull[]>('/admin/brands'));
  const { data: rules } = useLoad(() => api.get<Rule[]>('/admin/price-rules'));
  const cats = useMemo(() => [...new Set((data ?? []).map((b) => b.category))].sort(), [data]);
  const ql = q.trim().toLowerCase();
  // 名称或英文首字母完全匹配的排最前（搜 "LV" 先出 Louis Vuitton，而不是名字里含 lv 的 Delvaux）
  const rows = (data ?? []).filter((b) => (!cat || b.category === cat) && (!ql || isExact(b, ql) || [b.nameZh, b.nameEn, b.code].some((s) => s.toLowerCase().includes(ql))))
    .sort((a, b) => Number(isExact(b, ql)) - Number(isExact(a, ql)));
  return (
    <Page title="商品 / 品牌" sub={`${data?.length ?? '—'} 个品牌；同行供货价 = 官网含税价 × 供货系数（邮费另计）`}>
      <Card>
        <div className="filters" style={{ marginBottom: 12 }}>
          <Input type="search" placeholder="品牌名 / 英文名 / 编号" aria-label="搜索" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 240 }} />
          <Select aria-label="品类" value={cat} onChange={(e) => setCat(e.target.value)} placeholder="全部品类" options={cats.map((c) => [c, c])} />
        </div>
        <ErrorBox error={error} />
        <Table<BrandFull>
          rows={data ? rows : undefined}
          rowKey={(b) => b.id}
          onRow={(b) => nav(`/brands/${b.id}`)}
          rowClass={(b) => (b.active ? undefined : 'muted')}
          cols={[
            { title: '编号', render: (b) => b.code },
            { title: '品牌', render: (b) => <><b>{b.nameZh}</b> <span className="muted">{b.nameEn}</span></> },
            { title: '品类', render: (b) => b.category },
            { title: '同行供货价', render: (b) => { const f = wholesaleFactor(rules, b.id); return f ? factor(f) : <span className="muted">未设置</span>; } },
            { title: '默认采购', render: (b) => PROCUREMENT[b.defaultProcurement] },
            { title: '日本官网可购', render: (b) => b.onlinePurchasable ?? '—' },
            { title: '限购 / 稀缺', render: (b) => <span style={{ whiteSpace: 'normal', display: 'block', maxWidth: 220 }}>{b.limitNote ?? ''}</span> },
            { title: '状态', render: (b) => (b.active ? <Tag tone="green">启用</Tag> : <Tag>停用</Tag>) },
          ]}
        />
      </Card>
    </Page>
  );
}
const isExact = (b: Brand, q: string) => !!q && [b.nameZh, b.nameEn, b.code].some((s) => s.toLowerCase() === q || s.toLowerCase().split(/\s+/).map((w) => w[0]).join('') === q);

export function BrandDetail() {
  const id = Number(useParams().id);
  const nav = useNavigate();
  const { can } = useAuth();
  const { data: b, error, reload } = useLoad(() => api.get<BrandFull>(`/admin/brands/${id}`), [id]);
  const { data: products, reload: reloadProducts } = useLoad(() => api.get<Product[]>(`/admin/products?brandId=${id}`), [id]);
  const { data: channels } = useLoad(() => api.get<{ id: number; channelName: string; city: string | null; discountRate: number; excluded: boolean; validTo: string | null }[]>(`/admin/brands/${id}/channels`), [id]);
  const { data: rules } = useLoad(() => api.get<Rule[]>(`/admin/price-rules?brandId=${id}`), [id]);
  const [modal, setModal] = useState<null | 'edit' | 'product'>(null);
  if (error) return <Page title="品牌"><ErrorBox error={error} /></Page>;
  if (!b) return <Page title="品牌">加载中…</Page>;
  const merch = can('merchandiser');
  return (
    <Page crumbs={[{ to: '/brands', label: '商品 / 品牌' }]} title={<>{b.nameZh} <span className="muted" style={{ fontSize: 16, fontWeight: 500 }}>{b.nameEn}</span>{!b.active && <Tag>停用</Tag>}</>}
      sub={`${b.code} · ${b.category}`}
      actions={merch && <><Btn onClick={() => setModal('edit')}>编辑品牌</Btn><Btn kind="primary" onClick={() => setModal('product')}>+ 新增款式</Btn></>}>
      <div className="cols">
        <Card className="grow2" title="品牌资料">
          <KV cols={3} items={[
            ['官网', b.siteUrl ? <a href={b.siteUrl} target="_blank" rel="noreferrer noopener">{b.siteUrl.replace(/^https?:\/\//, '').slice(0, 40)}</a> : '—'],
            ['站点类型', b.siteType ?? '—'], ['日本官网可购', b.onlinePurchasable ?? '—'], ['默认采购', PROCUREMENT[b.defaultProcurement]],
            ['限购 / 稀缺', b.limitNote ?? '—'], ['物流注意', b.logisticsNote ?? '—'],
          ]} />
          {b.notes && <p className="muted" style={{ marginBottom: 0 }}>{b.notes}</p>}
        </Card>
        <Card className="grow1" title="报价规则" extra={<Link to={`/price-rules?brandId=${id}`} className="small">管理 →</Link>}>
          {rules?.length === 0 && <p className="muted" style={{ margin: 0 }}>未设置（零售单需手工报价）</p>}
          {rules?.filter((r) => !r.productId && !r.skuId).map((r) => (
            <div className="line-row" key={r.id}><span>{CUSTOMER_TYPE[r.customerType]}{r.customerLevel ? ` · ${r.customerLevel}` : ''}</span><b>{factor(r.priceFactor)}{r.minMargin !== null && <span className="muted"> · 下限 {pct(r.minMargin)}</span>}</b></div>
          ))}
        </Card>
      </div>
      <div className="cols">
        <Card className="grow2" title={`款式（${products?.length ?? 0}）`}>
          <Table<Product>
            rows={products}
            rowKey={(p) => p.id}
            onRow={(p) => nav(`/products/${p.id}`)}
            empty="还没有录入款式"
            cols={[
              { title: '款式', render: (p) => <><b>{p.nameZh ?? p.name}</b>{p.nameZh && <div className="small muted">{p.name}</div>}</> },
              { title: '系列', render: (p) => p.series ?? '—' },
              { title: '型号', render: (p) => p.modelNo ?? '—' },
              { title: '采购', render: (p) => p.procurement ?? `按品牌（${b.defaultProcurement}）` },
              { title: '商城', render: (p) => (p.listed ? <Tag tone="green">已上架</Tag> : <Tag>未上架</Tag>) },
              { title: '稀缺度', render: (p) => (p.scarcity ? '★'.repeat(p.scarcity) : '—') },
            ]}
          />
        </Card>
        <Card className="grow1" title="可用采购渠道" extra={<Link to="/channels" className="small">渠道管理 →</Link>}>
          {channels?.length === 0 && <p className="muted" style={{ margin: 0 }}>没有设置商场折扣：9 折供货的品牌在无折扣渠道会亏损。</p>}
          {channels?.map((c) => (
            <div className="line-row" key={c.id}><span>{c.channelName}<span className="muted"> · {c.city ?? ''}</span></span><b>{c.excluded ? <Tag tone="red">不参加折扣</Tag> : `−${pct(c.discountRate, 0)}`}</b></div>
          ))}
        </Card>
      </div>
      <BrandEdit open={modal === 'edit'} brand={b} onClose={() => setModal(null)} onDone={() => { setModal(null); reload(); }} />
      <ProductCreate open={modal === 'product'} brand={b} onClose={() => setModal(null)} onDone={(pid) => { setModal(null); reloadProducts(); nav(`/products/${pid}`); }} />
    </Page>
  );
}

function BrandEdit({ open, brand, onClose, onDone }: { open: boolean; brand: BrandFull; onClose(): void; onDone(): void }) {
  const f = useForm({
    nameZh: brand.nameZh, nameEn: brand.nameEn, category: brand.category, siteUrl: brand.siteUrl ?? '', defaultProcurement: brand.defaultProcurement,
    limitNote: brand.limitNote ?? '', logisticsNote: brand.logisticsNote ?? '', notes: brand.notes ?? '', active: brand.active ? '1' : '0',
  });
  const { run, busy } = useAction();
  const submit = async () => {
    const r = await run(() => api.patch(`/admin/brands/${brand.id}`, {
      nameZh: f.v.nameZh.trim(), nameEn: f.v.nameEn.trim(), category: f.v.category.trim(), siteUrl: str(f.v.siteUrl) ?? null,
      defaultProcurement: f.v.defaultProcurement, limitNote: str(f.v.limitNote) ?? null, logisticsNote: str(f.v.logisticsNote) ?? null,
      notes: str(f.v.notes) ?? null, active: f.v.active === '1',
    }), '已保存');
    if (r) onDone();
  };
  return (
    <Modal title="编辑品牌" open={open} onClose={onClose} width={680} footer={<><Btn onClick={onClose}>取消</Btn><Btn kind="primary" disabled={busy} onClick={submit}>保存</Btn></>}>
      <FormGrid>
        <Field label="中文名"><Input {...f.bind('nameZh')} /></Field>
        <Field label="英文名"><Input {...f.bind('nameEn')} /></Field>
        <Field label="品类"><Input {...f.bind('category')} /></Field>
        <Field label="默认采购方式"><Select {...f.bind('defaultProcurement')} options={Object.entries(PROCUREMENT)} /></Field>
        <Field label="状态"><Select {...f.bind('active')} options={[['1', '启用'], ['0', '停用']]} /></Field>
        <Field label="官网" wide><Input {...f.bind('siteUrl')} /></Field>
        <Field label="限购 / 稀缺" wide><Input {...f.bind('limitNote')} /></Field>
        <Field label="物流注意" wide><Input {...f.bind('logisticsNote')} /></Field>
        <Field label="备注" wide><TextArea {...f.bind('notes')} /></Field>
      </FormGrid>
    </Modal>
  );
}

interface SkuDraft { color: string; size: string; skuCode: string; listPrice: string }
function ProductCreate({ open, brand, onClose, onDone }: { open: boolean; brand: Brand; onClose(): void; onDone(id: number): void }) {
  const f = useForm({ name: '', nameZh: '', series: '', modelNo: '', material: '', sourceUrl: '', procurement: '', scarcity: '0' });
  const [skus, setSkus] = useState<SkuDraft[]>([{ color: '', size: '', skuCode: '', listPrice: '' }]);
  const { run, busy } = useAction();
  const submit = async () => {
    const r = await run(() => api.post<{ id: number }>('/admin/products', {
      brandId: brand.id, name: f.v.name.trim(), nameZh: str(f.v.nameZh), series: str(f.v.series), modelNo: str(f.v.modelNo),
      material: str(f.v.material), sourceUrl: str(f.v.sourceUrl), procurement: str(f.v.procurement), scarcity: num(f.v.scarcity),
      skus: skus.filter((s) => s.color || s.size || s.skuCode || s.listPrice).map((s) => ({ color: str(s.color), size: str(s.size), skuCode: str(s.skuCode), listPrice: num(s.listPrice) })),
    }), '款式已创建');
    if (r) onDone(r.id);
  };
  const setSku = (i: number, k: keyof SkuDraft, v: string) => setSkus((l) => l.map((s, j) => (j === i ? { ...s, [k]: v } : s)));
  return (
    <Modal title={`新增款式 · ${brand.nameZh}`} open={open} onClose={onClose} width={760} footer={<><Btn onClick={onClose}>取消</Btn><Btn kind="primary" disabled={busy || !f.v.name.trim()} onClick={submit}>保存</Btn></>}>
      <FormGrid>
        <Field label="款式名称（官网原名）"><Input {...f.bind('name')} placeholder="如 Book Tote Medium" /></Field>
        <Field label="中文名" hint="给国内客户看，报价单和订单用这个"><Input {...f.bind('nameZh')} placeholder="如 迪奥 Book Tote 托特包 中号" /></Field>
        <Field label="系列"><Input {...f.bind('series')} /></Field>
        <Field label="型号"><Input {...f.bind('modelNo')} /></Field>
        <Field label="材质"><Input {...f.bind('material')} /></Field>
        <Field label="采购方式"><Select {...f.bind('procurement')} placeholder={`按品牌（${brand.defaultProcurement}）`} options={Object.entries(PROCUREMENT)} /></Field>
        <Field label="稀缺度" hint="影响报价规则的稀缺加价"><Select {...f.bind('scarcity')} options={[['0', '普通'], ['1', '★'], ['2', '★★'], ['3', '★★★']]} /></Field>
        <Field label="官网链接" wide><Input {...f.bind('sourceUrl')} /></Field>
      </FormGrid>
      <div className="strong">规格（颜色 / 尺码 / 官网含税价）</div>
      {skus.map((s, i) => (
        <div key={i} className="form-grid" style={{ gridTemplateColumns: 'repeat(4, minmax(0, 1fr)) auto', alignItems: 'end' }}>
          <Field label="颜色"><Input value={s.color} onChange={(e) => setSku(i, 'color', e.target.value)} /></Field>
          <Field label="尺码"><Input value={s.size} onChange={(e) => setSku(i, 'size', e.target.value)} /></Field>
          <Field label="编码"><Input value={s.skuCode} onChange={(e) => setSku(i, 'skuCode', e.target.value)} /></Field>
          <Field label="官网含税价"><Input type="number" min={0} value={s.listPrice} onChange={(e) => setSku(i, 'listPrice', e.target.value)} /></Field>
          <Btn kind="link" onClick={() => setSkus((l) => l.filter((_, j) => j !== i))} disabled={skus.length === 1}>删除</Btn>
        </div>
      ))}
      <div><Btn className="btn-sm" onClick={() => setSkus((l) => [...l, { color: '', size: '', skuCode: '', listPrice: '' }])}>+ 加规格</Btn></div>
    </Modal>
  );
}

export function ProductDetail() {
  const id = Number(useParams().id);
  const { can } = useAuth();
  const merch = can('merchandiser');
  const { data: p, error, reload } = useLoad(() => api.get<Product & { skus: Sku[] }>(`/admin/products/${id}`), [id]);
  const { data: brand } = useLoad(() => (p ? api.get<Brand>(`/admin/brands/${p.brandId}`) : Promise.resolve(undefined)), [p?.brandId]);
  const { data: rules } = useLoad(() => (p ? api.get<Rule[]>(`/admin/price-rules?brandId=${p.brandId}`) : Promise.resolve([])), [p?.brandId]);
  const { data: tree } = useLoad(loadCategories);
  const [edit, setEdit] = useState<Sku | 'new' | null>(null);
  const [editing, setEditing] = useState(false);
  const { run, busy } = useAction();
  if (error) return <Page title="款式"><ErrorBox error={error} /></Page>;
  if (!p) return <Page title="款式">加载中…</Page>;
  const wf = brand ? wholesaleFactor(rules, brand.id) : undefined;
  const cat = tree?.flatMap((t) => t.children.map((c) => ({ ...c, top: t.name }))).find((c) => c.id === p.categoryId);
  const priced = p.skus.some((s) => s.listPrice);
  const blockers = [!p.categoryId && '还没有选分类', !priced && '没有带官网价的规格', !p.active && '款式已停用'].filter(Boolean) as string[];
  const setListed = async (listed: boolean) => { if (await run(() => api.patch(`/admin/products/${id}`, { listed }), listed ? '已上架到商城' : '已下架')) reload(); };
  return (
    <Page crumbs={[{ to: '/products', label: '商品库' }, ...(brand ? [{ to: `/brands/${brand.id}`, label: brand.nameZh }] : [])]}
      title={<>{p.nameZh ?? p.name} {p.listed ? <Tag tone="green">已上架</Tag> : <Tag>未上架</Tag>}{!p.active && <Tag tone="red">停用</Tag>}</>}
      sub={[p.nameZh && p.name, p.series, p.modelNo, p.material].filter(Boolean).join(' · ') || undefined}
      actions={merch && <>
        <Btn onClick={() => setEditing(true)}>编辑款式</Btn>
        <Btn onClick={() => setEdit('new')}>+ 加规格</Btn>
        {p.listed ? <Btn disabled={busy} onClick={() => setListed(false)}>下架</Btn> : <Btn kind="primary" disabled={busy || blockers.length > 0} onClick={() => setListed(true)}>上架到商城</Btn>}
      </>}>
      {!p.listed && blockers.length > 0 && <Note tone="warn">还不能上架：{blockers.join('、')}。</Note>}
      <div className="cols">
        <Card className="grow2" title="商城展示">
          <div className="img-row" style={{ marginBottom: 14 }}>
            {p.images.length === 0 && <span className="muted">还没有图片（没有图片也能上架，商城会显示占位图）</span>}
            {p.images.map((u, i) => <a key={u + i} href={u} target="_blank" rel="noreferrer noopener" title={i === 0 ? '主图' : undefined}><Thumb src={u} size={88} alt={`${p.name} 图 ${i + 1}`} /></a>)}
          </div>
          <KV cols={3} items={[
            ['分类', cat ? `${cat.top} › ${cat.name}` : <span className="wait">未分类</span>],
            ['标签', p.tags.length ? <span className="row-gap" style={{ gap: 4 }}>{p.tags.map((t) => <StatusTag key={t} map={PRODUCT_TAG} value={t} />)}</span> : '—'],
            ['上架时间', dt(p.listedAt)],
            ['采购方式', p.procurement ? PROCUREMENT[p.procurement] : brand ? `按品牌（${PROCUREMENT[brand.defaultProcurement]}）` : '—'],
            ['稀缺度', p.scarcity ? '★'.repeat(p.scarcity) : '普通'],
            ['官网', p.sourceUrl ? <a href={p.sourceUrl} target="_blank" rel="noreferrer noopener">打开官网页面</a> : '—'],
          ]} />
          {p.description && <p style={{ margin: '14px 0 0', whiteSpace: 'pre-wrap', lineHeight: 1.7 }}>{p.description}</p>}
        </Card>
      </div>
      <Card title="规格与官网价" extra={<span className="muted">改官网价会自动记录价格历史</span>}>
        <Table<Sku>
          rows={p.skus}
          rowKey={(s) => s.id}
          empty="还没有规格"
          cols={[
            { title: '规格', render: (s) => skuLabel(s) },
            { title: '官网含税价', align: 'right', render: (s) => yen(s.listPrice) },
            { title: '同行供货价（参考）', align: 'right', render: (s) => (s.listPrice && wf ? `${yen(Math.round(s.listPrice * wf))}（${factor(wf)}）` : '—') },
            { title: '库存', render: (s) => ({ unknown: '未知', in_stock: '有货', out_of_stock: '缺货' } as Record<string, string>)[s.stockStatus] ?? s.stockStatus },
            { title: '', render: (s) => merch && <Btn kind="link" onClick={() => setEdit(s)}>编辑</Btn> },
          ]}
        />
      </Card>
      <SkuModal key={edit === 'new' ? 'new' : edit?.id ?? 'none'} sku={edit} productId={id} onClose={() => setEdit(null)} onDone={() => { setEdit(null); reload(); }} />
      <ProductEdit key={`${p.id}-${editing}`} open={editing} product={p} tree={tree} brand={brand} onClose={() => setEditing(false)} onDone={() => { setEditing(false); reload(); }} />
    </Page>
  );
}

function ProductEdit({ open, product: p, tree, brand, onClose, onDone }: { open: boolean; product: Product; tree?: CategoryNode[]; brand?: Brand; onClose(): void; onDone(): void }) {
  const f = useForm({
    name: p.name, nameZh: p.nameZh ?? '', series: p.series ?? '', modelNo: p.modelNo ?? '', material: p.material ?? '', sourceUrl: p.sourceUrl ?? '',
    procurement: p.procurement ?? '', scarcity: String(p.scarcity), categoryId: p.categoryId ? String(p.categoryId) : '',
    images: p.images.join('\n'), description: p.description ?? '', active: p.active ? '1' : '0',
  });
  const [tags, setTags] = useState<string[]>(p.tags);
  const { run, busy } = useAction();
  const images = f.v.images.split(/[\n|]+/).map((s) => s.trim()).filter(Boolean);
  const badImage = images.find((u) => !/^https?:\/\//i.test(u));
  const submit = async () => {
    const r = await run(() => api.patch(`/admin/products/${p.id}`, {
      name: f.v.name.trim(), nameZh: str(f.v.nameZh) ?? null, series: str(f.v.series) ?? null, modelNo: str(f.v.modelNo) ?? null, material: str(f.v.material) ?? null,
      sourceUrl: str(f.v.sourceUrl) ?? null, procurement: str(f.v.procurement) ?? null, scarcity: num(f.v.scarcity),
      categoryId: num(f.v.categoryId) ?? null, images, tags, description: str(f.v.description) ?? null, active: f.v.active === '1',
    }), '已保存');
    if (r) onDone();
  };
  return (
    <Modal title="编辑款式" open={open} onClose={onClose} width={760} footer={<><Btn onClick={onClose}>取消</Btn><Btn kind="primary" disabled={busy || !f.v.name.trim() || !!badImage} onClick={submit}>保存</Btn></>}>
      <FormGrid>
        <Field label="款式名称（官网原名）"><Input {...f.bind('name')} /></Field>
        <Field label="中文名" hint="给国内客户看，报价单和订单用这个"><Input {...f.bind('nameZh')} /></Field>
        <Field label="系列"><Input {...f.bind('series')} /></Field>
        <Field label="型号"><Input {...f.bind('modelNo')} /></Field>
        <Field label="分类"><CategorySelect tree={tree} value={f.v.categoryId} onChange={(v) => f.setV((s) => ({ ...s, categoryId: v }))} placeholder="未分类" /></Field>
        <Field label="材质"><Input {...f.bind('material')} /></Field>
        <Field label="采购方式"><Select {...f.bind('procurement')} placeholder={`按品牌（${brand?.defaultProcurement ?? '—'}）`} options={Object.entries(PROCUREMENT)} /></Field>
        <Field label="稀缺度"><Select {...f.bind('scarcity')} options={[['0', '普通'], ['1', '★'], ['2', '★★'], ['3', '★★★']]} /></Field>
        <Field label="状态" hint="停用后不能下单，也不在商城显示"><Select {...f.bind('active')} options={[['1', '启用'], ['0', '停用']]} /></Field>
        <Field label="标签" wide>
          <span className="row-gap">
            {Object.entries(PRODUCT_TAG).map(([k, [label]]) => (
              <label key={k} className="check"><input type="checkbox" checked={tags.includes(k)} onChange={(e) => setTags((t) => (e.target.checked ? [...t, k] : t.filter((x) => x !== k)))} />{label}</label>
            ))}
          </span>
        </Field>
        <Field label="图片链接" wide hint={badImage ? <span className="bad">"{badImage.slice(0, 40)}" 需以 http(s):// 开头</span> : '每行一个链接，第一张是主图'}>
          <TextArea rows={4} {...f.bind('images')} placeholder="https://…" style={{ fontSize: 12 }} />
        </Field>
        {images.length > 0 && !badImage && <div className="field-wide img-row">{images.slice(0, 12).map((u, i) => <Thumb key={u + i} src={u} size={64} />)}</div>}
        <Field label="官网链接" wide><Input {...f.bind('sourceUrl')} /></Field>
        <Field label="商品说明" wide><TextArea rows={4} {...f.bind('description')} /></Field>
      </FormGrid>
    </Modal>
  );
}

function SkuModal({ sku, productId, onClose, onDone }: { sku: Sku | 'new' | null; productId: number; onClose(): void; onDone(): void }) {
  const s = sku && sku !== 'new' ? sku : undefined;
  const f = useForm({ color: s?.color ?? '', size: s?.size ?? '', skuCode: s?.skuCode ?? '', listPrice: s?.listPrice ? String(s.listPrice) : '', stockStatus: s?.stockStatus ?? 'unknown' });
  const { run, busy } = useAction();
  const submit = async () => {
    const body = { color: str(f.v.color), size: str(f.v.size), skuCode: str(f.v.skuCode), listPrice: num(f.v.listPrice), stockStatus: f.v.stockStatus };
    const r = await run(() => (s ? api.patch(`/admin/skus/${s.id}`, body) : api.post(`/admin/products/${productId}/skus`, body)), '已保存');
    if (r) onDone();
  };
  return (
    <Modal title={s ? '编辑规格' : '加规格'} open={!!sku} onClose={onClose} footer={<><Btn onClick={onClose}>取消</Btn><Btn kind="primary" disabled={busy} onClick={submit}>保存</Btn></>}>
      <FormGrid>
        <Field label="颜色"><Input {...f.bind('color')} /></Field>
        <Field label="尺码"><Input {...f.bind('size')} /></Field>
        <Field label="编码"><Input {...f.bind('skuCode')} /></Field>
        <Field label="官网含税价（日元）"><Input type="number" min={0} {...f.bind('listPrice')} /></Field>
        <Field label="库存"><Select {...f.bind('stockStatus')} options={[['unknown', '未知'], ['in_stock', '有货'], ['out_of_stock', '缺货']]} /></Field>
      </FormGrid>
    </Modal>
  );
}
