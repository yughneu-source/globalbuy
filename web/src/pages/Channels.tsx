import { useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { CHANNEL_KIND } from '../format';
import { BrandSelect } from '../pickers';
import { Btn, Card, ErrorBox, Field, FormGrid, Input, Modal, num, Page, Select, str, Table, Tag, TextArea, useAction, useForm, useLoad } from '../ui';

interface Channel { id: number; name: string; kind: string; city: string | null; address: string | null; conditions: string | null; active: boolean }

/** 采购渠道（商场 / 直营店）与各品牌折扣：报价时自动选折扣最大的渠道 */
export function Channels() {
  const { can } = useAuth();
  const { data, error, reload } = useLoad(() => api.get<Channel[]>('/admin/channels'));
  const [creating, setCreating] = useState(false);
  const [discountFor, setDiscountFor] = useState<Channel>();
  const editor = can('merchandiser', 'purchase_lead');
  return (
    <Page title="采购渠道" sub="每个商场对不同品牌有不同折扣（含税价折扣）。9 折供货的品牌必须在有折扣的渠道采购才有利润。"
      actions={editor && <Btn kind="primary" onClick={() => setCreating(true)}>+ 新增渠道</Btn>}>
      <Card>
        <ErrorBox error={error} />
        <Table<Channel>
          rows={data}
          rowKey={(c) => c.id}
          empty="还没有采购渠道"
          cols={[
            { title: '名称', render: (c) => <b>{c.name}</b> },
            { title: '类型', render: (c) => CHANNEL_KIND[c.kind] ?? c.kind },
            { title: '城市', render: (c) => c.city ?? '—' },
            { title: '地址', render: (c) => c.address ?? '—' },
            { title: '折扣条件', render: (c) => <span style={{ whiteSpace: 'normal', display: 'block', maxWidth: 280 }}>{c.conditions ?? '—'}</span> },
            { title: '状态', render: (c) => (c.active ? <Tag tone="green">启用</Tag> : <Tag>停用</Tag>) },
            { title: '', render: (c) => editor && <Btn kind="link" onClick={() => setDiscountFor(c)}>设置品牌折扣</Btn> },
          ]}
        />
        <p className="muted" style={{ marginBottom: 0 }}>查看某个品牌在各渠道的折扣：进入"商品 / 品牌"→ 品牌详情。</p>
      </Card>
      <CreateChannel open={creating} onClose={() => setCreating(false)} onDone={() => { setCreating(false); reload(); }} />
      <DiscountModal channel={discountFor} onClose={() => setDiscountFor(undefined)} />
    </Page>
  );
}

function CreateChannel({ open, onClose, onDone }: { open: boolean; onClose(): void; onDone(): void }) {
  const f = useForm({ name: '', kind: 'department_store', city: '东京', address: '', conditions: '' });
  const { run, busy } = useAction();
  const submit = async () => {
    const r = await run(() => api.post('/admin/channels', { name: f.v.name.trim(), kind: f.v.kind, city: str(f.v.city), address: str(f.v.address), conditions: str(f.v.conditions) }), '渠道已创建');
    if (r) { f.reset(); onDone(); }
  };
  return (
    <Modal title="新增采购渠道" open={open} onClose={onClose} footer={<><Btn onClick={onClose}>取消</Btn><Btn kind="primary" disabled={busy || !f.v.name.trim()} onClick={submit}>保存</Btn></>}>
      <FormGrid>
        <Field label="名称"><Input {...f.bind('name')} placeholder="如 伊势丹 新宿店" /></Field>
        <Field label="类型"><Select {...f.bind('kind')} options={Object.entries(CHANNEL_KIND)} /></Field>
        <Field label="城市"><Input {...f.bind('city')} /></Field>
        <Field label="地址" wide><Input {...f.bind('address')} /></Field>
        <Field label="折扣条件" wide><TextArea {...f.bind('conditions')} placeholder="如：外商卡 5%，需提前申请；部分品牌不参加" /></Field>
      </FormGrid>
    </Modal>
  );
}

function DiscountModal({ channel, onClose }: { channel?: Channel; onClose(): void }) {
  const f = useForm({ brandId: '', discount: '', excluded: false as boolean, validFrom: '', validTo: '' });
  const { run, busy } = useAction();
  const submit = async () => {
    const r = await run(() => api.post(`/admin/channels/${channel!.id}/discounts`, {
      brandId: num(f.v.brandId), discountRate: f.v.excluded ? 0 : (num(f.v.discount) ?? 0) / 100, excluded: f.v.excluded,
      validFrom: str(f.v.validFrom), validTo: str(f.v.validTo),
    }), '折扣已保存');
    if (r) { f.reset(); onClose(); }
  };
  return (
    <Modal title={`品牌折扣 · ${channel?.name ?? ''}`} open={!!channel} onClose={onClose} footer={<><Btn onClick={onClose}>取消</Btn><Btn kind="primary" disabled={busy || !f.v.brandId || (!f.v.excluded && num(f.v.discount) === undefined)} onClick={submit}>保存</Btn></>}>
      <FormGrid>
        <BrandSelect value={f.v.brandId} onChange={(v) => f.setV((s) => ({ ...s, brandId: v }))} />
        <Field label="折扣（%）" hint="含税价折扣，如 5 表示 5% off"><Input type="number" step="0.5" min={0} max={99} disabled={f.v.excluded as boolean} {...f.bind('discount')} /></Field>
        <Field label="不参加折扣"><label className="check"><input type="checkbox" {...f.check('excluded')} />该品牌在此渠道没有折扣</label></Field>
        <Field label="生效日"><Input type="date" {...f.bind('validFrom')} /></Field>
        <Field label="失效日"><Input type="date" {...f.bind('validTo')} /></Field>
      </FormGrid>
    </Modal>
  );
}
