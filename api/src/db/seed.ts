/**
 * 初始数据：
 *  - data/brands.csv 中的 92 个品牌
 *  - 同行供货价 → 同行报价规则（原价 = 1.0，9 折 = 0.9 …）
 *  - 日本仓、香港仓
 * 可重复执行（已存在的品牌按编号更新）。
 */
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { parse } from 'csv-parse/sync';
import { and, eq, isNull } from 'drizzle-orm';
import { createDb, Db } from './client';
import { brands, priceRules, warehouses } from './schema';

type Row = Record<string, string>;

export function parseProcurement(v: string): 'A' | 'B' | 'C' {
  // "A/B" → 线上可买但常需门店，默认按 B（派买手）；含 C 的按 C
  if (v.includes('C')) return 'C';
  if (v.includes('B')) return 'B';
  return 'A';
}

export function parseSupplyFactor(v: string): number | null {
  const s = v.trim();
  if (!s) return null;
  if (s === '原价') return 1;
  const m = s.match(/^(\d+(?:\.\d+)?)折$/);
  if (!m) return null;
  return Number(m[1]) / 10;
}

export async function seed(db: Db, csvPath: string): Promise<{ brands: number; rules: number }> {
  const rows: Row[] = parse(fs.readFileSync(csvPath), { columns: true, bom: true, skip_empty_lines: true });
  let ruleCount = 0;
  for (const r of rows) {
    const values = {
      code: r['编号'],
      nameZh: r['品牌(中文)'],
      nameEn: r['品牌(英文)'],
      category: r['品类'],
      siteUrl: r['官网链接'] || null,
      siteType: r['站点类型'] || null,
      onlinePurchasable: r['日本线上可购(初判)'] || null,
      defaultProcurement: parseProcurement(r['采购类型建议'] ?? ''),
      limitNote: r['限购/稀缺'] || null,
      logisticsNote: r['物流注意'] || null,
      notes: r['待处理'] || null,
    };
    const [b] = await db.insert(brands).values(values)
      .onConflictDoUpdate({ target: brands.code, set: values }).returning();

    const factor = parseSupplyFactor(r['同行供货价(含税价折扣)'] ?? '');
    if (factor !== null) {
      const existing = await db.select().from(priceRules).where(and(
        eq(priceRules.brandId, b.id), eq(priceRules.customerType, 'wholesale'),
        isNull(priceRules.productId), isNull(priceRules.skuId), isNull(priceRules.customerLevel),
      ));
      if (existing.length === 0) {
        await db.insert(priceRules).values({ brandId: b.id, customerType: 'wholesale', priceFactor: factor });
      } else {
        await db.update(priceRules).set({ priceFactor: factor }).where(eq(priceRules.id, existing[0].id));
      }
      ruleCount++;
    }
  }
  await db.insert(warehouses).values([
    { code: 'JP-TYO', name: '东京仓', country: 'JP' },
    { code: 'HK-01', name: '香港仓', country: 'HK' },
  ]).onConflictDoNothing();
  return { brands: rows.length, rules: ruleCount };
}

if (require.main === module) {
  const { db, pool } = createDb(process.env.DATABASE_URL ?? '');
  seed(db, path.join(__dirname, '../../../data/brands.csv'))
    .then((r) => console.log(`seeded ${r.brands} brands, ${r.rules} wholesale price rules`))
    .catch((e) => { console.error(e); process.exitCode = 1; })
    .finally(() => pool.end());
}
