/** Longchamp：站点地图（多个商品文件）→ 商品页 JSON-LD；规格编码 = 型号 + 3 位颜色码 */
import { jsonLd, ofType, breadcrumb, offerPrice, images, plain, sitemapLocs } from '../lib/html.mjs';
import { categorize } from '../lib/category.mjs';

export default {
  key: 'longchamp',
  brand: 'Longchamp',
  async collect({ f, log, limit }) {
    const index = sitemapLocs(await f.text('https://www.longchamp.com/jp/ja/sitemap-stmp_ja_JP_index.xml'));
    const urls = [];
    for (const sm of index.filter((u) => /_product_\d+\.xml/.test(u))) urls.push(...sitemapLocs(await f.text(sm)));
    log(`商品页 ${urls.length} 个`);
    const rows = [];
    for (const url of urls.slice(0, limit)) {
      const html = await f.text(url);
      if (!html) continue;
      const ld = jsonLd(html);
      const p = ofType(ld, 'Product')[0];
      if (!p?.sku) continue;
      const sku = String(p.sku).trim();
      const model = sku.length > 6 ? sku.slice(0, -3) : sku;
      const name = String(p.name ?? '').trim();
      const series = [...html.matchAll(/"category"\s*:\s*"([^"]+)"/g)].map((m) => m[1]).find((c) => c !== 'product' && !/^\d+$/.test(c)) ?? null;
      const color = html.match(/"color"\s*:\s*"([^"]+)"/)?.[1] ?? sku.slice(-3);
      rows.push({
        brand: this.brand,
        name,
        modelNo: model,
        series,
        category: categorize(name, breadcrumb(ld)),
        color,
        size: name.match(/\s(XXS|XS|S|M|L|XL|XXL|\d{2,3}cm)\s/)?.[1] ?? null,
        skuCode: sku,
        listPrice: offerPrice(p),
        images: images(p).slice(0, 4),
        sourceUrl: url,
        description: plain(p.description ?? '').slice(0, 500) || null,
      });
    }
    return rows;
  },
};
