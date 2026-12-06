import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { day, dt, ROUTE, yen } from '../format';
import {
  Btn, Card, ErrorBox, Field, FormGrid, Input, Modal, Note, num, Page, Select, str, Table, Tabs, Tag, TextArea, useAction, useForm, useLoad,
} from '../ui';

interface Warehouse { id: number; code: string; name: string; country: string }
interface PendingIn {
  purchaseRecordId: number; storeName: string; paidAmount: number; purchasedAt: string; orderItemId: number; orderId: number; orderNo: string;
  description: string; qty: number; taskNo: string | null; buyerName: string | null;
}
interface PendingShip {
  inbound: { id: number; barcode: string; qcStatus: string; photos: string[] | null; receivedAt: string };
  orderId: number; orderNo: string; route: string | null; customerName: string; description: string; warehouse: string; balanceDue: number;
}
interface Shipment {
  id: number; shipmentNo: string; route: string; carrier: string; trackingNo: string | null; exporterName: string; exportDeclarationNo: string | null;
  declaredValue: number | null; insured: boolean; shippedAt: string; deliveredAt: string | null; itemCount: number;
}
type TabKey = 'inbound' | 'ship' | 'shipments';

const lines = (s: string) => s.split('\n').map((x) => x.trim()).filter(Boolean);

export function Warehouse() {
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const tab = (params.get('tab') as TabKey) ?? (can('warehouse') ? 'inbound' : 'shipments');
  const { data: warehouses } = useLoad(() => api.get<Warehouse[]>('/admin/warehouses'));
  const items: [TabKey, string][] = can('warehouse') ? [['inbound', '待入库'], ['ship', '待发货'], ['shipments', '发货单']] : [['shipments', '发货单']];
  return (
    <Page title="仓库 / 物流" sub="凭证核验通过的商品入库质检 → 按订单合箱发货（出口人固定为本公司）→ 补录出口许可书和运单号后退税台账自动可申报">
      <Tabs value={tab} onChange={(t) => setParams({ tab: t })} items={items} />
      {tab === 'inbound' && <InboundTab warehouses={warehouses ?? []} />}
      {tab === 'ship' && <ShipTab warehouses={warehouses ?? []} orderId={Number(params.get('order')) || undefined} />}
      {tab === 'shipments' && <ShipmentsTab highlight={Number(params.get('shipment')) || undefined} />}
    </Page>
  );
}

function InboundTab({ warehouses }: { warehouses: Warehouse[] }) {
  const { data, error, reload } = useLoad(() => api.get<PendingIn[]>('/admin/purchase-records/pending-inbound'));
  const [cur, setCur] = useState<PendingIn>();
  const { run, busy } = useAction();
  const f = useForm({ warehouseCode: 'JP-TYO', qcStatus: 'passed', qcNote: '', photos: '' });
  const submit = async () => {
    const r = await run(() => api.post<{ barcode: string }>('/admin/inbounds', {
      purchaseRecordId: cur!.purchaseRecordId, warehouseCode: f.v.warehouseCode, qcStatus: f.v.qcStatus, qcNote: str(f.v.qcNote), photos: lines(f.v.photos),
    }));
    if (r) { setCur(undefined); f.reset(); reload(); }
  };
  return (
    <Card>
      <ErrorBox error={error} />
      <Table<PendingIn>
        rows={data}
        rowKey={(r) => r.purchaseRecordId}
        empty="没有待入库的商品"
        cols={[
          { title: '订单', render: (r) => <Link to={`/orders/${r.orderId}`}>{r.orderNo}</Link> },
          { title: '商品', render: (r) => <span style={{ whiteSpace: 'normal', display: 'block', maxWidth: 300 }}>{r.description}{r.qty > 1 && ` × ${r.qty}`}</span> },
          { title: '买手 / 任务', render: (r) => (r.taskNo ? `${r.buyerName ?? '—'} · ${r.taskNo}` : <Tag tone="purple">员工登记</Tag>) },
          { title: '购买店铺', render: (r) => r.storeName },
          { title: '购买时间', render: (r) => dt(r.purchasedAt) },
          { title: '实付', align: 'right', render: (r) => yen(r.paidAmount) },
          { title: '操作', render: (r) => <Btn className="btn-sm" kind="primary" onClick={() => setCur(r)}>入库质检</Btn> },
        ]}
      />
      <Modal title={`入库质检：${cur?.description ?? ''}`} open={!!cur} onClose={() => setCur(undefined)} footer={<>
        <Btn onClick={() => setCur(undefined)}>取消</Btn><Btn kind="primary" disabled={busy} onClick={submit}>确认入库</Btn>
      </>}>
        <FormGrid>
          <Field label="仓库"><Select {...f.bind('warehouseCode')} options={warehouses.map((w) => [w.code, `${w.name}（${w.code}）`])} /></Field>
          <Field label="质检结果"><Select {...f.bind('qcStatus')} options={[['passed', '通过'], ['failed', '不通过（不能发货）']]} /></Field>
          <Field label="质检照片（每行一个文件名）" wide hint="拍照上传在后续版本接入对象存储"><TextArea {...f.bind('photos')} /></Field>
          <Field label="质检备注" wide><Input {...f.bind('qcNote')} placeholder="如：外盒轻微压痕，商品完好" /></Field>
        </FormGrid>
        <p className="muted" style={{ margin: 0 }}>入库后自动生成条码，商品状态变为"已入库"，买手任务计为已交货（可结算佣金）。</p>
      </Modal>
    </Card>
  );
}

function ShipTab({ warehouses, orderId }: { warehouses: Warehouse[]; orderId?: number }) {
  const [wh, setWh] = useState('JP-TYO');
  const { data, error, reload } = useLoad(() => api.get<PendingShip[]>(`/admin/inbounds/pending-shipment?warehouse=${wh}`), [wh]);
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [open, setOpen] = useState(false);
  const { run, busy } = useAction();
  const f = useForm({ route: 'jp_direct', carrier: 'EMS', trackingNo: '', exportDeclarationNo: '', declaredValue: '', insured: false as boolean });

  // 从订单详情跳转过来时，默认勾选该订单的全部商品
  useEffect(() => {
    if (!data) return;
    const pre = orderId ? data.filter((r) => r.orderId === orderId) : [];
    setSel(new Set(pre.map((r) => r.inbound.id)));
    if (pre[0]?.route) f.setV((s) => ({ ...s, route: pre[0].route! }));
  }, [data, orderId]); // eslint-disable-line react-hooks/exhaustive-deps

  const groups = useMemo(() => {
    const m = new Map<number, PendingShip[]>();
    for (const r of data ?? []) m.set(r.orderId, [...(m.get(r.orderId) ?? []), r]);
    return [...m.values()];
  }, [data]);
  const toggle = (ids: number[], on: boolean) => setSel((s) => { const n = new Set(s); ids.forEach((i) => (on ? n.add(i) : n.delete(i))); return n; });

  const submit = async () => {
    const r = await run(() => api.post<{ shipmentNo: string }>('/admin/shipments', {
      inboundIds: [...sel], route: f.v.route, warehouseCode: wh, carrier: f.v.carrier.trim(), trackingNo: str(f.v.trackingNo),
      exportDeclarationNo: str(f.v.exportDeclarationNo), declaredValue: num(f.v.declaredValue), insured: f.v.insured,
    }));
    if (r) { setOpen(false); f.reset(); setSel(new Set()); reload(); }
  };

  return (
    <Card title="待发货（已入库、质检通过）" extra={<div className="row-gap">
      <Select aria-label="仓库" value={wh} onChange={(e) => setWh(e.target.value)} options={warehouses.map((w) => [w.code, w.name])} style={{ width: 'auto' }} />
      <Btn kind="primary" disabled={!sel.size} onClick={() => setOpen(true)}>登记发货（{sel.size} 件）</Btn>
    </div>}>
      <ErrorBox error={error} />
      {groups.length === 0 && data && <p className="muted">没有待发货的商品。</p>}
      {groups.map((g) => {
        const ids = g.filter((r) => !(r.balanceDue > 0)).map((r) => r.inbound.id); // 尾款未清的不能选
        const all = ids.length > 0 && ids.every((i) => sel.has(i));
        return (
          <div key={g[0].orderId} style={{ borderTop: '1px solid var(--line2)', padding: '10px 0' }}>
            <label className="check strong">
              <input type="checkbox" checked={all} onChange={(e) => toggle(ids, e.target.checked)} />
              <Link to={`/orders/${g[0].orderId}`}>{g[0].orderNo}</Link> · {g[0].customerName} · {g[0].route ? ROUTE[g[0].route] : '发货方式未定'} · {g.length} 件
            </label>
            <div style={{ paddingLeft: 24, marginTop: 6 }}>
              {g.map((r) => (
                <label key={r.inbound.id} className="check" style={{ display: 'flex', padding: '3px 0' }}>
                  <input type="checkbox" disabled={r.balanceDue > 0} checked={sel.has(r.inbound.id)} onChange={(e) => toggle([r.inbound.id], e.target.checked)} />
                  {r.description} <span className="muted">· {r.inbound.barcode} · 入库 {day(r.inbound.receivedAt)}</span>
                  {r.balanceDue > 0 && <Tag tone="amber">尾款未清 {yen(r.balanceDue)}</Tag>}
                </label>
              ))}
            </div>
          </div>
        );
      })}
      <Modal title={`登记发货（${sel.size} 件）`} open={open} onClose={() => setOpen(false)} footer={<>
        <Btn onClick={() => setOpen(false)}>取消</Btn><Btn kind="primary" disabled={busy || !f.v.carrier} onClick={submit}>确认发货</Btn>
      </>}>
        <FormGrid>
          <Field label="发货方式"><Select {...f.bind('route')} options={Object.entries(ROUTE)} /></Field>
          <Field label="承运商"><Input {...f.bind('carrier')} list="carriers" /><datalist id="carriers"><option value="EMS" /><option value="DHL" /><option value="FedEx" /><option value="ヤマト運輸" /><option value="佐川急便" /></datalist></Field>
          <Field label="运单号"><Input {...f.bind('trackingNo')} /></Field>
          <Field label="出口许可书编号"><Input {...f.bind('exportDeclarationNo')} /></Field>
          <Field label="申报价值（日元）"><Input type="number" min={0} {...f.bind('declaredValue')} /></Field>
          <Field label="保险"><label className="check"><input type="checkbox" {...f.check('insured')} />投保</label></Field>
        </FormGrid>
        <Note>出口人固定为本公司（退税要求）。运单号、出口许可书可以发货后再补录，补齐后退税台账自动变为"可申报"。</Note>
      </Modal>
    </Card>
  );
}

function ShipmentsTab({ highlight }: { highlight?: number }) {
  const { can } = useAuth();
  const [missing, setMissing] = useState(!!highlight);
  const { data, error, reload } = useLoad(() => api.get<Shipment[]>(`/admin/shipments${missing ? '?missingDocs=1' : ''}`), [missing]);
  const [cur, setCur] = useState<Shipment>();
  const { run, busy } = useAction();
  const f = useForm({ trackingNo: '', exportDeclarationNo: '', deliveredAt: '' });
  useEffect(() => { if (highlight && data) { const s = data.find((x) => x.id === highlight); if (s) openEdit(s); } }, [highlight, data]); // eslint-disable-line react-hooks/exhaustive-deps
  const openEdit = (s: Shipment) => { setCur(s); f.setV({ trackingNo: s.trackingNo ?? '', exportDeclarationNo: s.exportDeclarationNo ?? '', deliveredAt: s.deliveredAt?.slice(0, 10) ?? '' }); };
  const submit = async () => {
    const r = await run(() => api.patch(`/admin/shipments/${cur!.id}`, {
      trackingNo: str(f.v.trackingNo), exportDeclarationNo: str(f.v.exportDeclarationNo), deliveredAt: str(f.v.deliveredAt),
    }), '已保存，退税台账已更新');
    if (r) { setCur(undefined); reload(); }
  };
  return (
    <Card extra={<label className="check"><input type="checkbox" checked={missing} onChange={(e) => setMissing(e.target.checked)} />只看缺单据</label>} title="发货单">
      <ErrorBox error={error} />
      <Table<Shipment>
        rows={data}
        rowKey={(s) => s.id}
        rowClass={(s) => (!s.exportDeclarationNo || !s.trackingNo ? 'warn' : undefined)}
        cols={[
          { title: '发货单', render: (s) => <b>{s.shipmentNo}</b> },
          { title: '发货时间', render: (s) => dt(s.shippedAt) },
          { title: '方式', render: (s) => ROUTE[s.route] },
          { title: '件数', align: 'right', render: (s) => s.itemCount },
          { title: '承运商', render: (s) => s.carrier },
          { title: '运单号', render: (s) => s.trackingNo ?? <span className="bad">未登记</span> },
          { title: '出口许可书', render: (s) => s.exportDeclarationNo ?? <span className="bad">未登记</span> },
          { title: '出口人', render: (s) => s.exporterName },
          { title: '签收', render: (s) => day(s.deliveredAt) },
          { title: '操作', render: (s) => can('warehouse', 'finance') && <Btn className="btn-sm" onClick={() => openEdit(s)}>补录</Btn> },
        ]}
      />
      <Modal title={`补录：${cur?.shipmentNo ?? ''}`} open={!!cur} onClose={() => setCur(undefined)} footer={<>
        <Btn onClick={() => setCur(undefined)}>取消</Btn><Btn kind="primary" disabled={busy} onClick={submit}>保存</Btn>
      </>}>
        <FormGrid>
          <Field label="运单号"><Input {...f.bind('trackingNo')} /></Field>
          <Field label="出口许可书编号"><Input {...f.bind('exportDeclarationNo')} /></Field>
          <Field label="签收日期"><Input type="date" {...f.bind('deliveredAt')} /></Field>
        </FormGrid>
      </Modal>
    </Card>
  );
}
