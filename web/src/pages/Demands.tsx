import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, qs } from '../api';
import { useAuth } from '../auth';
import { CUSTOMER_TYPE, DEMAND_STATUS, dt, factor, pct, PROCUREMENT, yen } from '../format';
import { BrandSelect, CustomerSelect, SkuPicker } from '../pickers';
import {
  Btn, Card, ErrorBox, Field, FormGrid, Input, KV, Modal, Note, num, Page, ReasonModal, Select, str, StatusTag, Table, Tabs, Tag,
  TextArea, useAction, useForm, useLoad,
} from '../ui';

interface Demand {
  id: number; requestNo: string; customerId: number; customerName: string; customerType: string; brandId: number | null; brandName: string | null;
  description: string; images: string[] | null; links: string[] | null; qty: number; maxPrice: number | null; status: string;
  assigneeId: number | null; skuId: number | null; listPrice: number | null; unitPrice: number | null; priceFactor: number | null;
  procurement: string | null; estMargin: number | null; quoteNote: string | null; quotedAt: string | null; orderId: number | null;
  closeReason: string | null; createdAt: string;
}
const QUOTE_VALID_HOURS = 24;
const quoteExpired = (d: Demand) => !d.quotedAt || Date.now() - new Date(d.quotedAt).getTime() > QUOTE_VALID_HOURS * 3600 * 1000;

export function Demands() {
  const nav = useNavigate();
  const { me, can } = useAuth();
  const [tab, setTab] = useState<'active' | 'mine' | 'open' | 'quoted' | 'waiting' | 'ordered' | 'closed'>('active');
  const [creating, setCreating] = useState(false);
  const path = tab === 'active' ? '' : tab === 'mine' ? qs({ mine: 1 }) : qs({ status: tab });
  const { data, error, reload } = useLoad(() => api.get<Demand[]>(`/admin/demands${path}`), [path]);

  return (
    <Page title="需求单" sub="客户发来图片或链接 → 认领 → 找到商品后报价 → 客户确认后转订单；暂时买不到的进入排队（按登记先后）"
      actions={can('cs', 'wholesale_manager') && <Btn kind="primary" onClick={() => setCreating(true)}>+ 登记需求</Btn>}>
      <Card>
        <Tabs<typeof tab> value={tab} onChange={setTab} items={[['active', '处理中'], ['mine', '我负责的'], ['open', '待报价'], ['quoted', '已报价'], ['waiting', '排队中'], ['ordered', '已下单'], ['closed', '已关闭']]} />
        <ErrorBox error={error} />
        <div style={{ marginTop: 8 }}>
          <Table<Demand>
            rows={data}
            rowKey={(d) => d.id}
            onRow={(d) => nav(`/demands/${d.id}`)}
            cols={[
              { title: '单号', render: (d) => <b>{d.requestNo}</b> },
              { title: '状态', render: (d) => <StatusTag map={DEMAND_STATUS} value={d.status} /> },
              { title: '客户', render: (d) => <>{d.customerName} <span className="muted">· {CUSTOMER_TYPE[d.customerType]}</span></> },
              { title: '品牌', render: (d) => d.brandName ?? '—' },
              { title: '需求', render: (d) => <span style={{ whiteSpace: 'normal', display: 'block', maxWidth: 360 }}>{d.description}</span> },
              { title: '数量', align: 'right', render: (d) => d.qty },
              { title: '心理价', align: 'right', render: (d) => yen(d.maxPrice) },
              { title: '报价', align: 'right', render: (d) => (d.unitPrice ? <>{yen(d.unitPrice)}{d.status === 'quoted' && quoteExpired(d) && <div><Tag tone="red">已过期</Tag></div>}</> : '—') },
              { title: '负责人', render: (d) => (d.assigneeId ? (d.assigneeId === me?.id ? '我' : '已认领') : <span className="muted">未认领</span>) },
              { title: '登记时间', render: (d) => dt(d.createdAt) },
            ]}
          />
        </div>
      </Card>
      <CreateDemand open={creating} onClose={() => setCreating(false)} onDone={(id) => { setCreating(false); reload(); nav(`/demands/${id}`); }} />
    </Page>
  );
}

function CreateDemand({ open, onClose, onDone }: { open: boolean; onClose(): void; onDone(id: number): void }) {
  const f = useForm({ customerId: '', brandId: '', description: '', images: '', links: '', qty: '1', maxPrice: '' });
  const { run, busy } = useAction();
  const lines = (s: string) => s.split('\n').map((x) => x.trim()).filter(Boolean);
  const submit = async () => {
    const d = await run(() => api.post<Demand>('/admin/demands', {
      customerId: num(f.v.customerId), brandId: num(f.v.brandId), description: f.v.description.trim(),
      images: lines(f.v.images), links: lines(f.v.links), qty: num(f.v.qty), maxPrice: num(f.v.maxPrice),
    }), '需求已登记');
    if (d) { f.reset(); onDone(d.id); }
  };
  return (
    <Modal title="登记需求" open={open} onClose={onClose} width={640} footer={<>
      <Btn onClick={onClose}>取消</Btn><Btn kind="primary" disabled={busy || !f.v.customerId || !f.v.description.trim()} onClick={submit}>保存</Btn>
    </>}>
      <FormGrid>
        <CustomerSelect value={f.v.customerId} onChange={(v) => f.setV((s) => ({ ...s, customerId: v }))} />
        <BrandSelect value={f.v.brandId} onChange={(v) => f.setV((s) => ({ ...s, brandId: v }))} placeholder="不确定" />
        <Field label="数量"><Input type="number" min={1} {...f.bind('qty')} /></Field>
        <Field label="客户心理价（日元）"><Input type="number" min={0} {...f.bind('maxPrice')} /></Field>
        <Field label="需求描述" wide><TextArea {...f.bind('description')} placeholder="客户原话：款式、颜色、尺码、五金……" /></Field>
        <Field label="图片（每行一个文件名或链接）" wide hint="文件上传在后续版本接入对象存储，目前先记录微信图片文件名或链接"><TextArea {...f.bind('images')} /></Field>
        <Field label="商品链接（每行一个）" wide><TextArea {...f.bind('links')} /></Field>
      </FormGrid>
    </Modal>
  );
}

export function DemandDetail() {
  const id = Number(useParams().id);
  const nav = useNavigate();
  const { me, can } = useAuth();
  const { data: d, error, reload } = useLoad(() => api.get<Demand>(`/admin/demands/${id}`), [id]);
  const { run, busy } = useAction();
  const [modal, setModal] = useState<null | 'quote' | 'wait' | 'close' | 'convert'>(null);
  const [over, setOver] = useState(false);

  if (error) return <Page title="需求单"><ErrorBox error={error} /></Page>;
  if (!d) return <Page title="需求单">加载中…</Page>;
  const act = async <T,>(fn: () => Promise<T>, ok: string) => { const r = await run(fn, ok); if (r) { setModal(null); reload(); } return r; };
  const editable = ['open', 'quoted', 'waiting'].includes(d.status);
  const expired = quoteExpired(d);

  return (
    <Page
      crumbs={[{ to: '/demands', label: '需求单' }]}
      title={<>{d.requestNo} <StatusTag map={DEMAND_STATUS} value={d.status} /></>}
      sub={`${d.customerName} · ${CUSTOMER_TYPE[d.customerType]} · 登记于 ${dt(d.createdAt)}`}
      actions={editable && <>
        {d.assigneeId !== me?.id && <Btn disabled={busy} onClick={() => act(() => api.post(`/admin/demands/${id}/claim`), '已认领')}>认领</Btn>}
        <Btn kind={d.status === 'quoted' ? 'default' : 'primary'} onClick={() => setModal('quote')}>{d.status === 'quoted' ? '重新报价' : '报价'}</Btn>
        {d.status === 'quoted' && can('cs', 'wholesale_manager') && <Btn kind="primary" disabled={expired} title={expired ? '报价已超过 24 小时，请重新报价' : undefined} onClick={() => setModal('convert')}>转订单</Btn>}
        {d.status !== 'waiting' && <Btn onClick={() => setModal('wait')}>暂时买不到 · 排队</Btn>}
        <Btn kind="danger" onClick={() => setModal('close')}>关闭</Btn>
      </>}
    >
      {over && <Note tone="warn">报价超过了客户心理价 {yen(d.maxPrice)}，请先和客户确认。</Note>}
      {d.status === 'quoted' && expired && <Note tone="warn">报价已超过 {QUOTE_VALID_HOURS} 小时（官网价和商场折扣可能已变），请重新报价后再转订单。</Note>}
      <div className="cols">
        <Card className="grow2" title="客户需求">
          <KV items={[
            ['品牌', d.brandName ?? '未确定'], ['数量', d.qty], ['客户心理价', yen(d.maxPrice)], ['负责人', d.assigneeId ? (d.assigneeId === me?.id ? '我' : `员工 #${d.assigneeId}`) : '未认领'],
          ]} cols={4} />
          <div className="divider" style={{ margin: '14px 0' }} />
          <div style={{ whiteSpace: 'pre-wrap', lineHeight: 1.7 }}>{d.description}</div>
          {!!d.images?.length && <p className="muted">图片：{d.images.join('、')}</p>}
          {!!d.links?.length && <div className="muted">链接：{d.links.map((l) => <div key={l}>{/^https?:\/\//.test(l) ? <a href={l} target="_blank" rel="noreferrer noopener">{l}</a> : l}</div>)}</div>}
        </Card>
        <Card className="grow1" title="报价">
          {d.unitPrice ? (
            <>
              <div className="line-row"><span>官网含税价</span><b>{yen(d.listPrice)}</b></div>
              <div className="line-row"><span>供货系数</span><b>{factor(d.priceFactor)}</b></div>
              <div className="line-row"><span>客户单价</span><b>{yen(d.unitPrice)}</b></div>
              <div className="line-row"><span>采购方式</span><b>{d.procurement ? PROCUREMENT[d.procurement] : '—'}</b></div>
              {d.estMargin !== null && <div className="line-row"><span>预估净利</span><b className={d.estMargin < 0 ? 'bad' : 'ok'}>{pct(d.estMargin)}</b></div>}
              <div className="line-row"><span>报价时间</span><span>{dt(d.quotedAt)}</span></div>
              {d.quoteNote && <p className="muted">{d.quoteNote}</p>}
            </>
          ) : <p className="muted">还没有报价。找到商品后点"报价"，系统自动算价和利润。</p>}
          {d.orderId && <p><Link to={`/orders/${d.orderId}`}>查看订单 →</Link></p>}
          {d.closeReason && <p className="muted">关闭原因：{d.closeReason}</p>}
        </Card>
      </div>

      <QuoteModal open={modal === 'quote'} demand={d} onClose={() => setModal(null)} onSubmit={async (b) => {
        const r = await act(() => api.post<{ overMaxPrice: boolean }>(`/admin/demands/${id}/quote`, b), '已报价');
        if (r) setOver(r.overMaxPrice);
      }} />
      <ConvertModal open={modal === 'convert'} demand={d} onClose={() => setModal(null)} onSubmit={async (b) => {
        const o = await act(() => api.post<{ id: number }>(`/admin/demands/${id}/convert`, b), '已转为订单');
        if (o) nav(`/orders/${o.id}`);
      }} />
      <ReasonModal title="暂时买不到，进入排队" label="备注（如配货条件）" required={false} open={modal === 'wait'} onClose={() => setModal(null)}
        onSubmit={(note) => act(() => api.post(`/admin/demands/${id}/wait`, { note: note || undefined }), '已进入排队')} />
      <ReasonModal title="关闭需求单" open={modal === 'close'} danger onClose={() => setModal(null)}
        onSubmit={(reason) => act(() => api.post(`/admin/demands/${id}/close`, { reason }), '已关闭')} />
    </Page>
  );
}

function QuoteModal({ open, demand, onClose, onSubmit }: { open: boolean; demand: Demand; onClose(): void; onSubmit(b: object): void }) {
  const [brandId, setBrandId] = useState(demand.brandId ? String(demand.brandId) : '');
  const [sku, setSku] = useState<{ skuId?: number }>({});
  const f = useForm({ listPrice: '', override: '', procurement: '', note: '' });
  const ok = sku.skuId || (brandId && num(f.v.listPrice));
  return (
    <Modal title="报价" open={open} onClose={onClose} width={680} footer={<>
      <Btn onClick={onClose}>取消</Btn>
      <Btn kind="primary" disabled={!ok} onClick={() => onSubmit({
        skuId: sku.skuId, brandId: sku.skuId ? undefined : num(brandId), listPrice: sku.skuId ? undefined : num(f.v.listPrice),
        unitPriceOverride: num(f.v.override), procurement: str(f.v.procurement), note: str(f.v.note),
      })}>计算并保存报价</Btn>
    </>}>
      <p className="muted" style={{ margin: 0 }}>商品库里有的直接选规格；没有的选品牌并填官网含税价。</p>
      <FormGrid>
        <SkuPicker brandId={brandId} onBrand={setBrandId} onSku={setSku} />
        {!sku.skuId && <Field label="官网含税价（日元）"><Input type="number" min={0} {...f.bind('listPrice')} /></Field>}
        <Field label="采购方式"><Select {...f.bind('procurement')} placeholder="按品牌默认" options={Object.entries(PROCUREMENT)} /></Field>
        <Field label="手工单价" hint="零售未设上浮规则时必填"><Input type="number" min={0} {...f.bind('override')} /></Field>
        <Field label="报价备注" wide><Input {...f.bind('note')} placeholder="如：伊势丹有货，黑色金扣" /></Field>
      </FormGrid>
    </Modal>
  );
}

function ConvertModal({ open, demand, onClose, onSubmit }: { open: boolean; demand: Demand; onClose(): void; onSubmit(b: object): void }) {
  const f = useForm({ payMode: demand.customerType === 'wholesale' ? 'credit' : 'full', route: '' });
  return (
    <Modal title="转为订单" open={open} onClose={onClose} footer={<>
      <Btn onClick={onClose}>取消</Btn><Btn kind="primary" onClick={() => onSubmit({ payMode: f.v.payMode, route: str(f.v.route) })}>创建订单</Btn>
    </>}>
      <p style={{ margin: 0 }}>{demand.description}</p>
      <p className="muted" style={{ margin: 0 }}>单价 {yen(demand.unitPrice)} × {demand.qty} = <b>{yen((demand.unitPrice ?? 0) * demand.qty)}</b>（邮费另计）</p>
      <FormGrid>
        <Field label="付款方式"><Select {...f.bind('payMode')} options={[['full', '先付款'], ['credit', '授信']]} /></Field>
        <Field label="发货方式"><Select {...f.bind('route')} placeholder="稍后决定" options={[['jp_direct', '日本直邮'], ['cbec', '跨境电商'], ['hk_transit', '香港中转']]} /></Field>
      </FormGrid>
    </Modal>
  );
}
