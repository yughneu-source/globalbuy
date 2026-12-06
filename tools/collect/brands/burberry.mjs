/** Burberry：站点地图 → 商品页 JSON-LD；官网每个颜色是独立商品，按"款式名称"合并为一款多规格 */
import { jsonLd, ofType, breadcrumb, offerPrice, images, plain, sitemapLocs } from '../lib/html.mjs';
import { categorize } from '../lib/category.mjs';

const SKIP = /eau-de|parfum|toilette|cologne|fragrance|perfume|lipstick|beauty|candle|gift-card/i;

export default {
  key: 'burberry',
  brand: 'Burberry',
  async collect({ f, log, limit }) {
    const index = sitemapLocs(await f.text('https://jp.burberry.com/sitemap-jp.xml'));
    const urls = [];
    for (const sm of index.filter((u) => /product-detail-pages/.test(u))) urls.push(...sitemapLocs(await f.text(sm)));
    const wanted = [...new Set(urls)].filter((u) => !SKIP.test(u));
    log(`商品页 ${wanted.length} 个（已排除香水美妆 ${urls.length - wanted.length} 个）`);
    const rows = [];
    for (const url of wanted.slice(0, limit)) {
      const html = await f.text(url);
      if (!html) continue;
      const ld = jsonLd(html);
      const p = ofType(ld, 'Product')[0];
      if (!p) continue;
      const crumbs = breadcrumb(ld);
      // "ノートバッグ (チョコレートブラウン) - ウィメンズ | Burberry®公式サイト" → "ノートバッグ"
      // 名称在第一个"(颜色)"或" - 性别"之前
      const name = String(p.name ?? '').replace(/\s*\|.*$/, '').replace(/\s*(\([^)]*\)|-\s*(ウィメンズ|メンズ|キッズ|ベビー|ユニセックス)).*$/, '').trim();
      const gender = String(p.name ?? '').match(/-\s*(ウィメンズ|メンズ|キッズ|ベビー)/)?.[1];
      if (gender === 'キッズ' || gender === 'ベビー' || /ベビー|ベイビー|ボディオール|ロンパース|ビブ|デイウェア/.test(name)) continue;
      rows.push({
        brand: this.brand,
        name,
        modelNo: null,
        series: gender ?? null,
        category: categorize(name, crumbs),
        color: p.color ?? null,
        skuCode: p.sku ? String(p.sku) : null,
        listPrice: offerPrice(p),
        images: images(p).slice(0, 4),
        sourceUrl: url,
        description: plain(p.description ?? '').slice(0, 500) || null,
      });
    }
    return rows;
  },
};
