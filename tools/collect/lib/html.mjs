/** 从网页里取结构化数据的小工具（不依赖第三方库） */

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', yen: '¥', trade: '™', reg: '®', copy: '©', times: '×' };

export function decode(s) {
  return String(s ?? '')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m);
}

/** 去掉标签、合并空白 */
export function plain(s) {
  return decode(String(s ?? '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' '))
    .split('\n').map((l) => l.replace(/[ \t　]+/g, ' ').trim()).filter(Boolean).join('\n');
}

/** 页面里所有 JSON-LD 对象（展开 @graph 和数组） */
export function jsonLd(html) {
  const out = [];
  for (const m of html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    let d;
    try { d = JSON.parse(m[1].trim()); } catch {
      try { d = JSON.parse(m[1].replace(/[\u0000-\u001f]+/g, ' ')); } catch { continue; }
    }
    const stack = [d];
    while (stack.length) {
      const x = stack.pop();
      if (Array.isArray(x)) { stack.push(...x); continue; }
      if (!x || typeof x !== 'object') continue;
      if (x['@graph']) stack.push(x['@graph']);
      out.push(x);
    }
  }
  return out;
}

export function ofType(objs, type) {
  return objs.filter((o) => [].concat(o['@type'] ?? []).includes(type));
}

/** BreadcrumbList 的名称（去掉首页） */
export function breadcrumb(objs) {
  const list = ofType(objs, 'BreadcrumbList')[0];
  if (!list) return [];
  return [].concat(list.itemListElement ?? [])
    .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
    .map((e) => decode(e.name ?? e.item?.name ?? '').trim())
    .filter((n) => n && !/^(ホーム|home|top|トップ)$/i.test(n));
}

export function meta(html, prop) {
  const re = new RegExp(`<meta[^>]+(?:property|name)=["']${prop.replace(/[:.]/g, '\\$&')}["'][^>]*>`, 'i');
  const tag = html.match(re)?.[0];
  const c = tag?.match(/content=["']([^"']*)["']/i)?.[1];
  return c == null ? null : decode(c).trim();
}

export function sitemapLocs(xml) {
  return [...String(xml ?? '').matchAll(/<loc>\s*(?:<!\[CDATA\[)?\s*([^<\s\]]+)/g)].map((m) => decode(m[1]));
}

/** offers 里的价格（取第一个），返回整数日元或 null */
export function offerPrice(product) {
  const offers = [].concat(product?.offers ?? []);
  for (const o of offers) {
    const cur = o.priceCurrency ?? o.priceSpecification?.priceCurrency;
    const p = o.price ?? o.lowPrice ?? o.priceSpecification?.price;
    if (p == null || (cur && cur !== 'JPY')) continue;
    const n = Math.round(Number(String(p).replace(/[,¥\s]/g, '')));
    if (Number.isFinite(n) && n > 0) return n;
  }
  return null;
}

export function images(product) {
  return [].concat(product?.image ?? []).map((i) => (typeof i === 'string' ? i : i?.url ?? i?.contentUrl)).filter(Boolean);
}
