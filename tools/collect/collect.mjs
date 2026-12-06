#!/usr/bin/env node
/**
 * 从品牌日本官网采集商品数据，输出可直接在后台"商品库 → 批量导入"使用的 CSV。
 *
 *   node tools/collect/collect.mjs                 # 全部已支持的品牌
 *   node tools/collect/collect.mjs tasaki ahkah    # 指定品牌
 *   node tools/collect/collect.mjs tasaki --limit 20 --out /tmp/x   # 试跑
 *
 * 选项：--limit N 每个品牌最多 N 个商品；--out 目录（默认 data/catalog）；--fresh 不用缓存；--delay 毫秒（默认 1500）
 * 说明见 tools/collect/README.md。
 */
import { spawnSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BlockedError, Fetcher } from './lib/http.mjs';
import { isNonProduct } from './lib/category.mjs';
import { toCsv } from './lib/csv.mjs';

// 有代理的环境下，Node 内置 fetch 需要 NODE_USE_ENV_PROXY=1 才会走代理
if ((process.env.HTTPS_PROXY || process.env.https_proxy) && !process.env.NODE_USE_ENV_PROXY) {
  const r = spawnSync(process.execPath, ['--no-warnings', ...process.argv.slice(1)], { stdio: 'inherit', env: { ...process.env, NODE_USE_ENV_PROXY: '1' } });
  process.exit(r.status ?? 1);
}

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');

const ADAPTERS = {
  mikimoto: () => import('./brands/mikimoto.mjs'),
  tasaki: () => import('./brands/tasaki.mjs'),
  ahkah: () => import('./brands/ahkah.mjs'),
  longchamp: () => import('./brands/longchamp.mjs'),
  burberry: () => import('./brands/burberry.mjs'),
  isseymiyake: () => import('./brands/isseymiyake.mjs'),
};

const MAX_ROWS_PER_FILE = 2000; // 后台单次导入上限

function parseArgs(argv) {
  const o = { brands: [], limit: undefined, out: join(root, 'data/catalog'), fresh: false, delay: 1500 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--limit') o.limit = Number(argv[++i]);
    else if (a === '--out') o.out = resolve(argv[++i]);
    else if (a === '--delay') o.delay = Number(argv[++i]);
    else if (a === '--fresh') o.fresh = true;
    else if (a.startsWith('--')) throw new Error(`未知选项 ${a}`);
    else o.brands.push(a.toLowerCase());
  }
  if (!o.brands.length) o.brands = Object.keys(ADAPTERS);
  for (const b of o.brands) if (!ADAPTERS[b]) throw new Error(`不支持的品牌 ${b}（可用：${Object.keys(ADAPTERS).join(', ')}）`);
  return o;
}

/** 同一规格只保留一行；去掉礼品卡等非商品 */
function clean(rows) {
  const seen = new Set();
  return rows.filter((r) => {
    if (!r.name || isNonProduct(r.name)) return false;
    const key = `${r.brand}|${r.skuCode ?? `${r.modelNo ?? r.name}|${r.color ?? ''}|${r.size ?? ''}`}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** 按款式分组切成多个文件，同一款式不拆开 */
function split(rows) {
  const groups = new Map();
  for (const r of rows) {
    const k = `${r.brand}|${r.modelNo ?? r.name}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  }
  const files = [[]];
  for (const g of groups.values()) {
    if (files.at(-1).length + g.length > MAX_ROWS_PER_FILE && files.at(-1).length) files.push([]);
    files.at(-1).push(...g);
  }
  return files;
}

function summarize(rows) {
  const products = new Set(rows.map((r) => `${r.brand}|${r.modelNo ?? r.name}`));
  const byCat = {};
  for (const r of rows) byCat[r.category ?? '（未分类）'] = (byCat[r.category ?? '（未分类）'] ?? 0) + 1;
  return {
    products: products.size,
    skus: rows.length,
    noPrice: rows.filter((r) => !r.listPrice).length,
    noCategory: rows.filter((r) => !r.category).length,
    byCategory: Object.fromEntries(Object.entries(byCat).sort((a, b) => b[1] - a[1])),
  };
}

const opts = parseArgs(process.argv.slice(2));
await mkdir(opts.out, { recursive: true });
const f = new Fetcher({ cacheDir: join(root, '.cache/collect'), delayMs: opts.delay, maxAgeH: opts.fresh ? 0 : 72, log: (m) => console.log(m) });
const startedAt = new Date().toISOString();

const results = await Promise.all(opts.brands.map(async (key) => {
  const { default: adapter } = await ADAPTERS[key]();
  const log = (m) => console.log(`[${key}] ${m}`);
  const t0 = Date.now();
  try {
    const rows = clean(await adapter.collect({ f, log, limit: opts.limit }));
    const files = split(rows);
    const names = [];
    for (const [i, part] of files.entries()) {
      const name = files.length > 1 ? `${key}-${i + 1}.csv` : `${key}.csv`;
      await writeFile(join(opts.out, name), toCsv(part));
      names.push(name);
    }
    const s = summarize(rows);
    log(`完成：${s.products} 款 / ${s.skus} 个规格，缺价格 ${s.noPrice}，未分类 ${s.noCategory}，用时 ${Math.round((Date.now() - t0) / 60000)} 分钟 → ${names.join(', ')}`);
    return { key, ok: true, files: names, ...s };
  } catch (e) {
    const blocked = e instanceof BlockedError;
    log(blocked ? `官网拒绝程序访问（${e.status}），已停止：${e.url}` : `失败：${e.stack ?? e}`);
    return { key, ok: false, error: blocked ? `blocked ${e.status}` : String(e.message ?? e) };
  }
}));

const summaryFile = join(opts.out, 'summary.json');
await writeFile(summaryFile, JSON.stringify({ collectedAt: startedAt, brands: results }, null, 2) + '\n');
console.log(`\n请求 ${f.stats.requests} 次（缓存命中 ${f.stats.cached}，robots.txt 不允许跳过 ${f.stats.skippedByRobots}，出错跳过 ${f.stats.skippedErrors ?? 0}）；汇总：${summaryFile}`);
