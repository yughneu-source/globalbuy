/** AHKAH：按官网分类页翻页收集商品 → 商品页 JSON-LD */
import { jsonLd, ofType, offerPrice, images, meta, plain } from '../lib/html.mjs';
import { categorize } from '../lib/category.mjs';

const CATEGORIES = [['NECKLACE', '项链'], ['RING', '戒指'], ['EARRINGS', '耳饰'], ['PIERCING', '耳饰'], ['EAR_CUFF', '耳饰'], ['BRACELET', '手链 / 手镯']];
const BASE = 'https://www.ahkah.jp';

export default {
  key: 'ahkah',
  brand: 'AHKAH',
  async collect({ f, log, limit }) {
    const items = new Map(); // code → 分类
    for (const [cat, zh] of CATEGORIES) {
      for (let page = 1; page <= 30; page++) {
        const url = page === 1 ? `${BASE}/category/${cat}/`
          : `${BASE}/category/${cat}/?SEARCH_MAX_ROW_LIST=60&item_list_mode=2&sort_order=4&request=page&next_page=${page}`;
        const html = await f.text(url);
        if (!html) break;
        const codes = [...new Set([...html.matchAll(/\/category\/[A-Z_]+\/(AK\d{8,})\.html/g)].map((m) => m[1]))];
        const fresh = codes.filter((c) => !items.has(c));
        for (const c of fresh) items.set(c, zh);
        if (!fresh.length) break;
      }
    }
    log(`商品 ${items.size} 个`);
    const rows = [];
    for (const [code, zh] of [...items].slice(0, limit)) {
      const url = `${BASE}/item/${code}.html`;
      const html = await f.text(url);
      if (!html) continue;
      const p = ofType(jsonLd(html), 'Product')[0];
      if (!p) continue;
      const name = String(p.name ?? '').replace(/^【[^】]*】\s*/, '').trim();
      rows.push({
        brand: this.brand,
        name,
        modelNo: code,
        category: categorize(name) ?? zh,
        skuCode: code,
        listPrice: offerPrice(p),
        images: images(p).slice(0, 4),
        sourceUrl: url,
        description: plain(meta(html, 'description') ?? '').slice(0, 500) || null,
      });
    }
    return rows;
  },
};
