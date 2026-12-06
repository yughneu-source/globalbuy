import { useEffect, useMemo, useState } from 'react';
import { QC_ITEMS } from './AfterSales';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { day, dt, ROUTE, yen } from '../format';
import {
  Btn, Card, ErrorBox, Field, FormGrid, Input, Modal, Note, Page, Select, str, Table, Tabs, Tag, TextArea, useAction, useForm, useLoad,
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
  isExport: boolean; fromWarehouse: string; toWarehouse: string | null; receivedAt: string | null;
}
interface Transit { id: number; shipmentNo: string; carrier: string; trackingNo: string | null; shippedAt: string; fromWarehouse: string; itemCount: number }
type TabKey = 'inbound' | 'transit' | 'ship' | 'shipments';

const lines = (s: string) => s.split('\n').map((x) => x.trim()).filter(Boolean);

export function Warehouse() {
  const { can, me } = useAuth();
  const [params, setParams] = useSearchParams();
  const tab = (params.get('tab') as TabKey) ?? (can('warehouse') ? 'inbound' : 'shipments');
  const { data: warehouses } = useLoad(() => api.get<Warehouse[]>('/admin/warehouses'));
  const items: [TabKey, string][] = can('warehouse') ? [['inbound', '待入库'], ['transit', '香港仓收货'], ['ship', '待发货'], ['shipments', '发货单']] : [['shipments', '发货单']];
  // 绑定了仓库的员工只看自己的仓
  const mine = (warehouses ?? []).filter((w) => !me?.warehouseId || !me.roles.every((r) => r === 'warehouse') || w.id === me.warehouseId);
  return (
    <Page title="仓库 / 物流" sub="日本仓入库质检 → 日本出口（直发客户，或发往自营香港仓）→ 补录出口许可书和运单号后退税台账自动可申报；香港仓收货后再发给客户">
      <Tabs value={tab} onChange={(t) => setParams({ tab: t })} items={items} />
      {tab === 'inbound' && <InboundTab warehouses={mine.filter((w) => w.country === 'JP')} />}
      {tab === 'transit' && <TransitTab warehouses={mine.filter((w) => w.country !== 'JP')} />}
      {tab === 'ship' && <ShipTab warehouses={mine} orderId={Number(params.get('order')) || undefined} />}
      {tab === 'shipments' && <ShipmentsTab highlight={Number(params.get('shipment')) || undefined} />}
    </Page>
  );
}

function InboundTab({ warehouses }: { warehouses: Warehouse[] }) {
  const { data, error, reload } = useLoad(() => api.get<PendingIn[]>('/admin/purchase-records/pending-inbound'));
  const [cur, setCur] = useState<PendingIn>();
  const { run, busy } = useAction();
  const f = useForm({ warehouseCode: warehouses[0]?.code ?? 'JP-TYO', qcStatus: 'passed', qcNote: '', photos: '' });
  const allOk = () => Object.fromEntries(QC_ITEMS.map(([k]) => [k, true])) as Record<string, boolean>;
  const [check, setCheck] = useState(allOk);
  useEffect(() => { if (warehouses[0] && !warehouses.some((w) => w.code === f.v.warehouseCode)) f.setV((s) => ({ ...s, warehouseCode: warehouses[0].code })); }, [warehouses]); // eslint-disable-line react-hooks/exhaustive-deps
  const submit = async () => {
    const r = await run(() => api.post<{ barcode: string }>('/admin/inbounds', {
      purchaseRecordId: cur!.purchaseRecordId, warehouseCode: f.v.warehouseCode, qcStatus: f.v.qcStatus, qcNote: str(f.v.qcNote), photos: lines(f.v.photos), qcChecklist: check,
    }));
    if (r) { setCur(undefined); f.reset(); setCheck(allOk()); reload(); }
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
          <Field label="核对清单（缺少的取消勾选）" wide>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 16px' }}>
              {QC_ITEMS.map(([k, l]) => (
                <label key={k} style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                  <input type="checkbox" checked={check[k]} onChange={(e) => setCheck((c) => ({ ...c, [k]: e.target.checked }))} />{l}
                </label>
              ))}
            </div>
          </Field>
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
  useEffect(() => { if (warehouses[0] && !warehouses.some((w) => w.code === wh)) setWh(warehouses[0].code); }, [warehouses]); // eslint-disable-line react-hooks/exhaustive-deps
  const from = warehouses.find((w) => w.code === wh);
  const fromJapan = !from || from.country === 'JP';
  const { data: allWh } = useLoad(() => api.get<Warehouse[]>('/admin/warehouses'));
  const hkWarehouses = (allWh ?? []).filter((w) => w.country === 'HK');
  const { data, error, reload } = useLoad(() => api.get<PendingShip[]>(`/admin/inbounds/pending-shipment?warehouse=${wh}`), [wh]);
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [open, setOpen] = useState(false);
  const { run, busy } = useAction();
  const f = useForm({ route: 'jp_direct', toWarehouseCode: '', carrier: 'EMS', trackingNo: '', exportDeclarationNo: '', insured: false as boolean });
  // 日本仓发往香港仓（中转）不需要尾款付清；直接发给客户的要
  const transfer = fromJapan && f.v.route === 'hk_transit';
  const blocked = (r: PendingShip) => r.balanceDue > 0 && !(fromJapan && r.route === 'hk_transit');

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
      inboundIds: [...sel], route: fromJapan ? f.v.route : 'hk_transit', warehouseCode: wh, carrier: f.v.carrier.trim(), trackingNo: str(f.v.trackingNo),
      exportDeclarationNo: fromJapan ? str(f.v.exportDeclarationNo) : undefined, insured: f.v.insured,
      toWarehouseCode: transfer ? str(f.v.toWarehouseCode) : undefined,
    }));
    if (r) { setOpen(false); f.reset(); setSel(new Set()); reload(); }
  };

  return (
    <Card title={fromJapan ? '待发货（已入库、质检通过）' : `${from?.name ?? ''}库存（已收货、待发给客户）`} extra={<div className="row-gap">
      <Select aria-label="仓库" value={wh} onChange={(e) => setWh(e.target.value)} options={warehouses.map((w) => [w.code, w.name])} style={{ width: 'auto' }} />
      <Btn kind="primary" disabled={!sel.size} onClick={() => setOpen(true)}>登记发货（{sel.size} 件）</Btn>
    </div>}>
      <ErrorBox error={error} />
      {groups.length === 0 && data && <p className="muted">没有待发货的商品。</p>}
      {groups.map((g) => {
        const ids = g.filter((r) => !blocked(r)).map((r) => r.inbound.id); // 尾款未清的不能直接发给客户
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
                  <input type="checkbox" disabled={blocked(r)} checked={sel.has(r.inbound.id)} onChange={(e) => toggle([r.inbound.id], e.target.checked)} />
                  {r.description} <span className="muted">· {r.inbound.barcode} · 入库 {day(r.inbound.receivedAt)}</span>
                  {r.balanceDue > 0 && <Tag tone="amber">尾款未清 {yen(r.balanceDue)}{!blocked(r) && '（可先发香港仓）'}</Tag>}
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
          {fromJapan
            ? <Field label="发货方式"><Select {...f.bind('route')} options={Object.entries(ROUTE)} /></Field>
            : <Field label="发货方式"><Input disabled value={`${from?.name ?? '香港仓'} → 客户`} /></Field>}
          {transfer && <Field label="发往" hint="自营香港仓，收货后再发给客户">
            <Select {...f.bind('toWarehouseCode')} options={hkWarehouses.map((w): [string, string] => [w.code, w.name])} placeholder="默认香港仓" />
          </Field>}
          <Field label="承运商"><Input {...f.bind('carrier')} list="carriers" /><datalist id="carriers"><option value="EMS" /><option value="DHL" /><option value="FedEx" /><option value="ヤマト運輸" /><option value="佐川急便" /></datalist></Field>
          <Field label="运单号"><Input {...f.bind('trackingNo')} /></Field>
          {fromJapan && <Field label="出口许可书编号"><Input {...f.bind('exportDeclarationNo')} /></Field>}
          <Field label="保险" hint="申报价值按这批商品的订单售价合计自动填写"><label className="check"><input type="checkbox" {...f.check('insured')} />投保</label></Field>
        </FormGrid>
        {fromJapan
          ? <Note>出口人固定为本公司（退税要求）。运单号、出口许可书可以发货后再补录，补齐后退税台账自动变为"可申报"。{transfer && ' 发往香港仓后商品仍算"已入库"，香港仓收货后再发给客户。'}</Note>
          : <Note>香港仓发出不是日本出口，不影响退税台账。定金单需尾款付清。</Note>}
      </Modal>
    </Card>
  );
}

/** 香港仓收货：核对日本发来的中转单 */
function TransitTab({ warehouses }: { warehouses: Warehouse[] }) {
  const [wh, setWh] = useState('');
  const code = wh || warehouses[0]?.code;
  const { data, error, reload } = useLoad(() => (code ? api.get<Transit[]>(`/admin/shipments/in-transit?warehouse=${code}`) : Promise.resolve([])), [code]);
  const { run, busy } = useAction();
  const receive = async (t: Transit) => {
    if (await run(() => api.post(`/admin/shipments/${t.id}/receive`, {}), `${t.shipmentNo} 已收货，可在"待发货"选择${warehouses.find((w) => w.code === code)?.name ?? ''}发给客户`)) reload();
  };
  if (!warehouses.length) return <Card><p className="muted">你没有香港仓的权限。</p></Card>;
  return (
    <Card title="在途中转单（日本 → 香港仓）" extra={warehouses.length > 1 && <Select aria-label="仓库" value={code} onChange={(e) => setWh(e.target.value)} options={warehouses.map((w) => [w.code, w.name])} style={{ width: 'auto' }} />}>
      <ErrorBox error={error} />
      <Table<Transit> rows={data} rowKey={(t) => t.id} empty="没有在途的中转单" cols={[
        { title: '中转单', render: (t) => <b>{t.shipmentNo}</b> },
        { title: '发出仓', render: (t) => t.fromWarehouse },
        { title: '发出时间', render: (t) => dt(t.shippedAt) },
        { title: '承运商', render: (t) => t.carrier },
        { title: '运单号', render: (t) => t.trackingNo ?? '—' },
        { title: '件数', align: 'right', render: (t) => t.itemCount },
        { title: '操作', render: (t) => <Btn className="btn-sm" kind="primary" disabled={busy} onClick={() => receive(t)}>确认收货</Btn> },
      ]} />
      <p className="muted" style={{ margin: '8px 0 0' }}>核对箱数和条码无误后确认收货；收货后商品进入香港仓库存，在"待发货"里选择香港仓发给客户。</p>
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
        rowClass={(s) => ((s.isExport && !s.exportDeclarationNo) || !s.trackingNo ? 'warn' : undefined)}
        cols={[
          { title: '发货单', render: (s) => <b>{s.shipmentNo}</b> },
          { title: '路线', render: (s) => <>{s.fromWarehouse} → {s.toWarehouse ?? '客户'} {s.toWarehouse && (s.receivedAt ? <Tag tone="green">已收货</Tag> : <Tag tone="amber">在途</Tag>)}</> },
          { title: '发货时间', render: (s) => dt(s.shippedAt) },
          { title: '方式', render: (s) => ROUTE[s.route] },
          { title: '件数', align: 'right', render: (s) => s.itemCount },
          { title: '申报价值', align: 'right', render: (s) => <>{yen(s.declaredValue)}{s.insured && <div className="small muted">已投保</div>}</> },
          { title: '承运商', render: (s) => s.carrier },
          { title: '运单号', render: (s) => s.trackingNo ?? <span className="bad">未登记</span> },
          { title: '出口许可书', render: (s) => (s.isExport ? s.exportDeclarationNo ?? <span className="bad">未登记</span> : <span className="muted">非日本出口</span>) },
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
