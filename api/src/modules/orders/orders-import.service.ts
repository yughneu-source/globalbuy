/**
 * 批量导入订单（客服 / 客户经理把客户发来的表格一次录入）：
 *  - 一行 = 一件商品；同一客户、同一"分组"的行合并成一张订单（分组留空 = 该客户的所有行一张单）
 *  - 商品按 品牌 + 型号 / 规格编码 / 款式名称 找到规格；找不到但填了官网含税价的，按品牌 + 价格建单（非标商品）
 *  - 先预览：逐行报价，列出全部问题；确认导入时重新校验，全部无误才在同一事务里建单
 */
import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { audit } from '../../common/audit';
import { assertCustomerVisible } from '../../common/auth/scope';
import { DB } from '../../common/db.module';
import { Db } from '../../db/client';
import { brands, customers, products, skus } from '../../db/schema';
import { DomainError } from '../../domain/errors';
import { looseKey } from '../../domain/import';
import { QuoteService } from '../catalog/quote.service';
import { CreateOrderInput, OrdersService } from './orders.service';

export const MAX_ORDER_IMPORT_ROWS = 300;

/** [字段, 中文表头, 说明] */
export const ORDER_IMPORT_COLUMNS: [string, string, string][] = [
  ['customer', '客户', '必填。客户名称、公司名或客户编号'],
  ['group', '分组', '同一客户同一分组的行合并成一张订单；留空 = 该客户的所有行一张单'],
  ['brand', '品牌', '必填。品牌编号、中文名或英文名'],
  ['product', '型号或款式', '型号 / 规格编码 / 款式名称（中文名也可）'],
  ['color', '颜色', '同款有多个规格时用来区分'],
  ['size', '尺寸', ''],
  ['qty', '数量', '默认 1'],
  ['listPrice', '官网含税价', '商品库里没有的款式必填（日元）'],
  ['payMode', '付款方式', '先付款 / 授信 / 定金，默认先付款；同一订单以第一行为准'],
  ['route', '线路', '日本直邮 / 跨境电商 / 香港中转'],
  ['remark', '备注', ''],
];
const ALIASES: Record<string, string> = Object.fromEntries([
  ...ORDER_IMPORT_COLUMNS.flatMap(([k, zh]) => [[k.toLowerCase(), k], [zh, k]]),
  ['客户名称', 'customer'], ['订单分组', 'group'], ['单号', 'group'], ['型号', 'product'], ['款式', 'product'], ['款式名称', 'product'],
  ['商品', 'product'], ['规格编码', 'product'], ['尺码', 'size'], ['件数', 'qty'], ['官网价', 'listPrice'], ['价格', 'listPrice'], ['付款', 'payMode'],
]);
const PAY: Record<string, 'full' | 'credit' | 'deposit'> = { 先付款: 'full', 全款: 'full', full: 'full', 授信: 'credit', 月结: 'credit', credit: 'credit', 定金: 'deposit', deposit: 'deposit' };
const ROUTE: Record<string, 'jp_direct' | 'cbec' | 'hk_transit'> = { 日本直邮: 'jp_direct', 直邮: 'jp_direct', jp_direct: 'jp_direct', 跨境电商: 'cbec', cbec: 'cbec', 香港中转: 'hk_transit', 香港: 'hk_transit', hk_transit: 'hk_transit' };

interface Line { row: number; customerId: number; customerName: string; group: string; brandId: number; skuId: number | null; listPrice?: number; qty: number; description: string; payMode?: 'full' | 'credit' | 'deposit'; route?: 'jp_direct' | 'cbec' | 'hk_transit'; remark?: string }
export interface OrderImportPreview {
  rows: number; errors: { row: number; message: string }[]; ignoredColumns: string[];
  orders: { key: string; customerId: number; customerName: string; group: string; payMode: string; route: string | null; rows: number[];
    items: { row: number; description: string; qty: number; listPrice: number; unitPrice: number; marginWarning: boolean }[]; total: number; needsReview: boolean }[];
}

@Injectable()
export class OrdersImportService {
  constructor(@Inject(DB) private readonly db: Db, private readonly quotes: QuoteService, private readonly orders: OrdersService) {}

  template() {
    return { columns: ORDER_IMPORT_COLUMNS.map(([field, header, hint]) => ({ field, header, hint })), maxRows: MAX_ORDER_IMPORT_ROWS,
      example: { 客户: '上海某买手店', 分组: 'A', 品牌: 'Dior', 型号或款式: 'Book Tote 中号', 颜色: '', 尺寸: '', 数量: '1', 官网含税价: '', 付款方式: '授信', 线路: '香港中转', 备注: '' } };
  }

  async preview(input: Record<string, unknown>[]): Promise<OrderImportPreview & { lines: Line[] }> {
    if (!input.length) throw new DomainError('empty_import', '表格里没有数据行');
    if (input.length > MAX_ORDER_IMPORT_ROWS) throw new DomainError('too_many_rows', `一次最多导入 ${MAX_ORDER_IMPORT_ROWS} 行`);
    const ignored = new Set<string>();
    const raw = input.map((r) => {
      const o: Record<string, string> = {};
      for (const [k, v] of Object.entries(r)) {
        const h = k.replace(/^﻿/, '').replace(/[（(].*$/, '').replace(/[\s*＊]/g, '');
        const f = ALIASES[h] ?? ALIASES[h.toLowerCase()];
        const val = v === null || v === undefined ? '' : String(v).trim();
        if (f) o[f] ||= val; else if (k.trim()) ignored.add(k.trim());
      }
      return o;
    });
    const errors: { row: number; message: string }[] = [];
    const fail = (row: number, message: string) => errors.push({ row, message });

    // 索引：客户（名称 / 公司名 / 编号）、品牌、款式与规格
    const cs = await this.db.select().from(customers);
    const custIdx = new Map<string, (typeof cs)[number][]>();
    for (const c of cs) for (const k of [String(c.id), c.name, c.companyName]) if (k) custIdx.set(looseKey(k), [...(custIdx.get(looseKey(k)) ?? []), c]);
    const bs = await this.db.select({ id: brands.id, code: brands.code, nameZh: brands.nameZh, nameEn: brands.nameEn }).from(brands);
    const brandIdx = new Map<string, number>();
    for (const b of bs) for (const k of [b.code, b.nameZh, b.nameEn]) if (k) brandIdx.set(looseKey(k), b.id);
    const catalog = await this.db.select({ p: products, s: skus }).from(skus).innerJoin(products, eq(products.id, skus.productId));

    const lines: Line[] = [];
    raw.forEach((r, i) => {
      const row = i + 2;
      if (Object.values(r).every((v) => !v)) return; // 空行
      const hits = r.customer ? custIdx.get(looseKey(r.customer)) ?? [] : [];
      const uniq = [...new Map(hits.map((c) => [c.id, c])).values()];
      if (!r.customer) return fail(row, '缺少客户');
      if (!uniq.length) return fail(row, `找不到客户"${r.customer}"`);
      if (uniq.length > 1) return fail(row, `客户"${r.customer}"有重名，请填客户编号`);
      const c = uniq[0];
      try { assertCustomerVisible(c); } catch { return fail(row, `客户"${r.customer}"由其他同事负责`); }
      if (!r.brand) return fail(row, '缺少品牌');
      const brandId = brandIdx.get(looseKey(r.brand));
      if (!brandId) return fail(row, `找不到品牌"${r.brand}"`);
      const qty = r.qty ? Number(r.qty) : 1;
      if (!Number.isInteger(qty) || qty <= 0 || qty > 99) return fail(row, `数量"${r.qty}"应为 1–99 的整数`);
      let listPrice: number | undefined;
      if (r.listPrice) {
        listPrice = Number(r.listPrice.replace(/[¥￥,，\s円日元]/g, ''));
        if (!Number.isInteger(listPrice) || listPrice <= 0) return fail(row, `官网含税价"${r.listPrice}"不是正整数（日元）`);
      }
      const payMode = r.payMode ? PAY[r.payMode] ?? PAY[r.payMode.toLowerCase()] : undefined;
      if (r.payMode && !payMode) return fail(row, `付款方式"${r.payMode}"应为 先付款 / 授信 / 定金`);
      if (payMode === 'credit' && c.type !== 'wholesale') return fail(row, '只有同行客户可以用授信');
      const route = r.route ? ROUTE[r.route] ?? ROUTE[r.route.toLowerCase()] : undefined;
      if (r.route && !route) return fail(row, `线路"${r.route}"应为 日本直邮 / 跨境电商 / 香港中转`);

      // 找规格：型号 / 规格编码 / 款式名称（含中文名），再用颜色尺寸区分
      let skuId: number | null = null;
      let description = r.product || '';
      if (r.product) {
        const key = looseKey(r.product);
        const cand = catalog.filter(({ p, s }) => p.brandId === brandId
          && [p.modelNo, s.skuCode, p.name, p.nameZh].some((x) => x && looseKey(x) === key));
        const narrowed = cand.filter(({ s }) => (!r.color || looseKey(s.color) === looseKey(r.color)) && (!r.size || looseKey(s.size) === looseKey(r.size)));
        if (narrowed.length === 1) skuId = narrowed[0].s.id;
        else if (narrowed.length > 1) return fail(row, `"${r.product}"有 ${narrowed.length} 个规格，请填颜色或尺寸区分`);
        else if (cand.length) return fail(row, `"${r.product}"没有颜色"${r.color}"尺寸"${r.size}"的规格`);
      }
      if (!skuId && !listPrice) return fail(row, r.product ? `商品库里没有"${r.product}"，请填官网含税价按非标商品下单` : '缺少型号或款式');
      if (!skuId) description = [r.product, r.color, r.size].filter(Boolean).join(' · ');
      lines.push({ row, customerId: c.id, customerName: c.companyName ?? c.name, group: r.group ?? '', brandId, skuId, listPrice, qty, description, payMode, route, remark: r.remark || undefined });
    });

    // 合并成订单并逐件报价
    const groups = new Map<string, Line[]>();
    for (const l of lines) { const k = `${l.customerId}|${l.group}`; groups.set(k, [...(groups.get(k) ?? []), l]); }
    const out: OrderImportPreview['orders'] = [];
    for (const [key, ls] of groups) {
      const items: OrderImportPreview['orders'][number]['items'] = [];
      for (const l of ls) {
        try {
          const q = await this.quotes.quote({ customerId: l.customerId, ...(l.skuId ? { skuId: l.skuId } : { brandId: l.brandId }), ...(l.listPrice && { listPrice: l.listPrice }) });
          items.push({ row: l.row, description: l.skuId ? q.description : l.description || q.description, qty: l.qty, listPrice: q.listPrice, unitPrice: q.unitPrice, marginWarning: q.marginWarning });
        } catch (e) {
          if (e instanceof DomainError) fail(l.row, e.message); else throw e;
        }
      }
      out.push({
        key, customerId: ls[0].customerId, customerName: ls[0].customerName, group: ls[0].group, payMode: ls[0].payMode ?? 'full', route: ls[0].route ?? null,
        rows: ls.map((l) => l.row), items, total: items.reduce((s, i) => s + i.unitPrice * i.qty, 0), needsReview: items.some((i) => i.marginWarning),
      });
    }
    errors.sort((a, b) => a.row - b.row);
    return { rows: input.length, errors, ignoredColumns: [...ignored], orders: out, lines };
  }

  /** 确认导入：重新校验，全部无误才建单（同一事务，任何一张失败全部不建） */
  async commit(input: Record<string, unknown>[]) {
    const p = await this.preview(input);
    if (p.errors.length) throw new DomainError('import_invalid', `有 ${p.errors.length} 处问题，请先修正：第 ${p.errors[0].row} 行 ${p.errors[0].message}`);
    const created = await this.db.transaction(async (tx) => {
      const list = [];
      for (const o of p.orders) {
        const ls = p.lines.filter((l) => `${l.customerId}|${l.group}` === o.key);
        const order: CreateOrderInput = {
          customerId: o.customerId, channel: 'admin', payMode: ls[0].payMode, route: ls[0].route,
          remark: [...new Set(ls.map((l) => l.remark).filter(Boolean))].join('；') || undefined,
          items: ls.map((l) => (l.skuId ? { skuId: l.skuId, qty: l.qty, ...(l.listPrice && { listPrice: l.listPrice }) }
            : { brandId: l.brandId, listPrice: l.listPrice!, qty: l.qty, description: l.description || undefined })),
        };
        const r = await this.orders.create(order, tx);
        list.push({ id: r.id, orderNo: r.orderNo, customerName: o.customerName, status: r.status, goodsAmount: r.goodsAmount });
      }
      await audit(tx, 'import', 0, 'orders_imported', { rows: p.rows, orders: list.map((o) => o.orderNo) });
      return list;
    });
    return { created };
  }
}
