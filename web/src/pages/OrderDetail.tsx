import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { AFTER_SALE_STATUS, AFTER_SALE_TYPE, REFUND_SOURCE, REFUND_STATUS, RESOLUTION } from './AfterSales';
import {
  CUSTOMER_TYPE, dt, factor, ITEM_STATUS, MISSING_DOC, ORDER_CHANNEL, ORDER_STATUS, PAYMENT_METHOD, pct,
  RECEIPT_FLAG, ROUTE, TASK_STATUS, TAX_STATUS, yen,
} from '../format';
import {
  Btn, Card, ErrorBox, Field, FormGrid, Input, Modal, num, Page, ReasonModal, Select, str, StatusTag, Table,
  useAction, useForm, useLoad,
} from '../ui';

interface Item {
  id: number; skuId: number | null; brandId: number; demandId: number | null; description: string; qty: number; listPrice: number;
  priceFactor: number; unitPrice: number; procurement: 'A' | 'B' | 'C'; estMargin: number | null; marginWarning: boolean; status: string;
}
interface Task {
  id: number; taskNo: string; orderItemId: number; buyerId: number | null; buyerName: string | null; channelName: string | null;
  mode: string; status: string; budget: number; commission: number; deadline: string | null; failReason: string | null; createdAt: string;
}
interface Record_ { id: number; orderItemId: number; storeName: string; paidAmount: number; consumptionTax: number; invoiceRegNo: string | null; verified: boolean; flags: string[] | null; purchasedAt: string }
interface Chain {
  purchaseRecordId: number; orderItemId: number; invoiceRegNo: string | null; verified: boolean; flags: string[] | null; paidAmount: number;
  inboundId: number | null; barcode: string | null; qcStatus: string | null; photos: string[] | null;
  shipmentId: number | null; shipmentNo: string | null; exportDeclarationNo: string | null; trackingNo: string | null;
  ledgerStatus: string | null; missingDocs: string[] | null; taxAmount: number | null; period: string | null;
}
interface Order {
  id: number; orderNo: string; status: string; channel: string; currency: string; fxRate: number | null; quoteAmount: number;
  goodsAmount: number; depositAmount: number; shippingFee: number; paidJpy: number; shippingPaidJpy: number; payMode: string; route: string | null;
  remark: string | null; createdAt: string; customer: { id: number; name: string; type: string; level: string };
  items: Item[]; tasks: Task[]; purchaseRecords: Record_[]; taxChain: Chain[];
  refunds: { id: number; refundNo: string; source: string; amount: number; reason: string; status: string; createdAt: string; decidedAt: string | null }[];
  afterSales: { id: number; caseNo: string; orderItemId: number | null; type: string; description: string; status: string; resolution: string | null; refundAmount: number | null; createdAt: string }[];
  payments: { id: number; method: string; currency: string; amount: string; amountJpy: number; purpose: string; externalId: string | null; paidAt: string }[];
  /** 只有超级管理员、财务、采购主管、商品专员能看到；其他角色为 null */
  profit: null | { revenue: number; estimatedProfit: number; purchased: { revenue: number; purchasePaid: number; taxRefund: number; grossProfit: number } };
}

const STEPS: [string, string[]][] = [
  ['已下单', ['quoting', 'pending_payment']], ['已付款', ['paid']], ['采购中', ['purchasing']], ['已买到', ['purchased']],
  ['已入库', ['inbound']], ['已发货', ['shipped']], ['已签收', ['delivered', 'completed']],
];
const ACTIVE = ['waiting_dispatch', 'accepted', 'arrived', 'paid_unverified'];
const marginTone = (m: number | null) => (m === null ? '' : m < 0 ? 'bad' : m < 0.03 ? 'wait' : 'ok');

export function OrderDetail() {
  const id = Number(useParams().id);
  const nav = useNavigate();
  const { can } = useAuth();
  const { data: o, error, reload } = useLoad(() => api.get<Order>(`/admin/orders/${id}`), [id]);
  const { run, busy } = useAction();
  const [modal, setModal] = useState<null | 'pay' | 'fee' | 'cancel' | 'approve' | 'afterSale'>(null);
  const [itemModal, setItemModal] = useState<null | { kind: 'cancel' | 'redispatch' | 'direct'; item: Item }>(null);

  if (error) return <Page title="订单"><ErrorBox error={error} /></Page>;
  if (!o) return <Page title="订单">加载中…</Page>;

  const act = async (fn: () => Promise<unknown>, ok: string) => { if (await run(fn, ok)) { setModal(null); setItemModal(null); reload(); } };
  const stepIdx = STEPS.findIndex(([, s]) => s.includes(o.status));
  const latestTask = (itemId: number) => [...o.tasks].reverse().find((t) => t.orderItemId === itemId);
  const recordOf = (itemId: number) => o.purchaseRecords.find((r) => r.orderItemId === itemId && !(r.flags ?? []).includes('rejected'));
  const live = o.status !== 'cancelled';
  const commission = o.tasks.filter((t) => ['paid_unverified', 'verified', 'delivered'].includes(t.status)).reduce((s, t) => s + t.commission, 0);
  const p = o.profit;
  const showCost = p !== null;

  return (
    <Page
      crumbs={[{ to: '/orders', label: '订单' }]}
      title={<>{o.orderNo} <StatusTag map={ORDER_STATUS} value={o.status} /></>}
      sub={`${CUSTOMER_TYPE[o.customer.type]} · ${o.customer.name}${o.payMode === 'credit' ? '（授信客户）' : ''} · ${ORDER_CHANNEL[o.channel] ?? o.channel} · ${dt(o.createdAt)}${o.route ? ` · ${ROUTE[o.route]}` : ''}`}
      actions={<>
        {o.status === 'quoting' && can('finance') && <Btn kind="primary" onClick={() => setModal('approve')}>审核通过</Btn>}
        {o.status === 'pending_payment' && o.payMode === 'credit' && can('finance', 'wholesale_manager') &&
          <Btn kind="primary" disabled={busy} onClick={() => act(() => api.post(`/admin/orders/${id}/confirm-credit`), '已确认授信，开始采购')}>授信确认</Btn>}
        {live && can('finance') && o.status !== 'quoting' && <Btn onClick={() => setModal('pay')}>登记收款</Btn>}
        {live && !['delivered', 'completed'].includes(o.status) && can('cs', 'warehouse') && <Btn onClick={() => setModal('fee')}>设置邮费</Btn>}
        {o.status === 'inbound' && can('warehouse') && <Btn kind="primary" onClick={() => nav(`/warehouse?tab=ship&order=${o.id}`)}>登记发货</Btn>}
        {o.status === 'shipped' && can('cs', 'warehouse') && <Btn kind="primary" disabled={busy} onClick={() => act(() => api.post(`/admin/orders/${id}/delivered`), '已标记签收')}>标记签收</Btn>}
        {o.status === 'delivered' && can('cs', 'warehouse') && <Btn disabled={busy} onClick={() => act(() => api.post(`/admin/orders/${id}/complete`), '订单已完成')}>完成订单</Btn>}
        {['inbound', 'shipped', 'delivered', 'completed'].includes(o.status) && can('cs', 'wholesale_manager') && <Btn onClick={() => setModal('afterSale')}>发起售后</Btn>}
        {['quoting', 'pending_payment'].includes(o.status) && can('cs', 'wholesale_manager') && <Btn kind="danger" onClick={() => setModal('cancel')}>取消订单</Btn>}
      </>}
    >
      {o.status !== 'cancelled' && (
        <ol className="progress">
          {STEPS.map(([label], i) => (
            <li key={label} className={i < stepIdx ? 'done' : i === stepIdx ? 'now' : ''}>{i <= stepIdx ? '●' : '○'} {label}</li>
          ))}
        </ol>
      )}
      {o.status === 'quoting' && <div className="alert alert-warn">有商品的预估利润低于下限，需财务审核后才能收款。</div>}

      <Card title="商品明细">
        <Table<Item>
          rows={o.items}
          rowKey={(i) => i.id}
          rowClass={(i) => (i.status === 'cancelled' ? 'muted' : i.marginWarning ? 'warn' : undefined)}
          cols={[
            { title: '商品', render: (i) => <div className="wrap" style={{ whiteSpace: 'normal', minWidth: 160 }}><b>{i.description}</b>{i.demandId && <div className="muted small"><Link to={`/demands/${i.demandId}`}>来自需求单</Link></div>}</div> },
            { title: '采购', render: (i) => { const t = latestTask(i.id); return <>{i.procurement}{t?.buyerName ? ` · ${t.buyerName}` : ''}{t && <div><StatusTag map={TASK_STATUS} value={t.status} /></div>}</>; } },
            { title: '官网含税价', align: 'right', render: (i) => yen(i.listPrice) },
            { title: '供货系数', align: 'right', render: (i) => factor(i.priceFactor) },
            { title: '客户单价', align: 'right', render: (i) => yen(i.unitPrice) },
            { title: '数量', align: 'right', render: (i) => i.qty },
            ...(showCost ? [
              { title: '采购渠道', render: (i: Item) => latestTask(i.id)?.channelName ?? recordOf(i.id)?.storeName ?? '—' },
              { title: '采购实付', align: 'right' as const, render: (i: Item) => yen(recordOf(i.id)?.paidAmount) },
              { title: '预估净利', align: 'right' as const, render: (i: Item) => <b className={marginTone(i.estMargin)}>{pct(i.estMargin)}</b> },
            ] : []),
            { title: '状态', render: (i) => <StatusTag map={ITEM_STATUS} value={i.status} /> },
            {
              title: '操作', render: (i) => {
                if (!['pending', 'purchasing'].includes(i.status) || !live) return null;
                const t = latestTask(i.id);
                const hasActive = t && ACTIVE.includes(t.status);
                return (
                  <div className="row-gap">
                    {can('purchase_lead') && i.status === 'purchasing' && !hasActive && <Btn kind="link" onClick={() => setItemModal({ kind: 'redispatch', item: i })}>重新派单</Btn>}
                    {can('purchase_lead') && i.status === 'purchasing' && (!t || !['accepted', 'arrived', 'paid_unverified'].includes(t.status)) &&
                      <Btn kind="link" onClick={() => setItemModal({ kind: 'direct', item: i })}>{i.procurement === 'A' ? '登记官网下单' : '员工代买登记'}</Btn>}
                    {can('cs', 'wholesale_manager', 'purchase_lead') && (!t || !['accepted', 'arrived', 'paid_unverified', 'verified'].includes(t.status)) &&
                      <Btn kind="link" onClick={() => setItemModal({ kind: 'cancel', item: i })}>取消此件</Btn>}
                  </div>
                );
              },
            },
          ]}
        />
      </Card>

      <div className="cols">
        <Card className="grow3" title="退税单据链" extra={<span className="muted">四项齐全后自动计入出口当月申报</span>}>
          <Table<Chain>
            rows={o.taxChain}
            rowKey={(c) => c.purchaseRecordId}
            empty="还没有采购凭证"
            cols={[
              { title: '商品', render: (c) => o.items.find((i) => i.id === c.orderItemId)?.description },
              { title: '凭证 / 登记号', render: (c) => (c.verified
                ? <span className="ok">✓ {c.invoiceRegNo ?? '—'} 已核验</span>
                : <span className="wait">{c.invoiceRegNo ?? '无登记号'} · 待核验{c.flags?.length ? `（${c.flags.map((f) => RECEIPT_FLAG[f] ?? f).join('、')}）` : ''}</span>) },
              { title: '入库质检', render: (c) => (c.inboundId ? <span className={c.qcStatus === 'passed' ? 'ok' : 'bad'}>{c.qcStatus === 'passed' ? '✓' : '✗'} {c.barcode} · {c.photos?.length ?? 0} 张照片</span> : <span className="wait">待入库</span>) },
              { title: '出口许可书', render: (c) => (c.exportDeclarationNo ? <span className="ok">✓ {c.exportDeclarationNo}</span> : <span className="wait">{c.shipmentId ? '待补录' : '待发货'}</span>) },
              { title: '运单号', render: (c) => (c.trackingNo ? <span className="ok">✓ {c.trackingNo}</span> : <span className="wait">{c.shipmentId ? '待补录' : '待发货'}</span>) },
              { title: '台账', render: (c) => (c.ledgerStatus ? <><StatusTag map={TAX_STATUS} value={c.ledgerStatus} />{c.period && <span className="muted"> {c.period}</span>}</> : '—') },
              { title: '可退税额', align: 'right', render: (c) => yen(c.taxAmount) },
            ]}
          />
          {o.taxChain.some((c) => c.missingDocs?.length) && (
            <p className="muted" style={{ margin: '10px 0 0' }}>
              缺：{[...new Set(o.taxChain.flatMap((c) => c.missingDocs ?? []))].map((m) => MISSING_DOC[m] ?? m).join('、')}
            </p>
          )}
        </Card>

        {p && <Card className="grow1" title="本单利润">
          <div className="line-row"><span>客户应付（商品）</span><b>{yen(o.goodsAmount)}</b></div>
          <div className="line-row"><span>邮费（另计）</span><span>{o.shippingFee ? yen(o.shippingFee) : '未定'}</span></div>
          <div className="line-row"><span>下单时预估净利</span><b className={marginTone(p.revenue ? p.estimatedProfit / p.revenue : null)}>{yen(p.estimatedProfit)} · {pct(p.revenue ? p.estimatedProfit / p.revenue : null)}</b></div>
          {p.purchased.revenue > 0 && (
            <>
              <div className="divider" style={{ margin: '10px 0' }} />
              <div className="muted">已买到部分（按已核验凭证）</div>
              <div className="line-row"><span>对应商品收入</span><span>{yen(p.purchased.revenue)}</span></div>
              <div className="line-row"><span>采购实付（含税）</span><span>−{yen(p.purchased.purchasePaid)}</span></div>
              <div className="line-row"><span>消费税退还（实付 × 10/110）</span><span className="ok">+{yen(p.purchased.taxRefund)}</span></div>
              <div className="line-row"><span>买手佣金</span><span>−{yen(commission)}</span></div>
              <div className="line-row total"><span>实际毛利</span><span className={marginTone(p.purchased.grossProfit - commission)}>{yen(p.purchased.grossProfit - commission)} · {pct((p.purchased.grossProfit - commission) / p.purchased.revenue)}</span></div>
            </>
          )}
          <p className="muted" style={{ margin: '10px 0 0', lineHeight: 1.6 }}>邮费单独结算，不计入利润。实际毛利未扣质检、资金成本。</p>
        </Card>}
      </div>

      <div className="cols">
        <Card className="grow2" title="收款记录" extra={<span className="muted">{o.payMode === 'deposit' && <>定金 {yen(o.depositAmount)}{o.paidJpy >= o.depositAmount ? '（已付）' : '（未付够）'} · {o.paidJpy < o.goodsAmount ? <b className="wait">尾款待收 {yen(o.goodsAmount - o.paidJpy)}，付清才能发货</b> : '尾款已付清'} · </>}商品已收 {yen(o.paidJpy)} / {yen(o.goodsAmount)} · 邮费已收 {yen(o.shippingPaidJpy)} / {yen(o.shippingFee)}</span>}>
          <Table
            rows={o.payments}
            rowKey={(r) => r.id}
            empty={o.payMode === 'credit' ? '授信订单：按对账单收款' : '暂无收款'}
            cols={[
              { title: '时间', render: (r) => dt(r.paidAt) },
              { title: '用途', render: (r) => (r.purpose === 'shipping' ? '邮费' : '商品') },
              { title: '方式', render: (r) => PAYMENT_METHOD[r.method] ?? r.method },
              { title: '金额', align: 'right', render: (r) => (r.currency === 'JPY' ? yen(r.amountJpy) : `${r.currency} ${Number(r.amount).toLocaleString()} ≈ ${yen(r.amountJpy)}`) },
              { title: '流水号', render: (r) => r.externalId ?? '—' },
            ]}
          />
        </Card>
        <Card className="grow2" title="采购任务">
          <Table<Task>
            rows={o.tasks}
            rowKey={(t) => t.id}
            empty={o.items.every((i) => i.procurement === 'A') ? 'A 类官网下单，无买手任务' : '付款后自动生成'}
            cols={[
              { title: '任务号', render: (t) => t.taskNo },
              { title: '状态', render: (t) => <StatusTag map={TASK_STATUS} value={t.status} /> },
              { title: '买手', render: (t) => t.buyerName ?? '—' },
              { title: '预算', align: 'right', render: (t) => yen(t.budget) },
              { title: '截止', render: (t) => dt(t.deadline) },
              { title: '备注', render: (t) => t.failReason ?? '' },
            ]}
          />
        </Card>
      </div>
      {(o.afterSales.length > 0 || o.refunds.length > 0) && (
        <div className="cols">
          <Card className="grow2" title="售后" extra={<Link to="/after-sales">售后 / 退款 →</Link>}>
            <Table rows={o.afterSales} rowKey={(c) => c.id} empty="无" cols={[
              { title: '售后单', render: (c) => <>{c.caseNo}<div className="small muted">{dt(c.createdAt)}</div></> },
              { title: '商品', render: (c) => o.items.find((i) => i.id === c.orderItemId)?.description ?? '整单' },
              { title: '问题', render: (c) => <span style={{ whiteSpace: 'normal' }}>{AFTER_SALE_TYPE[c.type]}：{c.description}</span> },
              { title: '处理', render: (c) => (c.resolution ? `${RESOLUTION[c.resolution]}${c.refundAmount ? ` ${yen(c.refundAmount)}` : ''}` : '—') },
              { title: '状态', render: (c) => <StatusTag map={AFTER_SALE_STATUS} value={c.status} /> },
            ]} />
          </Card>
          <Card className="grow2" title="退款">
            <Table rows={o.refunds} rowKey={(r) => r.id} empty="无" cols={[
              { title: '退款单', render: (r) => <>{r.refundNo}<div className="small muted">{dt(r.createdAt)}</div></> },
              { title: '来源', render: (r) => <span style={{ whiteSpace: 'normal' }}>{REFUND_SOURCE[r.source] ?? r.source} · {r.reason}</span> },
              { title: '金额', align: 'right', render: (r) => yen(r.amount) },
              { title: '状态', render: (r) => <StatusTag map={REFUND_STATUS} value={r.status} /> },
            ]} />
          </Card>
        </div>
      )}
      {o.remark && <Card title="备注"><div style={{ whiteSpace: 'pre-wrap' }}>{o.remark}</div></Card>}

      {modal === 'afterSale' && <AfterSaleModal order={o} onClose={() => setModal(null)} onSubmit={(b) => act(() => api.post('/admin/after-sales', { orderId: o.id, ...b }), '已提交售后，等待财务处理')} />}
      <PaymentModal open={modal === 'pay'} order={o} onClose={() => setModal(null)} onSubmit={(b) => act(() => api.post(`/admin/orders/${id}/payments`, b), '收款已登记')} />
      <FeeModal open={modal === 'fee'} current={o.shippingFee} onClose={() => setModal(null)} onSubmit={(fee) => act(() => api.patch(`/admin/orders/${id}/shipping-fee`, { shippingFee: fee }), '邮费已更新')} />
      <ReasonModal title="取消订单" open={modal === 'cancel'} danger onClose={() => setModal(null)} onSubmit={(reason) => act(() => api.post(`/admin/orders/${id}/cancel`, { reason }), '订单已取消')} />
      <ReasonModal title="审核通过（利润低于下限）" label="审核意见" required={false} open={modal === 'approve'} onClose={() => setModal(null)}
        onSubmit={(note) => act(() => api.post(`/admin/orders/${id}/approve`, { note: note || undefined }), '已审核，订单进入待付款')} />
      <ReasonModal title={`取消：${itemModal?.item.description ?? ''}`} open={itemModal?.kind === 'cancel'} danger onClose={() => setItemModal(null)}
        onSubmit={(reason) => act(() => api.post(`/admin/order-items/${itemModal!.item.id}/cancel`, { reason }), '已取消该商品，应收金额已减少')} />
      <RedispatchModal open={itemModal?.kind === 'redispatch'} item={itemModal?.item} onClose={() => setItemModal(null)}
        onSubmit={(b) => act(() => api.post(`/admin/order-items/${itemModal!.item.id}/redispatch`, b), '已重新派单')} />
      <DirectPurchaseModal open={itemModal?.kind === 'direct'} item={itemModal?.item} onClose={() => setItemModal(null)}
        onSubmit={(b) => act(() => api.post(`/admin/order-items/${itemModal!.item.id}/purchase-records`, b), '已登记，等待凭证核验')} />
    </Page>
  );
}

function PaymentModal({ open, order, onClose, onSubmit }: { open: boolean; order: Order; onClose(): void; onSubmit(b: object): void }) {
  // 定金单在待付款时默认先收定金
  const goodsDue = order.payMode === 'deposit' && order.status === 'pending_payment' ? order.depositAmount - order.paidJpy : order.goodsAmount - order.paidJpy;
  const f = useForm({ purpose: 'goods', method: order.currency === 'CNY' ? 'wechat' : 'bank', currency: order.currency, amount: '', amountJpy: String(goodsDue > 0 ? goodsDue : ''), externalId: '' });
  const jpy = f.v.currency === 'JPY';
  return (
    <Modal title="登记收款" open={open} onClose={onClose} footer={<>
      <Btn onClick={onClose}>取消</Btn>
      <Btn kind="primary" disabled={!num(f.v.amountJpy) || (!jpy && !num(f.v.amount))} onClick={() => onSubmit({
        purpose: f.v.purpose, method: f.v.method, currency: f.v.currency, amountJpy: num(f.v.amountJpy),
        amount: jpy ? num(f.v.amountJpy) : num(f.v.amount), externalId: str(f.v.externalId),
      })}>确定</Btn>
    </>}>
      <p className="muted" style={{ margin: 0 }}>商品待收 {yen(Math.max(goodsDue, 0))}；邮费待收 {yen(Math.max(order.shippingFee - order.shippingPaidJpy, 0))}{order.currency !== 'JPY' && ` · 报价 ${order.currency} ${order.quoteAmount.toLocaleString()}`}</p>
      <FormGrid>
        <Field label="用途"><Select {...f.bind('purpose')} options={[['goods', '商品款'], ['shipping', '邮费']]} /></Field>
        <Field label="方式"><Select {...f.bind('method')} options={['wechat', 'alipay', 'card', 'bank', 'paypal'].map((m) => [m, PAYMENT_METHOD[m]])} /></Field>
        <Field label="币种"><Select {...f.bind('currency')} options={[...new Set(['JPY', 'CNY', 'USD', 'HKD', order.currency])].map((c) => [c, c])} /></Field>
        {!jpy && <Field label={`金额（${f.v.currency}）`}><Input type="number" min={0} step="0.01" {...f.bind('amount')} /></Field>}
        <Field label="折合日元"><Input type="number" min={0} {...f.bind('amountJpy')} /></Field>
        <Field label="流水号"><Input {...f.bind('externalId')} /></Field>
      </FormGrid>
    </Modal>
  );
}

function FeeModal({ open, current, onClose, onSubmit }: { open: boolean; current: number; onClose(): void; onSubmit(fee: number): void }) {
  const [fee, setFee] = useState(String(current || ''));
  return (
    <Modal title="设置邮费" open={open} onClose={onClose} footer={<><Btn onClick={onClose}>取消</Btn><Btn kind="primary" disabled={num(fee) === undefined} onClick={() => onSubmit(num(fee)!)}>确定</Btn></>}>
      <Field label="邮费（日元，另计，不计入利润）"><Input type="number" min={0} autoFocus value={fee} onChange={(e) => setFee(e.target.value)} /></Field>
    </Modal>
  );
}

function RedispatchModal({ open, item, onClose, onSubmit }: { open: boolean; item?: Item; onClose(): void; onSubmit(b: object): void }) {
  const [mode, setMode] = useState('grab');
  const [channelId, setChannelId] = useState('');
  const { data: channels } = useLoad(() => (item ? api.get<{ channelId: number; channelName: string; discountRate: number }[]>(`/admin/brands/${item.brandId}/channels`) : Promise.resolve([])), [item?.brandId]);
  return (
    <Modal title={`重新派单：${item?.description ?? ''}`} open={open} onClose={onClose} footer={<>
      <Btn onClick={onClose}>取消</Btn><Btn kind="primary" onClick={() => onSubmit({ mode, channelId: num(channelId) })}>生成新任务</Btn>
    </>}>
      <FormGrid>
        <Field label="方式"><Select value={mode} onChange={(e) => setMode(e.target.value)} options={[['grab', '进抢单大厅'], ['directed', '定向派给资深买手']]} /></Field>
        <Field label="门店" hint="不选则自动选折扣最大的渠道">
          <Select value={channelId} onChange={(e) => setChannelId(e.target.value)} placeholder="自动选择"
            options={(channels ?? []).map((c) => [c.channelId, `${c.channelName} −${pct(c.discountRate, 0)}`])} />
        </Field>
      </FormGrid>
    </Modal>
  );
}

function DirectPurchaseModal({ open, item, onClose, onSubmit }: { open: boolean; item?: Item; onClose(): void; onSubmit(b: object): void }) {
  const f = useForm({ storeName: '', paidAmount: '', consumptionTax: '', invoiceRegNo: '', purchasedAt: '' });
  const paid = num(f.v.paidAmount);
  return (
    <Modal title={`${item?.procurement === 'A' ? '登记官网下单' : '员工代买登记'}：${item?.description ?? ''}`} open={open} onClose={onClose} footer={<>
      <Btn onClick={onClose}>取消</Btn>
      <Btn kind="primary" disabled={!f.v.storeName || !paid} onClick={() => onSubmit({
        storeName: f.v.storeName.trim(), paidAmount: paid, consumptionTax: num(f.v.consumptionTax) ?? Math.round((paid! * 10) / 110),
        invoiceRegNo: str(f.v.invoiceRegNo), purchasedAt: str(f.v.purchasedAt),
      })}>提交</Btn>
    </>}>
      <FormGrid>
        <Field label="店铺 / 官网"><Input {...f.bind('storeName')} placeholder={item?.procurement === 'A' ? '如 Dior 官网' : ''} /></Field>
        <Field label="实付（含税，日元）"><Input type="number" min={0} {...f.bind('paidAmount')} /></Field>
        <Field label="消费税" hint={paid ? `留空按 实付 × 10/110 = ${yen(Math.round((paid * 10) / 110))}` : undefined}><Input type="number" min={0} {...f.bind('consumptionTax')} /></Field>
        <Field label="适格请求书登记号" hint="T + 13 位数字"><Input {...f.bind('invoiceRegNo')} placeholder="T1234567890123" /></Field>
        <Field label="购买日期"><Input type="date" {...f.bind('purchasedAt')} /></Field>
      </FormGrid>
      <p className="muted" style={{ margin: 0 }}>提交后需由<b>另一位同事</b>（财务 / 采购主管）核验，核验通过后明细才算买到并进入退税台账。</p>
    </Modal>
  );
}

function AfterSaleModal({ order, onClose, onSubmit }: { order: Order; onClose(): void; onSubmit(b: object): void }) {
  const items = order.items.filter((i) => i.status !== 'cancelled');
  const f = useForm({ orderItemId: items.length === 1 ? String(items[0].id) : '', type: 'damaged', description: '', photos: '' });
  return (
    <Modal title="发起售后" open onClose={onClose} footer={<><Btn onClick={onClose}>取消</Btn>
      <Btn kind="primary" disabled={!f.v.description.trim()} onClick={() => onSubmit({
        orderItemId: num(f.v.orderItemId), type: f.v.type, description: f.v.description.trim(),
        photos: f.v.photos.split('\n').map((x) => x.trim()).filter(Boolean),
      })}>提交</Btn></>}>
      <FormGrid>
        <Field label="商品"><Select {...f.bind('orderItemId')} placeholder="整单" options={items.map((i) => [String(i.id), i.description])} /></Field>
        <Field label="类型"><Select {...f.bind('type')} options={Object.entries(AFTER_SALE_TYPE)} /></Field>
        <Field label="问题描述" wide><Input {...f.bind('description')} placeholder="如：外盒压坏，商品本体完好" /></Field>
        <Field label="照片（每行一个文件名）" wide><textarea className="input" rows={2} {...f.bind('photos')} /></Field>
      </FormGrid>
      <p className="muted" style={{ margin: 0 }}>提交后由财务决定退款、补发或不处理。"客户退货（无理由）"目前不接受，系统会拒绝。</p>
    </Modal>
  );
}
