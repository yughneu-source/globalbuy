#!/usr/bin/env node
/**
 * 把采集好的 CSV 通过后台导入接口导入（与后台"批量导入"页相同的规则）。默认只校验不写入。
 *
 *   ADMIN_PASSWORD=... node tools/collect/import.mjs data/catalog/*.csv                # 只校验
 *   ADMIN_PASSWORD=... node tools/collect/import.mjs --commit data/catalog/tasaki.csv  # 正式导入
 *
 * 环境变量：API_URL（默认 http://localhost:3000/api）、ADMIN_EMAIL、ADMIN_PASSWORD（需商品专员或超级管理员）
 */
import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';

const args = process.argv.slice(2);
const commit = args.includes('--commit');
const files = args.filter((a) => !a.startsWith('--'));
const API = (process.env.API_URL ?? 'http://localhost:3000/api').replace(/\/$/, '');
const { ADMIN_EMAIL, ADMIN_PASSWORD } = process.env;
if (!files.length || !ADMIN_EMAIL || !ADMIN_PASSWORD) {
  console.error('用法：ADMIN_EMAIL=... ADMIN_PASSWORD=... node tools/collect/import.mjs [--commit] 文件.csv ...');
  process.exit(1);
}

/** RFC 4180 CSV（支持引号、换行） */
export function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', q = false;
  const s = text.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const [head, ...body] = rows.filter((r) => r.some((x) => x !== ''));
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}

async function call(method, path, token, body) {
  const res = await fetch(API + path, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${res.status} ${data.message ?? JSON.stringify(data)}`);
  return data;
}

const { token } = await call('POST', '/auth/admin/login', null, { email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
let failed = 0;
for (const file of files) {
  const rows = parseCsv(await readFile(file, 'utf8'));
  const r = await call('POST', '/admin/catalog/import', token, { rows, dryRun: !commit });
  const head = `${basename(file)}：${rows.length} 行`;
  if (r.errors.length) {
    failed++;
    console.log(`✗ ${head}，${r.errors.length} 处错误（整批未写入）`);
    for (const e of r.errors.slice(0, 10)) console.log(`    第 ${e.row} 行：${e.message}`);
    continue;
  }
  console.log(`${commit ? '✓ 已导入' : '✓ 校验通过'} ${head} → 新建 ${r.productsCreated} 款 / 更新 ${r.productsUpdated} 款，新规格 ${r.skusCreated}，价格变化 ${r.priceChanged}${r.notListable?.length ? `，不能上架 ${r.notListable.length} 款（缺分类或价格）` : ''}`);
}
process.exit(failed ? 1 : 0);
