import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { useCart } from '../cart';
import { COUNTRY, ROUTE, skuLabel, yen } from '../format';
import { OrderFull, ProductFull } from '../types';
import { Btn, Empty, ErrorBox, Field, Img, Note, Qty, useAction, useLoad } from '../ui';

export function Cart() {
  const cart = useCart();
  const { me, refresh } = useAuth();
  const nav = useNavigate();
  const ids = useMemo(() => [...new Set(cart.items.map((i) => i.productId))].sort((a, b) => a - b), [cart.items]);
  // 每次进购物车都按最新报价重算；已下架的商品取不到
  const { data: products, error, loading } = useLoad(
    () => Promise.all(ids.map((id) => api.get<ProductFull>(`/shop/products/${id}`).catch(() => null))), [ids.join(',')],
  );
  const lines = cart.items.map((i) => {
    const p = products?.find((x) => x?.id === i.productId) ?? null;
    const sku = p?.skus.find((s) => s.id === i.skuId) ?? null;
    return { ...i, p, sku, ok: !!sku && sku.price !== null, amount: sku?.price ? sku.price * i.qty : 0 };
  });
  const ready = !!products && !loading;
  const good = lines.filter((l) => l.ok);
  const bad = ready ? lines.filter((l) => !l.ok) : [];
  const total = good.reduce((s, l) => s + l.amount, 0);
  const credit = me?.credit;
  const hasCredit = !!credit && credit.creditLimit > 0;

  const [addressId, setAddressId] = useState('');
  const [route, setRoute] = useState('');
  const [payMode, setPayMode] = useState<'credit' | 'full'>('full');
  const [remark, setRemark] = useState('');
  useEffect(() => { setAddressId(String(me?.addresses.find((a) => a.isDefault)?.id ?? me?.addresses[0]?.id ?? '')); }, [me]);
  useEffect(() => { setPayMode(hasCredit ? 'credit' : 'full'); }, [hasCredit]);
  const { run, busy } = useAction();

  const submit = async () => {
    const o = await run(() => api.post<OrderFull>('/shop/orders', {
      items: good.map((l) => ({ skuId: l.skuId, qty: l.qty })), addressId: addressId ? Number(addressId) : undefined,
      route: route || undefined, payMode, remark: remark.trim() || undefined,
    }));
    if (!o) return;
    good.forEach((l) => cart.remove(l.skuId));
    refresh().catch(() => {});
    nav(`/orders/${o.id}`, { state: { notice: o.notice } });
  };

  if (cart.items.length === 0) return <div className="page"><h1>购物车</h1><Empty>购物车是空的。<Link to="/products">去选商品</Link></Empty></div>;
  return (
    <div className="page">
      <div className="page-head"><div><h1>购物车</h1><p className="muted">价格按当前报价实时计算，以提交订单时为准</p></div></div>
      <ErrorBox error={error} />
      {bad.length > 0 && <Note tone="warn">有 {bad.length} 件商品已下架或暂无报价，不会进入订单。可以移除，或改为询价。</Note>}
      <div className="cart-layout">
        <div className="panel">
          {lines.map((l) => (
            <div key={l.skuId} className={`cart-row ${ready && !l.ok ? 'off' : ''}`}>
              <Link to={`/p/${l.productId}`} className="cart-img"><Img src={l.p?.images[0]} alt={l.p?.name ?? '商品'} label={l.p?.brandNameEn ?? ''} /></Link>
              <div className="cart-info">
                <div className="pcard-brand">{l.p?.brandNameEn ?? ''}</div>
                <Link to={`/p/${l.productId}`} className="cart-name">{(l.p?.nameZh ?? l.p?.name) ?? (ready ? '商品已下架' : '加载中…')}</Link>
                <div className="muted">{l.sku ? skuLabel(l.sku) : ''}{l.sku?.listPrice ? ` · 官网 ${yen(l.sku.listPrice)}` : ''}</div>
                {ready && !l.ok && <div className="warn-text">{l.sku ? '暂无报价' : '已下架'} · {l.p && <Link to={`/inquiry?brandId=${l.p.brandId}&q=${encodeURIComponent(l.p.name)}`}>改为询价</Link>}</div>}
                {l.p?.needsConfirm && <div className="warn-text">配货款，下单后需确认</div>}
              </div>
              <div className="cart-qty">
                <Qty value={l.qty} onChange={(n) => cart.setQty(l.skuId, n)} label={`${l.p?.nameZh ?? l.p?.name ?? ''} 数量`} />
                <Btn kind="link" onClick={() => cart.remove(l.skuId)}>移除</Btn>
              </div>
              <div className="cart-amt">{l.ok ? <><b>{yen(l.amount)}</b>{l.qty > 1 && <span className="muted">{yen(l.sku!.price)} × {l.qty}</span>}</> : <span className="muted">—</span>}</div>
            </div>
          ))}
        </div>

        <aside className="panel checkout">
          <h2>结算</h2>
          <Field label="收货地址" hint={me?.addresses.length ? undefined : <>还没有地址，可以先下单，或到 <Link to="/account">账户</Link> 添加</>}>
            <select className="input" value={addressId} onChange={(e) => setAddressId(e.target.value)}>
              <option value="">暂不指定（由客户经理确认）</option>
              {me?.addresses.map((a) => <option key={a.id} value={a.id}>{COUNTRY[a.country] ?? a.country} · {a.recipient} · {a.address.slice(0, 18)}</option>)}
            </select>
          </Field>
          <Field label="发货方式">
            <select className="input" value={route} onChange={(e) => setRoute(e.target.value)}>
              <option value="">由客户经理安排</option>
              <option value="jp_direct">{ROUTE.jp_direct}</option>
              <option value="hk_transit">{ROUTE.hk_transit}</option>
            </select>
          </Field>
          {hasCredit && (
            <Field label="付款方式">
              <div className="radio">
                <label><input type="radio" name="pay" checked={payMode === 'credit'} onChange={() => setPayMode('credit')} />授信月结<span className="muted">可用 {yen(credit!.available)}</span></label>
                <label><input type="radio" name="pay" checked={payMode === 'full'} onChange={() => setPayMode('full')} />先付款后采购</label>
              </div>
            </Field>
          )}
          <Field label="备注"><textarea className="input" rows={2} maxLength={500} value={remark} onChange={(e) => setRemark(e.target.value)} placeholder="如：要礼盒包装、合并发货" /></Field>
          <div className="sum"><span>商品 {good.reduce((s, l) => s + l.qty, 0)} 件</span><b>{yen(total)}</b></div>
          <p className="hint">邮费另计，发货时按实际重量和线路结算。</p>
          {hasCredit && payMode === 'credit' && total > credit!.available && <Note tone="warn">超出可用授信额度 {yen(total - credit!.available)}：订单会保存为待付款，结清对账单或联系客户经理后继续。</Note>}
          <Btn kind="primary" className="block" disabled={busy || !ready || good.length === 0} onClick={submit}>{busy ? '提交中…' : '提交订单'}</Btn>
        </aside>
      </div>
    </div>
  );
}
