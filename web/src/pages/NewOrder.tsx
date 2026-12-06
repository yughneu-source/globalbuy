import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { factor, pct, PROCUREMENT, yen } from '../format';
import { Customer, CustomerSelect, SkuPicker } from '../pickers';
import { Btn, Card, Field, FormGrid, Input, Note, num, Page, Select, str, TextArea, useAction } from '../ui';

interface Line { key: number; brandId: string; skuId?: number; skuLabel?: string; listPrice: string; description: string; qty: string; procurement: string; override: string }
interface Quote {
  description: string; listPrice: number; priceFactor: number; unitPrice: number; procurement: string; marginWarning: boolean;
  channel: { channelName: string; discountRate: number } | null; margin: { profit: number; marginRate: number } | null; // 无利润查看权限时为 null
}

let seq = 1;
const blank = (): Line => ({ key: seq++, brandId: '', listPrice: '', description: '', qty: '1', procurement: '', override: '' });

/** 后台手工建单：逐件试算报价和预估利润，确认后提交 */
export function NewOrder() {
  const nav = useNavigate();
  const [customerId, setCustomerId] = useState('');
  const [customer, setCustomer] = useState<Customer>();
  const [payMode, setPayMode] = useState('full');
  const [deposit, setDeposit] = useState('');
  const [route, setRoute] = useState('');
  const [remark, setRemark] = useState('');
  const [lines, setLines] = useState<Line[]>([blank()]);
  const [quotes, setQuotes] = useState<Record<number, Quote | string>>({});
  const { run, busy } = useAction();

  const update = (key: number, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const payload = (l: Line) => ({
    skuId: l.skuId, brandId: l.skuId ? undefined : num(l.brandId), listPrice: l.skuId ? undefined : num(l.listPrice),
    unitPriceOverride: num(l.override), procurement: str(l.procurement) as 'A' | 'B' | 'C' | undefined,
  });
  const ready = (l: Line) => !!(l.skuId || (l.brandId && num(l.listPrice)));

  // 每件商品改动后自动试算（防抖）
  useEffect(() => {
    if (!customerId) return;
    const t = setTimeout(() => {
      for (const l of lines) {
        if (!ready(l)) continue;
        api.post<Quote>('/admin/quote', { customerId: Number(customerId), ...payload(l) })
          .then((q) => setQuotes((s) => ({ ...s, [l.key]: q })))
          .catch((e: Error) => setQuotes((s) => ({ ...s, [l.key]: e.message })));
      }
    }, 300);
    return () => clearTimeout(t);
  }, [customerId, lines]); // eslint-disable-line react-hooks/exhaustive-deps

  const ok = lines.filter(ready);
  const total = ok.reduce((s, l) => { const q = quotes[l.key]; return s + (typeof q === 'object' ? q.unitPrice * (num(l.qty) ?? 1) : 0); }, 0);
  const warn = ok.some((l) => typeof quotes[l.key] === 'object' && (quotes[l.key] as Quote).marginWarning);
  const failed = ok.some((l) => typeof quotes[l.key] === 'string');

  const submit = async () => {
    const o = await run(() => api.post<{ id: number }>('/admin/orders', {
      customerId: Number(customerId), payMode, ...(payMode === 'deposit' && num(deposit) ? { depositAmount: num(deposit) } : {}), route: str(route), remark: str(remark), currency: customer?.currency,
      items: ok.map((l) => ({ ...payload(l), qty: num(l.qty) ?? 1, description: str(l.description) })),
    }), '订单已创建');
    if (o) nav(`/orders/${o.id}`);
  };

  return (
    <Page crumbs={[{ to: '/orders', label: '订单' }]} title="新建订单" sub="选择客户和商品，系统按报价规则自动算价和预估利润。邮费另计，发货前再设置。">
      <Card title="客户与付款">
        <FormGrid>
          <CustomerSelect value={customerId} onChange={(v, c) => { setCustomerId(v); setCustomer(c); setPayMode(c?.creditLimit ? 'credit' : 'full'); setQuotes({}); }} />
          <Field label="付款方式" hint={payMode === 'deposit' ? '收到定金开始采购，尾款付清才能发货' : undefined}>
            <Select value={payMode} onChange={(e) => setPayMode(e.target.value)} options={[['full', '先付款'], ['deposit', '定金（先付一部分）'], ['credit', '授信（从额度扣除）']]} />
          </Field>
          {payMode === 'deposit' && <Field label="定金（日元）" hint="不填按商品总额的 30%"><Input type="number" min={1} value={deposit} onChange={(e) => setDeposit(e.target.value)} /></Field>}
          <Field label="发货方式"><Select value={route} onChange={(e) => setRoute(e.target.value)} placeholder="稍后决定" options={[['jp_direct', '日本直邮'], ['cbec', '跨境电商'], ['hk_transit', '香港中转']]} /></Field>
          <Field label="报价币种"><Input value={customer?.currency ?? ''} disabled /></Field>
        </FormGrid>
      </Card>

      {lines.map((l, idx) => {
        const q = quotes[l.key];
        return (
          <Card key={l.key} title={`商品 ${idx + 1}`} extra={lines.length > 1 && <Btn kind="link" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>删除</Btn>}>
            <FormGrid>
              <SkuPicker brandId={l.brandId} onBrand={(v) => update(l.key, { brandId: v, skuId: undefined })}
                onSku={(s) => update(l.key, { skuId: s.skuId, skuLabel: s.label, listPrice: s.listPrice ? String(s.listPrice) : l.listPrice })} />
              <Field label="官网含税价（日元）"><Input type="number" min={0} disabled={!!l.skuId} value={l.listPrice} onChange={(e) => update(l.key, { listPrice: e.target.value })} /></Field>
              <Field label="数量"><Input type="number" min={1} value={l.qty} onChange={(e) => update(l.key, { qty: e.target.value })} /></Field>
              <Field label="采购方式"><Select value={l.procurement} onChange={(e) => update(l.key, { procurement: e.target.value })} placeholder="按品牌默认" options={Object.entries(PROCUREMENT)} /></Field>
              <Field label="手工单价" hint="不填按报价规则；零售没有规则时按官网价 × 1.10"><Input type="number" min={0} value={l.override} onChange={(e) => update(l.key, { override: e.target.value })} /></Field>
              {!l.skuId && <Field label="商品描述" wide><Input value={l.description} placeholder="如：Lady Dior 中号 黑色 金扣" onChange={(e) => update(l.key, { description: e.target.value })} /></Field>}
            </FormGrid>
            {!customerId && ready(l) && <p className="muted">先选择客户才能试算。</p>}
            {typeof q === 'string' && <Note tone="err">{q}</Note>}
            {typeof q === 'object' && ready(l) && (
              <div className="row-gap" style={{ marginTop: 12, fontSize: 14 }}>
                <span>供货系数 <b>{factor(q.priceFactor)}</b></span>
                <span>客户单价 <b>{yen(q.unitPrice)}</b></span>
                <span>采购 <b>{q.procurement}</b></span>
                {q.margin && <>
                  <span>渠道 <b>{q.channel ? `${q.channel.channelName} −${pct(q.channel.discountRate, 0)}` : '无折扣渠道'}</b></span>
                  <span>预估净利 <b className={q.marginWarning ? 'bad' : 'ok'}>{yen(q.margin.profit)} · {pct(q.margin.marginRate)}</b></span>
                </>}
                {q.marginWarning && <span className="tag tag-amber">低于利润下限，需财务审核</span>}
              </div>
            )}
          </Card>
        );
      })}

      <div className="row-gap" style={{ justifyContent: 'space-between' }}>
        <Btn onClick={() => setLines((ls) => [...ls, blank()])}>+ 再加一件</Btn>
        <div className="row-gap">
          <span className="muted">{ok.length} 件商品 · 合计 <b style={{ color: 'var(--text)', fontSize: 18 }}>{yen(total)}</b>（邮费另计）</span>
          <Btn kind="primary" disabled={busy || !customerId || !ok.length || failed} onClick={submit}>{warn ? '提交（需审核）' : '提交订单'}</Btn>
        </div>
      </div>
      <Field label="备注" wide><TextArea value={remark} onChange={(e) => setRemark(e.target.value)} /></Field>
    </Page>
  );
}
