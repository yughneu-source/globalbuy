import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { useCart } from '../cart';
import { factor, skuLabel, TAG, yen } from '../format';
import { ProductFull } from '../types';
import { Btn, ErrorBox, Img, Note, Qty, useLoad, useToast } from '../ui';

const STOCK: Record<string, string> = { in_stock: '官网有货', out_of_stock: '官网暂时缺货，下单后排队采购', unknown: '' };

export function ProductDetail() {
  const id = Number(useParams().id);
  const nav = useNavigate();
  const cart = useCart();
  const { can } = useAuth();
  const toast = useToast();
  const { data: p, error } = useLoad(() => api.get<ProductFull>(`/shop/products/${id}`), [id]);
  const [skuId, setSkuId] = useState<number | null>(null);
  const [img, setImg] = useState(0);
  const [qty, setQty] = useState(1);
  useEffect(() => { setImg(0); setQty(1); setSkuId(p && p.skus.length === 1 ? p.skus[0].id : null); }, [p]);

  const colors = useMemo(() => [...new Set(p?.skus.map((s) => s.color).filter(Boolean) as string[])], [p]);
  const sku = p?.skus.find((s) => s.id === skuId);
  if (error) return <div className="page"><ErrorBox error={error} /><p><Link to="/products">← 返回商品列表</Link></p></div>;
  if (!p) return <div className="page muted">加载中…</div>;

  const prices = p.skus.map((s) => s.price).filter((x): x is number => x !== null);
  const lists = p.skus.map((s) => s.listPrice).filter((x): x is number => x !== null);
  const shownPrice = sku ? sku.price : prices.length ? Math.min(...prices) : null;
  const shownList = sku ? sku.listPrice : lists.length ? Math.min(...lists) : null;
  const multi = !sku && new Set(prices).size > 1;
  const canBuy = !!sku && sku.price !== null;
  const add = (go: boolean) => {
    if (!sku) return;
    cart.add({ skuId: sku.id, productId: p.id, qty });
    if (go) nav('/cart'); else toast('已加入购物车');
  };
  const inquiryLink = `/inquiry?brandId=${p.brandId}&q=${encodeURIComponent([p.name, p.modelNo, sku ? skuLabel(sku) : ''].filter(Boolean).join(' '))}`;

  return (
    <div className="page">
      <div className="crumbs">
        <Link to="/">首页</Link> / <Link to={`/products?brandId=${p.brandId}`}>{p.brandNameEn}</Link>
        {p.category && <> / <Link to={`/products?categoryId=${p.category.id}`}>{p.category.name}</Link></>} / <span>{p.name}</span>
      </div>
      <div className="detail">
        <div className="gallery">
          <Img className="gallery-main" src={p.images[img]} alt={`${p.brandName} ${p.name}`} label={p.brandNameEn} />
          {p.images.length > 1 && (
            <div className="gallery-thumbs">
              {p.images.map((u, i) => (
                <button key={u + i} type="button" className={i === img ? 'on' : ''} aria-label={`第 ${i + 1} 张图`} onClick={() => setImg(i)}><Img src={u} alt="" label="" /></button>
              ))}
            </div>
          )}
        </div>

        <div className="info">
          <Link to={`/products?brandId=${p.brandId}`} className="info-brand">{p.brandNameEn} <span>{p.brandName}</span></Link>
          <h1>{p.nameZh ?? p.name}</h1>
          <p className="muted">{[p.nameZh && p.name, p.series, p.modelNo && `型号 ${p.modelNo}`, p.material].filter(Boolean).join(' · ')}</p>
          {p.tags.length > 0 && <div className="badges static">{p.tags.map((t) => <span key={t} className={`badge badge-${t}`}>{TAG[t] ?? t}</span>)}</div>}

          <div className="buybox">
            <div className="buy-price">
              {shownPrice !== null ? <b>{yen(shownPrice)}{multi && <small> 起</small>}</b> : <b className="ask">需询价</b>}
              {p.factor !== null && p.factor !== 1 && shownPrice !== null && <span className="off">{factor(p.factor)}</span>}
            </div>
            <div className="muted">{shownList !== null ? <>日本官网含税价 {yen(shownList)}{multi && ' 起'} · </> : null}供货价不含邮费</div>
          </div>

          {p.skus.length > 1 && (
            <div className="opts" role="group" aria-label="选择规格">
              <div className="opt-label">规格{colors.length > 0 && sku?.color ? `：${skuLabel(sku)}` : ''}</div>
              <div className="chips">
                {p.skus.map((s) => (
                  <button key={s.id} type="button" className={`chip ${s.id === skuId ? 'on' : ''}`} aria-pressed={s.id === skuId} onClick={() => setSkuId(s.id)}>
                    {skuLabel(s)}{s.price !== null && new Set(prices).size > 1 && <small>{yen(s.price)}</small>}
                  </button>
                ))}
              </div>
            </div>
          )}
          {sku && STOCK[sku.stockStatus] && <p className="muted">{STOCK[sku.stockStatus]}</p>}

          <div className="buy-row">
            <Qty value={qty} onChange={setQty} />
            {!can('orderer') ? <span className="muted">当前账号只能查看，下单请用主账号或下单员账号</span> : canBuy || !sku ? (
              <>
                <Btn kind="primary" disabled={!canBuy} onClick={() => add(true)}>{sku ? '立即下单' : '请先选规格'}</Btn>
                <Btn disabled={!canBuy} onClick={() => add(false)}>加入购物车</Btn>
              </>
            ) : <Link to={inquiryLink} className="btn btn-primary">提交询价</Link>}
          </div>

          {p.needsConfirm && <Note tone="warn">配货 / 稀缺款：下单后由资深买手到店采购，能否买到和到货时间需要确认，买不到会全额退款。</Note>}
          {p.logisticsNote && <Note>物流提示：{p.logisticsNote}</Note>}
          <ul className="facts">
            <li>以本公司名义在日本直营店 / 百货店购买，附购买凭证</li>
            <li>到仓质检拍照后发货：日本直邮或经香港中转</li>
            <li>价格随官网价和汇率调整，以下单时为准</li>
          </ul>
          <p className="muted">
            {p.sourceUrl && <><a href={p.sourceUrl} target="_blank" rel="noreferrer noopener">在品牌官网查看 ↗</a> · </>}
            <Link to={inquiryLink}>要别的颜色 / 尺寸？去询价</Link>
          </p>
        </div>
      </div>

      {(p.description || p.skus.length > 1) && (
        <section className="detail-more">
          {p.description && <><h2>商品说明</h2><p className="desc">{p.description}</p></>}
          {p.skus.length > 1 && (
            <>
              <h2>全部规格</h2>
              <div className="tbl-wrap">
                <table className="tbl">
                  <thead><tr><th>规格</th><th>编码</th><th className="r">官网含税价</th><th className="r">供货价</th></tr></thead>
                  <tbody>{p.skus.map((s) => <tr key={s.id}><td>{skuLabel(s)}</td><td>{s.skuCode ?? '—'}</td><td className="r">{yen(s.listPrice)}</td><td className="r"><b>{s.price !== null ? yen(s.price) : '询价'}</b></td></tr>)}</tbody>
                </table>
              </div>
            </>
          )}
        </section>
      )}
    </div>
  );
}
