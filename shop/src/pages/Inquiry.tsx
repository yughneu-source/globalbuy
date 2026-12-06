import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { DEMAND_STATUS, dt, yen } from '../format';
import { Demand, OrderFull } from '../types';
import { Btn, Empty, ErrorBox, Field, Note, StatusTag, useAction, useLoad } from '../ui';

const QUOTE_VALID_MS = 24 * 3600 * 1000;
const lines = (s: string) => s.split(/[\n\s]+/).map((x) => x.trim()).filter(Boolean);

export function Inquiry() {
  const [params] = useSearchParams();
  const nav = useNavigate();
  const { me, refresh } = useAuth();
  const brandId = Number(params.get('brandId')) || undefined;
  const [description, setDescription] = useState(params.get('q') ?? '');
  const [links, setLinks] = useState('');
  const [qty, setQty] = useState('1');
  const [maxPrice, setMaxPrice] = useState('');
  const { data, error, reload } = useLoad(() => api.get<Demand[]>('/shop/demands'));
  const { run, busy } = useAction();
  const all = lines(links);
  const badLink = all.find((u) => !/^https?:\/\//i.test(u));

  const submit = async () => {
    // 图片链接和网页链接都贴在一起：按后缀区分
    const images = all.filter((u) => /\.(jpe?g|png|webp|gif|avif)(\?|$)/i.test(u));
    const r = await run(() => api.post('/shop/demands', {
      description: description.trim(), brandId, qty: Number(qty) || 1, maxPrice: maxPrice ? Number(maxPrice) : undefined,
      images: images.length ? images : undefined, links: all.filter((u) => !images.includes(u)).length ? all.filter((u) => !images.includes(u)) : undefined,
    }), '已提交，客服找到货后会在这里报价');
    if (r) { setDescription(''); setLinks(''); setQty('1'); setMaxPrice(''); reload(); }
  };
  const accept = async (d: Demand) => {
    const addressId = me?.addresses.find((a) => a.isDefault)?.id ?? me?.addresses[0]?.id;
    const o = await run(() => api.post<OrderFull>(`/shop/demands/${d.id}/accept`, { addressId }));
    if (o) { refresh().catch(() => {}); nav(`/orders/${o.id}`, { state: { notice: o.notice } }); }
  };

  return (
    <div className="page">
      <div className="page-head"><div><h1>询价找货</h1><p className="muted">商城里没有的款式、颜色、尺寸，或配货款：告诉我们要什么，客服找到后报价，接受报价即生成订单</p></div></div>
      <div className="cart-layout">
        <div className="panel form">
          <h2>提交新的询价</h2>
          <Field label="要找什么" hint="品牌、款式名、型号、颜色、尺寸，越具体越快">
            <textarea className="input" rows={3} maxLength={1000} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="例：Hermès Picotin 18 金棕色 银扣" />
          </Field>
          <Field label="官网链接 / 图片链接（可选）" hint={badLink ? <span className="warn-text">"{badLink.slice(0, 30)}" 需以 http(s):// 开头</span> : '每行一个。手机里的图片请先发给客户经理'}>
            <textarea className="input" rows={2} value={links} onChange={(e) => setLinks(e.target.value)} placeholder="https://…" />
          </Field>
          <div className="row2">
            <Field label="数量"><input className="input" inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value.replace(/\D/g, ''))} /></Field>
            <Field label="可接受的最高单价（日元，可选）"><input className="input" inputMode="numeric" value={maxPrice} onChange={(e) => setMaxPrice(e.target.value.replace(/\D/g, ''))} placeholder="不填则按报价" /></Field>
          </div>
          <Btn kind="primary" disabled={busy || !description.trim() || !!badLink || all.length > 9} onClick={submit}>提交询价</Btn>
        </div>
        <aside className="panel">
          <h2>怎么报价</h2>
          <ul className="facts">
            <li>有供货折扣的品牌按折扣报价；原价品牌、配货款单独报价</li>
            <li>报价 24 小时内有效，过期可以要求重新报价</li>
            <li>暂时买不到的会进入排队，到货第一时间通知</li>
          </ul>
        </aside>
      </div>

      <h2 className="sec-title">我的询价</h2>
      <ErrorBox error={error} />
      {data?.length === 0 && <Empty>还没有询价记录。</Empty>}
      <div className="panel list">
        {data?.map((d) => {
          const expired = d.status === 'quoted' && d.quotedAt && Date.now() - new Date(d.quotedAt).getTime() > QUOTE_VALID_MS;
          return (
            <div key={d.id} className="demand-row">
              <div className="order-main">
                <b>{d.description}</b>
                <span className="muted">{d.requestNo} · {dt(d.createdAt)}{d.brandName ? ` · ${d.brandName}` : ''} · {d.qty} 件{d.maxPrice ? ` · 最高 ${yen(d.maxPrice)}` : ''}</span>
                {d.quoteNote && <span className="muted">客服说明：{d.quoteNote}</span>}
              </div>
              {d.unitPrice !== null && (
                <div className="order-amt"><b>{yen(d.unitPrice)}</b>{d.listPrice !== null && <span className="muted">官网 {yen(d.listPrice)}</span>}</div>
              )}
              <div className="demand-act">
                <StatusTag map={DEMAND_STATUS} value={d.status} />
                {d.status === 'quoted' && (expired ? <span className="muted">报价已过期，请联系客服重新报价</span> : <Btn kind="primary" disabled={busy} onClick={() => accept(d)}>接受报价并下单</Btn>)}
                {d.orderId && <Link to={`/orders/${d.orderId}`}>查看订单 →</Link>}
              </div>
            </div>
          );
        })}
      </div>
      {data?.some((d) => d.status === 'quoted') && <Note>接受报价后按你的默认收货地址和付款方式生成订单，可在订单里查看进度。</Note>}
    </div>
  );
}
