/**
 * 商品批量导入：把表格的一行（中文或英文表头）整理成规范字段（纯函数）。
 * 一行 = 一个规格；同一款式（品牌 + 型号，或品牌 + 名称）的多行合并成一个款式。
 */

export const PRODUCT_TAGS = ['hot', 'new', 'limited', 'allocation'] as const;
export type ProductTag = (typeof PRODUCT_TAGS)[number];
export const TAG_LABELS: Record<ProductTag, string> = { hot: '热门', new: '新品', limited: '限量', allocation: '配货' };

/** 导入模板的列：[规范字段, 中文表头, 说明] */
export const IMPORT_COLUMNS: [keyof RawImportRow, string, string][] = [
  ['brand', '品牌', '必填。品牌编号、中文名或英文名'],
  ['name', '款式名称', '必填。官网原名（日文 / 英文）'],
  ['nameZh', '中文名', '给国内客户看的名称，如 迪奥 Book Tote 托特包 中号；不填显示原名'],
  ['modelNo', '型号', '官网型号 / 货号；同品牌下唯一，有型号时按型号识别款式'],
  ['series', '系列', ''],
  ['category', '分类', '二级分类名，如 手提包；重名时写 包袋>手提包'],
  ['material', '材质', ''],
  ['color', '颜色', ''],
  ['size', '尺寸', ''],
  ['skuCode', '规格编码', '官网 SKU 编码；有编码时按编码识别规格'],
  ['listPrice', '官网含税价', '日元整数；不填则不能上架'],
  ['images', '图片链接', '多张用 | 或换行分隔，第一张为主图'],
  ['sourceUrl', '官网链接', ''],
  ['tags', '标签', '热门 / 新品 / 限量 / 配货，多个用 | 分隔'],
  ['procurement', '采购方式', 'A 官网下单 / B 门店买手 / C 配货定向；不填按品牌默认'],
  ['description', '商品说明', ''],
  ['listed', '上架', '是 / 否；不填则保持原状（新款式默认不上架）'],
];

export interface RawImportRow {
  brand?: unknown; name?: unknown; nameZh?: unknown; modelNo?: unknown; series?: unknown; category?: unknown; material?: unknown;
  color?: unknown; size?: unknown; skuCode?: unknown; listPrice?: unknown; images?: unknown; sourceUrl?: unknown;
  tags?: unknown; procurement?: unknown; description?: unknown; listed?: unknown;
}

export interface ImportRow {
  brand: string; name: string; nameZh: string | null; modelNo: string | null; series: string | null; category: string | null; material: string | null;
  color: string | null; size: string | null; skuCode: string | null; listPrice: number | null; images: string[];
  sourceUrl: string | null; tags: ProductTag[] | null; procurement: 'A' | 'B' | 'C' | null; description: string | null;
  listed: boolean | null;
}

const HEADER_ALIASES: Record<string, keyof RawImportRow> = Object.fromEntries([
  ...IMPORT_COLUMNS.flatMap(([key, zh]) => [[key.toLowerCase(), key], [zh, key]]),
  ['品牌名', 'brand'], ['名称', 'name'], ['商品名称', 'name'], ['中文名称', 'nameZh'], ['中文品名', 'nameZh'], ['name_zh', 'nameZh'], ['款式', 'name'], ['货号', 'modelNo'], ['款号', 'modelNo'],
  ['品类', 'category'], ['规格', 'size'], ['尺码', 'size'], ['sku', 'skuCode'], ['价格', 'listPrice'], ['官网价', 'listPrice'],
  ['含税价', 'listPrice'], ['图片', 'images'], ['链接', 'sourceUrl'], ['说明', 'description'], ['描述', 'description'],
]);

/** 表头 → 规范字段名；不认识的列返回 null（忽略） */
export function importField(header: string): keyof RawImportRow | null {
  const h = header.replace(/^﻿/, '').replace(/[（(].*$/, '').replace(/[\s*＊]/g, '');
  return HEADER_ALIASES[h] ?? HEADER_ALIASES[h.toLowerCase()] ?? null;
}

const text = (v: unknown): string | null => {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s === '' ? null : s;
};

const TAG_BY_LABEL: Record<string, ProductTag> = {
  热门: 'hot', 热卖: 'hot', 爆款: 'hot', 新品: 'new', 新款: 'new', 限量: 'limited', 限定: 'limited', 配货: 'allocation',
};

/** 整理一行；有问题时返回错误列表（不抛异常，方便一次性报告全部问题） */
export function normalizeImportRow(raw: RawImportRow): { row?: ImportRow; errors: string[] } {
  const errors: string[] = [];
  const brand = text(raw.brand);
  const name = text(raw.name);
  if (!brand) errors.push('缺少品牌');
  if (!name) errors.push('缺少款式名称');

  let listPrice: number | null = null;
  const priceText = text(raw.listPrice);
  if (priceText) {
    const n = Number(priceText.replace(/[¥￥,，\s円日元]/g, ''));
    if (!Number.isInteger(n) || n <= 0) errors.push(`官网含税价"${priceText}"不是正整数（日元）`);
    else listPrice = n;
  }

  const images = Array.isArray(raw.images) ? raw.images.map((i) => String(i).trim()).filter(Boolean)
    : (text(raw.images) ?? '').split(/[|\n\r\s,，;；]+/).filter(Boolean);
  for (const u of images) if (!/^https?:\/\/\S+$/i.test(u)) errors.push(`图片链接"${u.slice(0, 40)}"需以 http(s):// 开头`);
  const sourceUrl = text(raw.sourceUrl);
  if (sourceUrl && !/^https?:\/\//i.test(sourceUrl)) errors.push('官网链接需以 http(s):// 开头');

  let tags: ProductTag[] | null = null;
  const tagText = Array.isArray(raw.tags) ? raw.tags.join('|') : text(raw.tags);
  if (tagText) {
    tags = [];
    for (const t of tagText.split(/[|,，、;；\s/]+/).filter(Boolean)) {
      const tag = TAG_BY_LABEL[t] ?? (PRODUCT_TAGS.includes(t.toLowerCase() as ProductTag) ? (t.toLowerCase() as ProductTag) : null);
      if (!tag) errors.push(`不认识的标签"${t}"（可用：热门、新品、限量、配货）`);
      else if (!tags.includes(tag)) tags.push(tag);
    }
  }

  let procurement: ImportRow['procurement'] = null;
  const procText = text(raw.procurement);
  if (procText) {
    const p = procText.toUpperCase()[0];
    if (p === 'A' || p === 'B' || p === 'C') procurement = p;
    else errors.push(`采购方式"${procText}"应为 A / B / C`);
  }

  let listed: boolean | null = null;
  const listedText = typeof raw.listed === 'boolean' ? (raw.listed ? '是' : '否') : text(raw.listed);
  if (listedText) {
    if (/^(是|上架|y|yes|true|1)$/i.test(listedText)) listed = true;
    else if (/^(否|下架|不上架|n|no|false|0)$/i.test(listedText)) listed = false;
    else errors.push(`上架"${listedText}"应为 是 / 否`);
  }

  if (errors.length) return { errors };
  return {
    errors,
    row: {
      brand: brand!, name: name!, nameZh: text(raw.nameZh), modelNo: text(raw.modelNo), series: text(raw.series), category: text(raw.category),
      material: text(raw.material), color: text(raw.color), size: text(raw.size), skuCode: text(raw.skuCode), listPrice, images,
      sourceUrl, tags, procurement, description: text(raw.description), listed,
    },
  };
}

/** 比较用：去掉空白、统一大小写和全角斜杠 */
export const looseKey = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, '').replace(/／/g, '/').toLowerCase();
