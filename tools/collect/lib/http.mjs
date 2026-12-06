/**
 * 礼貌抓取：遵守 robots.txt、同一站点请求间隔、失败重试、本地缓存。
 * 遇到 401 / 403 视为对方不允许程序访问，抛出 BlockedError，由调用方停止该品牌。
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

export const USER_AGENT = 'Mozilla/5.0 (compatible; GlobalBuyCatalog/0.1; product-data-collection)';

export class BlockedError extends Error {
  constructor(url, status) { super(`${status} ${url}`); this.status = status; this.url = url; }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** robots.txt 规则（只看 User-agent: * 组和本工具的组），支持 * 和 $，最长匹配优先，Allow 胜平局 */
export function parseRobots(text, agentToken = 'globalbuycatalog') {
  const groups = [];
  let cur = null;
  let lastWasAgent = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    const m = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const val = m[2].trim();
    if (key === 'user-agent') {
      if (!lastWasAgent) { cur = { agents: [], rules: [] }; groups.push(cur); }
      cur.agents.push(val.toLowerCase());
      lastWasAgent = true;
    } else {
      lastWasAgent = false;
      if (!cur) continue;
      if ((key === 'allow' || key === 'disallow') && val) cur.rules.push({ allow: key === 'allow', path: val });
    }
  }
  const mine = groups.filter((g) => g.agents.some((a) => a !== '*' && agentToken.includes(a)));
  const chosen = mine.length ? mine : groups.filter((g) => g.agents.includes('*'));
  const rules = chosen.flatMap((g) => g.rules).map((r) => {
    // 有些站把完整网址写进规则，只取路径部分
    const path = r.path.replace(/^https?:\/\/[^/]+/, '') || '/';
    const re = new RegExp('^' + path.replace(/[.+?^{}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$|\$$/, '$'));
    return { ...r, path, re };
  });
  return (pathAndQuery) => {
    let best = null;
    for (const r of rules) {
      if (!r.re.test(pathAndQuery)) continue;
      if (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow)) best = r;
    }
    return !best || best.allow;
  };
}

export class Fetcher {
  /**
   * @param {object} o
   * @param {string} o.cacheDir   缓存目录
   * @param {number} [o.delayMs]  同一站点两次请求的最短间隔
   * @param {number} [o.maxAgeH]  缓存有效小时数（0 = 不用缓存）
   * @param {(msg: string) => void} [o.log]
   */
  constructor({ cacheDir, delayMs = 1500, maxAgeH = 72, log = () => {} }) {
    Object.assign(this, { cacheDir, delayMs, maxAgeH, log });
    this.robots = new Map();
    this.nextAt = new Map();
    this.stats = { requests: 0, cached: 0, skippedByRobots: 0 };
  }

  async allowed(url) {
    const u = new URL(url);
    if (u.pathname === '/robots.txt') return true;
    if (!this.robots.has(u.host)) {
      let rule = () => true;
      try {
        const res = await this.#request(`${u.protocol}//${u.host}/robots.txt`);
        if (res.status === 200) rule = parseRobots(res.body);
        else if (res.status === 401 || res.status === 403) rule = () => false;
      } catch { /* 取不到 robots.txt 时按允许处理 */ }
      this.robots.set(u.host, rule);
    }
    return this.robots.get(u.host)(u.pathname + u.search);
  }

  /** 取文本；robots 不允许时返回 null */
  async text(url, { cache = true } = {}) {
    if (!(await this.allowed(url))) { this.stats.skippedByRobots++; return null; }
    const file = join(this.cacheDir, new URL(url).host, createHash('sha1').update(url).digest('hex') + '.txt');
    if (cache && this.maxAgeH > 0) {
      try {
        const hit = JSON.parse(await readFile(file, 'utf8'));
        if (Date.now() - hit.at < this.maxAgeH * 3600e3) { this.stats.cached++; return hit.body; }
      } catch { /* 没有缓存 */ }
    }
    for (let attempt = 0; ; attempt++) {
      const res = await this.#request(url);
      if (res.status === 200) {
        if (cache) { await mkdir(dirname(file), { recursive: true }); await writeFile(file, JSON.stringify({ at: Date.now(), url, body: res.body })); }
        return res.body;
      }
      if (res.status === 401 || res.status === 403) throw new BlockedError(url, res.status);
      // 429 / 406（部分站点限流时返回 406）稍后重试；其他 4xx 只是这一页有问题，跳过这一页
      const throttled = res.status === 429 || res.status === 406;
      if (res.status >= 400 && res.status < 500 && (!throttled || attempt >= 3)) {
        this.log(`  跳过 ${res.status} ${url}`);
        this.stats.skippedErrors = (this.stats.skippedErrors ?? 0) + 1;
        return null;
      }
      if (attempt >= 3) throw new Error(`HTTP ${res.status} ${url}`);
      const wait = Number(res.headers.get('retry-after')) * 1000 || (throttled ? 20000 : 5000) * 2 ** attempt;
      this.log(`  ${res.status}，${Math.round(wait / 1000)} 秒后重试 ${url}`);
      await sleep(wait);
    }
  }

  async json(url, opts) {
    const t = await this.text(url, opts);
    return t == null ? null : JSON.parse(t);
  }

  async #request(url) {
    const host = new URL(url).host;
    const wait = (this.nextAt.get(host) ?? 0) - Date.now();
    this.nextAt.set(host, Math.max(Date.now(), this.nextAt.get(host) ?? 0) + this.delayMs);
    if (wait > 0) await sleep(wait);
    this.stats.requests++;
    for (let attempt = 0; ; attempt++) {
      try {
        const res = await fetch(url, {
          headers: { 'user-agent': USER_AGENT, 'accept-language': 'ja-JP,ja;q=0.9', accept: '*/*' },
          redirect: 'follow',
          signal: AbortSignal.timeout(45000),
        });
        // 被跳转到别的国家站点（如按 IP 跳到美国站）时不能用
        const finalHost = new URL(res.url).host;
        if (finalHost !== host) this.log(`  注意：${url} 跳转到了 ${res.url}`);
        return { status: res.status, headers: res.headers, body: await res.text(), finalUrl: res.url };
      } catch (e) {
        if (attempt >= 2) throw e;
        await sleep(3000 * (attempt + 1));
      }
    }
  }
}
