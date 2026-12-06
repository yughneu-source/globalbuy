/**
 * ISSEY MIYAKE 官方商城（Shopify）：products.json 一次拿到款式、颜色尺码、规格编码和含税价。
 * 只收录商品库里有的品牌：BAO BAO ISSEY MIYAKE（全部）、ISSEY MIYAKE（包袋和配饰）。其他子品牌只统计数量。
 */
import { plain } from '../lib/html.mjs';
import { categorize } from '../lib/category.mjs';

const BRAND_OF_VENDOR = { 'BAO BAO ISSEY MIYAKE': 'BAO BAO ISSEY MIYAKE', 'ISSEY MIYAKE': 'ISSEY MIYAKE' };
const BAGS_AND_ACCESSORIES = new Set(['托特包', '手提包', '单肩 / 斜挎包', '双肩包', '旅行包', '钱包 / 卡包', '小皮具 / 挂饰', '围巾 / 丝巾', '帽子', '腰带']);

export default {
  key: 'isseymiyake',
  brand: 'ISSEY MIYAKE',
  async collect({ f, log, limit }) {
    const products = [];
    for (let page = 1; page <= 100; page++) {
      const d = await f.json(`https://www.isseymiyake.com/products.json?limit=250&page=${page}`);
      if (!d?.products?.length) break;
      products.push(...d.products);
    }
    const others = {};
    const rows = [];
    for (const p of products.slice(0, limit)) {
      const brand = BRAND_OF_VENDOR[p.vendor];
      const path = (p.tags ?? []).filter((t) => t.startsWith('category_')).sort((a, b) => b.length - a.length)[0]?.replace(/^category_/, '').split('_') ?? [];
      const category = categorize(p.title, path, { pathFirst: true }); // 款名多为造型名（如 WRING），以官网分类为准
      if (!brand || (brand === 'ISSEY MIYAKE' && !BAGS_AND_ACCESSORIES.has(category))) {
        others[p.vendor] = (others[p.vendor] ?? 0) + 1;
        continue;
      }
      const model = String(p.handle ?? '').toUpperCase();
      const opt = Object.fromEntries((p.options ?? []).map((o, i) => [o.name, `option${i + 1}`]));
      for (const v of p.variants ?? []) {
        const price = Math.round(Number(v.price));
        rows.push({
          brand,
          name: String(p.title ?? '').replace(/　/g, ' ').trim(),
          modelNo: model,
          series: path.slice(0, 2).join(' / ') || null,
          category,
          color: opt['カラー'] ? v[opt['カラー']]?.replace(/\s*（.*?）\s*/g, '').trim() || null : null,
          size: opt['サイズ'] && v[opt['サイズ']] !== '-' ? v[opt['サイズ']] : null,
          skuCode: v.sku || null,
          listPrice: price > 0 ? price : null,
          images: [v.featured_image?.src, ...(p.images ?? []).map((i) => i.src)].filter(Boolean).filter((x, i, a) => a.indexOf(x) === i).slice(0, 4),
          sourceUrl: `https://www.isseymiyake.com/products/${p.handle}`,
          description: plain(p.body_html ?? '').slice(0, 500) || null,
        });
      }
    }
    log(`官方商城共 ${products.length} 款；未收录的子品牌：${Object.entries(others).map(([k, n]) => `${k} ${n}`).join('、') || '无'}`);
    return rows;
  },
};
