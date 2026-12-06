/** TASAKI：站点地图 → 商品页（og:title 含名称 / 型号 / 分类，价格取主商品的 priceBox，含税） */
import { meta, sitemapLocs, plain } from '../lib/html.mjs';
import { categorize } from '../lib/category.mjs';

const NOT_PRODUCT = /^(news|corporate|faq|policy|jewellery|bridal|stores?|about|contact|sitemap|special|feature|collections?)$/i;

export default {
  key: 'tasaki',
  brand: 'TASAKI',
  async collect({ f, log, limit }) {
    const locs = sitemapLocs(await f.text('https://www.tasaki.co.jp/pub/media/sitemap/jp/sitemap.xml'));
    const urls = locs.filter((u) => {
      const path = new URL(u).pathname.slice(1);
      return /^[a-z0-9-]+\.html$/i.test(path) && /\d/.test(path) && !NOT_PRODUCT.test(path.split('-')[0]);
    });
    log(`商品页 ${urls.length} 个`);
    const rows = [];
    for (const url of urls.slice(0, limit)) {
      const html = await f.text(url);
      if (!html) continue;
      const title = meta(html, 'og:title') ?? '';
      const [head, catPath = ''] = title.split('|');
      const m = head.trim().match(/^(.*?)\s+([A-Z0-9][A-Z0-9-]*\d[A-Z0-9-]*)$/);
      if (!m) continue;
      const [, name, code] = m;
      // 同一设计的不同金属色是不同型号（R-4398-18KYG / -18KWG），合并成一款，金属色作为规格
      const metal = code.match(/-(PT\d{3}|18K[A-Z]{1,3}|K18[A-Z]{0,3}|SV\d{3}|SILVER|TI)$/i)?.[1]?.toUpperCase() ?? null;
      const model = metal ? code.slice(0, -metal.length - 1) : code;
      const path = catPath.split('/').map((s) => s.trim()).filter(Boolean);
      const pid = html.match(/name="product" value="(\d+)"/)?.[1];
      let price = null;
      if (pid) {
        const i = html.indexOf(`data-price-box="product-id-${pid}"`);
        const amt = i >= 0 ? html.slice(i, i + 1500).match(/data-price-amount="([\d.]+)"/)?.[1] : null;
        if (amt) price = Math.round(Number(amt));
      }
      const img = meta(html, 'og:image');
      rows.push({
        brand: this.brand,
        name,
        modelNo: model,
        series: path[1] && !/gift|ギフト|おすすめ/i.test(path[1]) ? path[1] : null,
        category: categorize(name, path.slice(0, 1)),
        material: metal,
        color: metal,
        skuCode: code,
        listPrice: price,
        images: img ? [img] : [],
        sourceUrl: url,
        description: plain(meta(html, 'description') ?? '').replace(/^.*?の商品詳細ページです。/, '').slice(0, 500) || null,
      });
    }
    return rows;
  },
};
