/** MIKIMOTO：站点地图 → 商品页 JSON-LD（价格为含税价） */
import { jsonLd, ofType, breadcrumb, offerPrice, images, plain, sitemapLocs, meta } from '../lib/html.mjs';
import { categorize } from '../lib/category.mjs';

export default {
  key: 'mikimoto',
  brand: 'MIKIMOTO',
  async collect({ f, log, limit }) {
    const locs = sitemapLocs(await f.text('https://www.mikimoto.com/media/jp/sitemap.xml'));
    // 商品页形如 /jp_jp/pe-864mk（字母-数字型号）
    const urls = locs.filter((u) => /\/jp_jp\/[a-z]{1,4}-?\d{2,6}[a-z0-9-]*$/i.test(u));
    log(`商品页 ${urls.length} 个`);
    const rows = [];
    for (const url of urls.slice(0, limit)) {
      const html = await f.text(url);
      if (!html) continue;
      const ld = jsonLd(html);
      const p = ofType(ld, 'Product')[0];
      if (!p) continue;
      const parts = String(p.name ?? '').split('|').map((s) => s.trim()).filter((s) => s && !/^mikimoto$/i.test(s));
      const model = String(p.sku ?? parts[1] ?? '').trim().toUpperCase() || null;
      const type = parts[0] ?? '';
      const desc = plain(p.description ?? meta(html, 'og:description') ?? '');
      const firstLine = (desc.split('\n')[0] ?? '').replace(/(を)?あしらった.*$|の特徴や価格.*$/, '').replace(/[、。\s]+$/, '');
      const series = type.includes(' - ') ? type.split(' - ')[0].trim() : null;
      rows.push({
        brand: this.brand,
        name: [type, model].filter(Boolean).join(' '),
        modelNo: model,
        series,
        category: categorize(type, breadcrumb(ld)),
        material: firstLine && firstLine.length <= 60 ? firstLine : null,
        skuCode: model,
        listPrice: offerPrice(p),
        images: images(p).slice(0, 4),
        sourceUrl: url,
        description: desc.replace(/ピアスの特徴や価格をご紹介します。|の特徴や価格をご紹介します。/g, '').slice(0, 500),
      });
    }
    return rows;
  },
};
