import { useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { api, qs } from '../api';
import { useAuth } from '../auth';
import { COUNTRY, dt, ITEM_STATUS, ORDER_STATUS, ORDER_STEPS, PAY_MODE, PAYMENT_METHOD, ROUTE, yen } from '../format';
import { OrderFull, OrderRow } from '../types';
import { Btn, Empty, ErrorBox, Img, Note, StatusTag, useAction, useLoad } from '../ui';

const FILTERS: [string, string][] = [['', '全部'], ['pending_payment', '待付款'], ['purchasing', '采购中'], ['shipped', '已发货'], ['completed', '已完成']];

export function Orders() {
  const nav = useNavigate();
  const [status, setStatus] = useState('');
  const { data, error } = useLoad(() => api.get<OrderRow[]>(`/shop/orders${qs({ status })}`), [status]);
  return (
    <div className="page">
      <div className="page-head"><div><h1>我的订单</h1></div>
        <div className="seg" role="tablist">{FILTERS.map(([v, l]) => <button key={v} type="button" role="tab" aria-selected={status === v} className={status === v ? 'on' : ''} onClick={() => setStatus(v)}>{l}</button>)}</div>
      </div>
      <ErrorBox error={error} />
      {data?.length === 0 && <Empty>还没有订单。<Link to="/products">去选商品</Link></Empty>}
      <div className="panel list">
        {data?.map((o) => (
          <button type="button" key={o.id} className="order-row" onClick={() => nav(`/orders/${o.id}`)}>
            <span className="order-img"><Img src={o.image} alt="" label="" /></span>
            <span className="order-main">
              <b>{o.firstItem ?? '—'}{o.itemCount > 1 && <span className="muted"> 等 {o.itemCount} 件</span>}</b>
              <span className="muted">{o.orderNo} · {dt(o.createdAt)} · {PAY_MODE[o.payMode]}</span>
            </span>
            <span className="order-amt"><b>{yen(o.goodsAmount)}</b>{o.shippingFee > 0 && <span className="muted">邮费 {yen(o.shippingFee)}</span>}</span>
            <StatusTag map={ORDER_STATUS} value={o.status} />
          </button>
        ))}
      </div>
    </div>
  );
}

export function OrderDetail() {
  const id = Number(useParams().id);
  const loc = useLocation();
  const { refresh, can } = useAuth();
  const { data: o, error, reload } = useLoad(() => api.get<OrderFull>(`/shop/orders/${id}`), [id]);
  const { run, busy } = useAction();
  const notice = (loc.state as { notice?: string } | null)?.notice;
  if (error) return <div className="page"><ErrorBox error={error} /><p><Link to="/orders">← 返回订单</Link></p></div>;
  if (!o) return <div className="page muted">加载中…</div>;
  const rank = ORDER_STEPS.findIndex(([s]) => s === (o.status === 'paid' ? 'purchasing' : o.status === 'completed' ? 'delivered' : o.status));
  const cancel = async () => {
    if (!window.confirm('确定取消这个订单？')) return;
    if (await run(() => api.post(`/shop/orders/${id}/cancel`), '订单已取消')) { reload(); refresh().catch(() => {}); }
  };
  const due = o.goodsAmount + o.shippingFee - o.paidJpy - o.shippingPaidJpy;
  return (
    <div className="page">
      <div className="crumbs"><Link to="/orders">我的订单</Link> / <span>{o.orderNo}</span></div>
      <div className="page-head">
        <div><h1>{o.orderNo} <StatusTag map={ORDER_STATUS} value={o.status} /></h1><p className="muted">{dt(o.createdAt)} {o.placedByName ? `${o.placedByName} ` : ''}下单 · {PAY_MODE[o.payMode]}{o.route ? ` · ${ROUTE[o.route]}` : ''}</p></div>
        {['quoting', 'pending_payment'].includes(o.status) && can('orderer') && <Btn disabled={busy} onClick={cancel}>取消订单</Btn>}
      </div>
      {notice && <Note tone="ok">{notice}</Note>}
      {o.status === 'quoting' && !notice && <Note tone="warn">订单等待客户经理确认，确认后会通知你。</Note>}
      {o.status === 'pending_payment' && !notice && <Note tone="warn">{o.payMode === 'credit' ? '授信额度不足，结清对账单或联系客户经理后继续。' : '请按客户经理提供的方式付款，到账后开始采购。'}</Note>}

      {o.status !== 'cancelled' && o.status !== 'quoting' && (
        <ol className="steps">
          {ORDER_STEPS.map(([s, label], i) => <li key={s} className={i < rank ? 'done' : i === rank ? 'now' : ''}><i />{label}</li>)}
        </ol>
      )}

      <div className="cart-layout">
        <div className="panel">
          {o.items.map((it) => (
            <div key={it.id} className={`cart-row ${it.status === 'cancelled' ? 'off' : ''}`}>
              <span className="cart-img"><Img src={it.image} alt={it.description} label={it.brandName} /></span>
              <div className="cart-info">
                <div className="pcard-brand">{it.brandName}</div>
                {it.productId ? <Link to={`/p/${it.productId}`} className="cart-name">{it.description}</Link> : <span className="cart-name">{it.description}</span>}
                <div className="muted">官网 {yen(it.listPrice)} · 供货价 {yen(it.unitPrice)} × {it.qty}</div>
              </div>
              <div className="cart-qty"><StatusTag map={ITEM_STATUS} value={it.status} /></div>
              <div className="cart-amt"><b>{yen(it.unitPrice * it.qty)}</b></div>
            </div>
          ))}
        </div>
        <aside className="stack">
          <div className="panel">
            <h2>金额</h2>
            <div className="line"><span>商品</span><b>{yen(o.goodsAmount)}</b></div>
            <div className="line"><span>邮费</span><b>{o.shippingFee ? yen(o.shippingFee) : '发货时结算'}</b></div>
            <div className="line"><span>已付</span><b>{yen(o.paidJpy + o.shippingPaidJpy)}</b></div>
            {o.status !== 'cancelled' && <div className="line total"><span>{o.payMode === 'credit' ? '未结（进对账单）' : '待付'}</span><b>{yen(Math.max(due, 0))}</b></div>}
            {o.payments.map((p) => <div key={p.id} className="line muted"><span>{dt(p.paidAt)} {PAYMENT_METHOD[p.method] ?? p.method}{p.purpose === 'shipping' ? '（邮费）' : ''}</span><span>{yen(p.amountJpy)}</span></div>)}
          </div>
          <div className="panel">
            <h2>收货与物流</h2>
            {o.address ? <p>{o.address.recipient} · {o.address.phone}<br /><span className="muted">{COUNTRY[o.address.country] ?? o.address.country} {o.address.address}</span></p> : <p className="muted">未指定收货地址，客户经理会和你确认。</p>}
            {o.shipments.length === 0 && <p className="muted">还没有发货。</p>}
            {o.shipments.map((s) => (
              <div key={s.id} className="ship">
                <b>{s.carrier}{s.trackingNo ? ` · ${s.trackingNo}` : ''}</b>
                <span className="muted">{ROUTE[s.route]} · {dt(s.shippedAt)} 发出{s.deliveredAt ? ` · ${dt(s.deliveredAt)} 签收` : ''}</span>
              </div>
            ))}
            {o.remark && <p className="muted">备注：{o.remark}</p>}
          </div>
        </aside>
      </div>
    </div>
  );
}
