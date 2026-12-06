import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { CUSTOMER_TYPE, dt, factor, pct, yen } from '../format';
import { BrandSelect, brandLabel, loadBrands } from '../pickers';
import { Btn, Card, ErrorBox, Field, FormGrid, Input, Modal, num, Page, Select, str, Table, useAction, useForm, useLoad } from '../ui';
import { Rule } from './Catalog';

const CURRENCIES = ['CNY', 'USD', 'HKD'];

/** 报价规则：同行 = 官网含税价 × 折扣；零售 = 原价上浮；最低利润率低于下限的订单需财务审核 */
export function PriceRules() {
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const brandId = params.get('brandId') ?? '';
  const [type, setType] = useState('');
  const { data: rules, error, reload } = useLoad(() => api.get<Rule[]>(`/admin/price-rules${brandId ? `?brandId=${brandId}` : ''}`), [brandId]);
  const { data: brands } = useLoad(loadBrands);
  const brandName = useMemo(() => new Map((brands ?? []).map((b) => [b.id, brandLabel(b)])), [brands]);
  const [edit, setEdit] = useState<Rule | 'new' | null>(null);
  const { run } = useAction();
  const merch = can('merchandiser');
  const rows = rules?.filter((r) => !type || r.customerType === type)
    .sort((a, b) => (brandName.get(a.brandId ?? 0) ?? '').localeCompare(brandName.get(b.brandId ?? 0) ?? '') || a.customerType.localeCompare(b.customerType));
  const remove = (r: Rule) => confirm('删除这条报价规则？') && run(() => api.del(`/admin/price-rules/${r.id}`), '已删除').then((x) => x && reload());

  return (
    <Page title="报价规则" sub="优先级：规格 > 款式 > 品牌；指定客户等级的优先。同行按含税价折扣（如 0.9 = 9 折），零售按原价上浮（如 1.15）；零售没有设置规则的品牌默认 × 1.10。邮费另计。"
      actions={merch && <Btn kind="primary" onClick={() => setEdit('new')}>+ 新增规则</Btn>}>
      <Card>
        <div className="filters" style={{ marginBottom: 12 }}>
          <div style={{ minWidth: 240 }}><BrandSelect label="" value={brandId} onChange={(v) => setParams(v ? { brandId: v } : {})} placeholder="全部品牌" /></div>
          <Select aria-label="客户类型" value={type} onChange={(e) => setType(e.target.value)} placeholder="全部客户类型" options={Object.entries(CUSTOMER_TYPE)} />
        </div>
        <ErrorBox error={error} />
        <Table<Rule>
          rows={rows}
          rowKey={(r) => r.id}
          empty="没有规则"
          cols={[
            { title: '品牌', render: (r) => (r.brandId ? brandName.get(r.brandId) ?? `#${r.brandId}` : '—') },
            { title: '范围', render: (r) => (r.skuId ? `规格 #${r.skuId}` : r.productId ? `款式 #${r.productId}` : '整个品牌') },
            { title: '客户', render: (r) => `${CUSTOMER_TYPE[r.customerType]}${r.customerLevel ? ` · ${r.customerLevel}` : ''}` },
            { title: '系数', align: 'right', render: (r) => <b>{factor(r.priceFactor)}</b> },
            { title: '稀缺加价', align: 'right', render: (r) => (r.scarcityPremium ? yen(r.scarcityPremium) : '—') },
            { title: '最低利润率', align: 'right', render: (r) => pct(r.minMargin) },
            { title: '有效期', render: (r) => (r.validFrom || r.validTo ? `${r.validFrom ?? ''} ~ ${r.validTo ?? ''}` : '长期') },
            { title: '', render: (r) => merch && <div className="row-gap"><Btn kind="link" onClick={() => setEdit(r)}>编辑</Btn><Btn kind="link" onClick={() => remove(r)}>删除</Btn></div> },
          ]}
        />
      </Card>
      <FxCard canEdit={merch} />
      <RuleModal key={edit === 'new' ? 'new' : edit?.id ?? 'none'} rule={edit} defaultBrand={brandId} onClose={() => setEdit(null)} onDone={() => { setEdit(null); reload(); }} />
    </Page>
  );
}

function RuleModal({ rule, defaultBrand, onClose, onDone }: { rule: Rule | 'new' | null; defaultBrand: string; onClose(): void; onDone(): void }) {
  const r = rule && rule !== 'new' ? rule : undefined;
  const f = useForm({
    brandId: r?.brandId ? String(r.brandId) : defaultBrand, customerType: r?.customerType ?? 'wholesale', customerLevel: r?.customerLevel ?? '',
    priceFactor: r ? String(r.priceFactor) : '', scarcityPremium: r?.scarcityPremium ? String(r.scarcityPremium) : '',
    minMargin: r?.minMargin !== null && r?.minMargin !== undefined ? String(+(r.minMargin * 100).toFixed(2)) : '', validFrom: r?.validFrom ?? '', validTo: r?.validTo ?? '',
  });
  const { run, busy } = useAction();
  const pf = num(f.v.priceFactor);
  const submit = async () => {
    const mm = num(f.v.minMargin);
    const common = {
      priceFactor: pf, scarcityPremium: num(f.v.scarcityPremium) ?? 0, minMargin: mm === undefined ? null : mm / 100,
      validFrom: str(f.v.validFrom) ?? null, validTo: str(f.v.validTo) ?? null, customerLevel: str(f.v.customerLevel) ?? null,
    };
    const x = await run(() => (r ? api.patch(`/admin/price-rules/${r.id}`, common) : api.post('/admin/price-rules', {
      ...common, brandId: num(f.v.brandId), customerType: f.v.customerType,
      minMargin: common.minMargin ?? undefined, validFrom: common.validFrom ?? undefined, validTo: common.validTo ?? undefined, customerLevel: common.customerLevel ?? undefined,
    })), '已保存');
    if (x) onDone();
  };
  return (
    <Modal title={r ? '编辑报价规则' : '新增报价规则'} open={!!rule} onClose={onClose} footer={<><Btn onClick={onClose}>取消</Btn><Btn kind="primary" disabled={busy || !pf || (!r && !f.v.brandId)} onClick={submit}>保存</Btn></>}>
      <FormGrid>
        {!r && <BrandSelect value={f.v.brandId} onChange={(v) => f.setV((s) => ({ ...s, brandId: v }))} />}
        {!r && <Field label="客户类型"><Select {...f.bind('customerType')} options={Object.entries(CUSTOMER_TYPE)} /></Field>}
        <Field label="客户等级" hint="留空 = 该类型所有客户"><Input {...f.bind('customerLevel')} placeholder="如 vip" /></Field>
        <Field label="系数" hint={pf ? `= ${factor(pf)}` : '同行 0.9 = 9 折；零售 1.15 = 上浮 15%'}><Input type="number" step="0.01" min={0} {...f.bind('priceFactor')} /></Field>
        <Field label="稀缺加价（日元）"><Input type="number" min={0} {...f.bind('scarcityPremium')} /></Field>
        <Field label="最低利润率（%）" hint="低于此值的订单需财务审核"><Input type="number" step="0.1" {...f.bind('minMargin')} /></Field>
        <Field label="生效日"><Input type="date" {...f.bind('validFrom')} /></Field>
        <Field label="失效日"><Input type="date" {...f.bind('validTo')} /></Field>
      </FormGrid>
    </Modal>
  );
}

interface Fx { currency: string; jpyPerUnit: number; markup: number; effectiveAt: string }
function FxCard({ canEdit }: { canEdit: boolean }) {
  const { data: list, reload } = useLoad(() => api.get<Fx[]>('/admin/fx-rates'));
  const data = CURRENCIES.map((c) => list?.find((x) => x.currency === c) ?? null);
  const f = useForm({ currency: 'CNY', jpyPerUnit: '', markup: '' });
  const { run, busy } = useAction();
  const [open, setOpen] = useState(false);
  const submit = async () => {
    const r = await run(() => api.post('/admin/fx-rates', { currency: f.v.currency, jpyPerUnit: num(f.v.jpyPerUnit), markup: (num(f.v.markup) ?? 0) / 100 }), '汇率已更新');
    if (r) { setOpen(false); reload(); }
  };
  return (
    <Card title="汇率（外币报价用）" extra={canEdit && <Btn onClick={() => setOpen(true)}>更新汇率</Btn>}>
      <Table
        rows={CURRENCIES.map((c, i) => ({ c, fx: data[i] }))}
        rowKey={(r) => r.c}
        cols={[
          { title: '币种', render: (r) => r.c },
          { title: '1 单位 = 日元', align: 'right', render: (r) => r.fx?.jpyPerUnit ?? <span className="muted">未设置</span> },
          { title: '汇率加成', align: 'right', render: (r) => (r.fx ? pct(r.fx.markup) : '—') },
          { title: '更新时间', render: (r) => dt(r.fx?.effectiveAt) },
        ]}
      />
      <Modal title="更新汇率" open={open} onClose={() => setOpen(false)} footer={<><Btn onClick={() => setOpen(false)}>取消</Btn><Btn kind="primary" disabled={busy || !num(f.v.jpyPerUnit)} onClick={submit}>保存</Btn></>}>
        <FormGrid>
          <Field label="币种"><Select {...f.bind('currency')} options={CURRENCIES.map((c) => [c, c])} /></Field>
          <Field label="1 单位 = 日元"><Input type="number" step="0.0001" min={0} {...f.bind('jpyPerUnit')} placeholder="如 21.5" /></Field>
          <Field label="汇率加成（%）" hint="抵消汇率波动，报价时按更不利的汇率换算"><Input type="number" step="0.1" min={0} max={20} {...f.bind('markup')} /></Field>
        </FormGrid>
      </Modal>
    </Card>
  );
}
