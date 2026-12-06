/**
 * 演示用商品示意图：本地小服务，按"品类 / 色相"现画一张 SVG。
 * 只给冒烟测试和本地演示用 —— 正式数据填品牌官网图片链接（或自拍图）。
 *   http://localhost:4199/bag/30.svg
 */
import { createServer } from 'node:http';

const SHAPES = {
  bag: '<path d="M150 190 q0 -80 50 -80 q50 0 50 80" fill="none" stroke="FG" stroke-width="10" stroke-linecap="round"/><path d="M110 180 h180 l18 130 q2 18 -16 18 h-184 q-18 0 -16 -18 z" fill="FG"/><rect x="186" y="214" width="28" height="20" rx="4" fill="HI"/>',
  tote: '<path d="M140 170 v-40 q0 -30 30 -30 M260 170 v-40 q0 -30 -30 -30" fill="none" stroke="FG" stroke-width="9" stroke-linecap="round"/><path d="M100 170 h200 l-14 160 h-172 z" fill="FG"/><path d="M124 210 h152" stroke="HI" stroke-width="6"/>',
  wallet: '<rect x="96" y="150" width="208" height="124" rx="14" fill="FG"/><path d="M96 190 h208" stroke="HI" stroke-width="5"/><circle cx="270" cy="222" r="10" fill="HI"/>',
  ring: '<circle cx="200" cy="230" r="70" fill="none" stroke="FG" stroke-width="20"/><path d="M200 120 l26 30 l-26 30 l-26 -30 z" fill="HI" stroke="FG" stroke-width="5"/>',
  bracelet: '<ellipse cx="200" cy="215" rx="104" ry="72" fill="none" stroke="FG" stroke-width="26"/><ellipse cx="200" cy="215" rx="104" ry="72" fill="none" stroke="HI" stroke-width="4" stroke-dasharray="6 26"/>',
  necklace: '<path d="M110 110 q90 190 180 0" fill="none" stroke="FG" stroke-width="7" stroke-linecap="round"/><circle cx="200" cy="262" r="24" fill="FG"/><circle cx="200" cy="262" r="10" fill="HI"/>',
  pearl: '<path d="M96 120 q104 200 208 0" fill="none" stroke="FG" stroke-width="3"/>PEARLS',
  earring: '<path d="M150 120 v50 M250 120 v50" stroke="FG" stroke-width="6" stroke-linecap="round"/><circle cx="150" cy="210" r="34" fill="FG"/><circle cx="250" cy="210" r="34" fill="FG"/><circle cx="140" cy="200" r="9" fill="HI"/><circle cx="240" cy="200" r="9" fill="HI"/>',
  watch: '<rect x="170" y="70" width="60" height="260" rx="14" fill="FG" opacity=".55"/><circle cx="200" cy="200" r="74" fill="FG"/><circle cx="200" cy="200" r="58" fill="HI"/><path d="M200 200 v-38 M200 200 l28 16" stroke="FG" stroke-width="7" stroke-linecap="round"/>',
  coat: '<path d="M150 100 l50 26 l50 -26 l64 44 l-30 46 l-18 -12 v152 h-132 v-152 l-18 12 l-30 -46 z" fill="FG"/><path d="M200 126 v204" stroke="HI" stroke-width="5"/>',
  scarf: '<path d="M120 120 q80 40 160 0 l-10 60 q-70 30 -140 0 z" fill="FG"/><path d="M150 180 l-16 150 h46 l6 -140 z M250 180 l10 120 h-44 l-2 -112 z" fill="FG" opacity=".8"/><path d="M134 300 h46 M216 276 h44" stroke="HI" stroke-width="5"/>',
  shoe: '<path d="M90 250 q10 -70 70 -70 q20 0 40 30 q40 40 100 40 q20 0 20 30 v10 h-230 z" fill="FG"/><path d="M90 290 h230" stroke="HI" stroke-width="8"/>',
};
const pearls = (fg) => Array.from({ length: 13 }, (_, i) => {
  const t = i / 12, x = 96 + 208 * t, y = 120 + 400 * t * (1 - t);
  return `<circle cx="${x.toFixed(0)}" cy="${y.toFixed(0)}" r="11" fill="${fg}"/>`;
}).join('');

export function svg(kind, hue) {
  const h = Number(hue) || 30;
  const fg = `hsl(${h} 32% 30%)`, hi = `hsl(${h} 45% 82%)`;
  const shape = (SHAPES[kind] ?? SHAPES.bag).replaceAll('FG', fg).replaceAll('HI', hi).replace('PEARLS', pearls(hi));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${h} 30% 95%)"/><stop offset="1" stop-color="hsl(${h} 28% 86%)"/></linearGradient></defs><rect width="400" height="400" fill="url(#g)"/><ellipse cx="200" cy="344" rx="120" ry="12" fill="hsl(${h} 20% 74%)" opacity=".55"/>${shape}<text x="386" y="390" text-anchor="end" font-family="Arial" font-size="12" fill="hsl(${h} 15% 55%)">示意图</text></svg>`;
}

export function startDemoImages(port = 4199) {
  const server = createServer((req, res) => {
    const m = /^\/([a-z]+)\/(\d+)\.svg/.exec(req.url ?? '');
    if (!m) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'max-age=3600', 'Access-Control-Allow-Origin': '*' }).end(svg(m[1], m[2]));
  });
  return new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, () => resolve(server)); });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.env.PORT) || 4199;
  await startDemoImages(port);
  console.log(`演示图片服务：http://localhost:${port}/bag/30.svg`);
}
