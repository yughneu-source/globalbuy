import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, ilike, isNull, or, sql, SQL } from 'drizzle-orm';
import { audit } from '../../common/audit';
import { DB } from '../../common/db.module';
import { Db, DbOrTx } from '../../db/client';
import { brands, categories, products, skuPriceHistory, skus } from '../../db/schema';
import { conflict, DomainError, notFound } from '../../domain/errors';
import { IMPORT_COLUMNS, importField, ImportRow, looseKey, normalizeImportRow, RawImportRow } from '../../domain/import';

type Category = typeof categories.$inferSelect;
export interface CategoryNode extends Category { productCount: number; listedCount: number; children: CategoryNode[] }

export interface ProductFilter {
  brandId?: number; categoryId?: number; listed?: boolean; tag?: string; q?: string; uncategorized?: boolean;
  page?: number; pageSize?: number;
}

export type ProductPatch = Partial<Pick<typeof products.$inferInsert,
  'name' | 'nameZh' | 'series' | 'modelNo' | 'material' | 'images' | 'sourceUrl' | 'procurement' | 'scarcity' | 'categoryId' | 'tags' | 'description' | 'active'>>
  & { listed?: boolean };

export interface ImportResult {
  dryRun: boolean;
  rows: number;
  ignoredColumns: string[];
  productsCreated: number; productsUpdated: number; skusCreated: number; skusUpdated: number; priceChanged: number;
  listed: number; notListable: { row: number; name: string; reason: string }[];
  errors: { row: number; message: string }[];
}

const MAX_IMPORT_ROWS = 2000;
class DryRunRollback extends Error {}

@Injectable()
export class CatalogAdminService {
  constructor(@Inject(DB) private readonly db: Db) {}

  // ---------- 分类 ----------

  /** 分类树（含停用的），带款式数和已上架数 */
  async categoryTree(db: DbOrTx = this.db): Promise<CategoryNode[]> {
    const rows = await db.select().from(categories).orderBy(asc(categories.sort), asc(categories.id));
    const counts = await db.select({
      categoryId: products.categoryId, n: sql<number>`count(*)::int`,
      listed: sql<number>`count(*) filter (where ${products.listed} and ${products.active})::int`,
    }).from(products).where(sql`${products.categoryId} is not null`).groupBy(products.categoryId);
    const byId = new Map(counts.map((c) => [c.categoryId, c]));
    const nodes = rows.map((c) => ({ ...c, productCount: byId.get(c.id)?.n ?? 0, listedCount: byId.get(c.id)?.listed ?? 0, children: [] as CategoryNode[] }));
    const top = nodes.filter((n) => n.parentId === null);
    for (const t of top) {
      t.children = nodes.filter((n) => n.parentId === t.id);
      t.productCount += t.children.reduce((s, c) => s + c.productCount, 0);
      t.listedCount += t.children.reduce((s, c) => s + c.listedCount, 0);
    }
    return top;
  }

  async createCategory(input: { name: string; parentId?: number | null; sort?: number }) {
    const name = input.name.trim();
    const parentId = input.parentId ?? null;
    if (parentId) {
      const parent = await this.getCategory(parentId);
      if (parent.parentId) throw new DomainError('category_depth', '分类只有两级，不能在二级分类下再建分类');
    }
    await this.assertCategoryNameFree(name, parentId);
    const [row] = await this.db.insert(categories).values({ name, parentId, sort: input.sort ?? 0 }).returning();
    return row;
  }

  async updateCategory(id: number, patch: { name?: string; sort?: number; active?: boolean }) {
    const c = await this.getCategory(id);
    if (patch.name !== undefined) {
      patch = { ...patch, name: patch.name.trim() };
      if (patch.name !== c.name) await this.assertCategoryNameFree(patch.name!, c.parentId);
    }
    const [row] = await this.db.update(categories).set(patch).where(eq(categories.id, id)).returning();
    return row;
  }

  async deleteCategory(id: number) {
    await this.getCategory(id);
    const [child] = await this.db.select({ id: categories.id }).from(categories).where(eq(categories.parentId, id)).limit(1);
    if (child) throw conflict('category_has_children', '请先删除或移走下面的二级分类');
    const [used] = await this.db.select({ id: products.id }).from(products).where(eq(products.categoryId, id)).limit(1);
    if (used) throw conflict('category_in_use', '该分类下还有款式，可以改为停用');
    await this.db.delete(categories).where(eq(categories.id, id));
    return { ok: true };
  }

  private async getCategory(id: number, db: DbOrTx = this.db) {
    const [c] = await db.select().from(categories).where(eq(categories.id, id));
    if (!c) throw notFound('分类', id);
    return c;
  }

  private async assertCategoryNameFree(name: string, parentId: number | null) {
    const [dup] = await this.db.select({ id: categories.id }).from(categories)
      .where(and(eq(categories.name, name), parentId ? eq(categories.parentId, parentId) : isNull(categories.parentId)));
    if (dup) throw conflict('category_exists', `同级下已有分类"${name}"`);
  }

  // ---------- 款式管理 ----------

  /** 后台商品列表：跨品牌筛选、分页，带品牌、分类、规格数和价格区间 */
  async listProducts(f: ProductFilter) {
    const pageSize = Math.min(Math.max(f.pageSize ?? 50, 1), 200);
    const page = Math.max(f.page ?? 1, 1);
    const conds: (SQL | undefined)[] = [
      f.brandId ? eq(products.brandId, f.brandId) : undefined,
      f.listed === undefined ? undefined : eq(products.listed, f.listed),
      f.tag ? sql`${f.tag} = any(${products.tags})` : undefined,
      f.uncategorized ? isNull(products.categoryId) : undefined,
      f.categoryId ? sql`${products.categoryId} in (select id from categories where id = ${f.categoryId} or parent_id = ${f.categoryId})` : undefined,
      f.q ? or(ilike(products.name, `%${f.q}%`), ilike(products.nameZh, `%${f.q}%`), ilike(products.modelNo, `%${f.q}%`), ilike(products.series, `%${f.q}%`),
        ilike(brands.nameZh, `%${f.q}%`), ilike(brands.nameEn, `%${f.q}%`)) : undefined,
    ];
    const where = and(...conds);
    const [{ total }] = await this.db.select({ total: sql<number>`count(*)::int` }).from(products)
      .innerJoin(brands, eq(brands.id, products.brandId)).where(where);
    const rows = await this.db.select({
      id: products.id, brandId: products.brandId, brandName: brands.nameZh, brandNameEn: brands.nameEn, name: products.name, nameZh: products.nameZh,
      series: products.series, modelNo: products.modelNo, categoryId: products.categoryId, categoryName: categories.name,
      image: sql<string | null>`${products.images}[1]`, imageCount: sql<number>`coalesce(array_length(${products.images}, 1), 0)`,
      tags: products.tags, procurement: products.procurement, listed: products.listed, listedAt: products.listedAt, active: products.active,
      skuCount: sql<number>`(select count(*)::int from skus s where s.product_id = ${products.id})`,
      minPrice: sql<number | null>`(select min(s.list_price) from skus s where s.product_id = ${products.id})`.mapWith((v) => (v === null ? null : Number(v))),
      maxPrice: sql<number | null>`(select max(s.list_price) from skus s where s.product_id = ${products.id})`.mapWith((v) => (v === null ? null : Number(v))),
      createdAt: products.createdAt,
    }).from(products).innerJoin(brands, eq(brands.id, products.brandId)).leftJoin(categories, eq(categories.id, products.categoryId))
      .where(where).orderBy(sql`${products.id} desc`).limit(pageSize).offset((page - 1) * pageSize);
    return { rows, total, page, pageSize };
  }

  async updateProduct(id: number, patch: ProductPatch) {
    return this.db.transaction(async (tx) => {
      const [p] = await tx.select().from(products).where(eq(products.id, id)).for('update');
      if (!p) throw notFound('款式', id);
      const { listed, ...fields } = patch;
      if (fields.categoryId) await this.assertLeafCategory(tx, fields.categoryId);
      if (fields.modelNo === '') fields.modelNo = null;
      if (Object.keys(fields).length) await tx.update(products).set(fields).where(eq(products.id, id));
      if (listed !== undefined && listed !== p.listed) await this.setListed(tx, id, listed);
      const [row] = await tx.select().from(products).where(eq(products.id, id));
      return row;
    });
  }

  /** 批量上下架：不满足上架条件的跳过并说明原因 */
  async bulkListing(ids: number[], listed: boolean) {
    const done: number[] = [];
    const skipped: { id: number; reason: string }[] = [];
    await this.db.transaction(async (tx) => {
      for (const id of ids) {
        const reason = listed ? await this.notListableReason(tx, id) : null;
        if (reason) { skipped.push({ id, reason }); continue; }
        await this.setListed(tx, id, listed, false);
        done.push(id);
      }
    });
    return { updated: done.length, skipped };
  }

  /** 上架条件：款式启用、已选分类、至少一个规格有官网价 */
  private async notListableReason(tx: DbOrTx, id: number): Promise<string | null> {
    const [p] = await tx.select().from(products).where(eq(products.id, id));
    if (!p) return '款式不存在';
    if (!p.active) return '款式已停用';
    if (!p.categoryId) return '还没有选分类';
    const [priced] = await tx.select({ id: skus.id }).from(skus).where(and(eq(skus.productId, id), sql`${skus.listPrice} > 0`)).limit(1);
    if (!priced) return '没有带官网价的规格';
    return null;
  }

  private async setListed(tx: DbOrTx, id: number, listed: boolean, check = true) {
    if (listed && check) {
      const reason = await this.notListableReason(tx, id);
      if (reason) throw new DomainError('not_listable', `不能上架：${reason}`);
    }
    await tx.update(products).set({ listed, listedAt: listed ? new Date() : null }).where(eq(products.id, id));
    await audit(tx, 'product', id, listed ? 'listed' : 'unlisted');
  }

  private async assertLeafCategory(tx: DbOrTx, categoryId: number) {
    const c = await this.getCategory(categoryId, tx);
    if (!c.parentId) throw new DomainError('category_not_leaf', `请选择"${c.name}"下面的二级分类`);
  }

  // ---------- 批量导入 ----------

  /**
   * 批量导入款式和规格。一行 = 一个规格。
   *  - 款式按 品牌 + 型号 识别（没有型号按 品牌 + 名称）；规格按 规格编码 识别（没有编码按 颜色 + 尺寸）
   *  - 已存在的更新（只覆盖表格里填了的字段），不存在的新建；官网价变化记入价格历史
   *  - 任何一行有错误都不会写入；dryRun = true 只检查并返回统计
   */
  /** 导入模板的列说明（前端据此生成模板文件） */
  importTemplate() {
    return {
      columns: IMPORT_COLUMNS.map(([field, header, hint]) => ({ field, header, hint })),
      example: { 品牌: 'Dior', 款式名称: 'Book Tote 中号', 型号: 'M1296ZRIW', 系列: 'Book Tote', 分类: '托特包', 材质: '刺绣帆布', 颜色: '蓝色', 尺寸: '36 x 27.5 x 16.5 cm',
        规格编码: '', 官网含税价: '510000', 图片链接: 'https://example.com/1.jpg|https://example.com/2.jpg', 官网链接: 'https://www.dior.com/ja_jp', 标签: '热门', 采购方式: 'B', 商品说明: '', 上架: '是' },
      maxRows: MAX_IMPORT_ROWS,
    };
  }

  async importProducts(inputRows: Record<string, unknown>[], opts: { dryRun?: boolean } = {}): Promise<ImportResult> {
    const dryRun = opts.dryRun ?? false;
    // 表头可以是中文（模板）也可以是字段名；不认识的列忽略并告知
    const ignored = new Set<string>();
    const rawRows: RawImportRow[] = inputRows.map((r) => {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(r)) {
        const f = importField(k);
        if (f) out[f] ??= v; else if (k.trim()) ignored.add(k.trim());
      }
      return out;
    });
    if (rawRows.length > MAX_IMPORT_ROWS) throw new DomainError('too_many_rows', `一次最多导入 ${MAX_IMPORT_ROWS} 行，请拆分文件`);
    const result: ImportResult = {
      dryRun, rows: rawRows.length, ignoredColumns: [...ignored], productsCreated: 0, productsUpdated: 0, skusCreated: 0, skusUpdated: 0, priceChanged: 0,
      listed: 0, notListable: [], errors: [],
    };
    if (!rawRows.length) throw new DomainError('empty_import', '表格里没有数据行');

    // 行号按表格显示：第 1 行是表头，数据从第 2 行开始
    const fail = (i: number, message: string) => result.errors.push({ row: i + 2, message });
    const brandIndex = await this.brandIndex();
    const catIndex = await this.categoryIndex();

    interface Resolved { i: number; row: ImportRow; brandId: number; categoryId: number | null }
    const resolved: Resolved[] = [];
    rawRows.forEach((raw, i) => {
      const { row, errors } = normalizeImportRow(raw);
      errors.forEach((e) => fail(i, e));
      if (!row) return;
      const brandId = brandIndex.get(looseKey(row.brand));
      if (!brandId) { fail(i, `找不到品牌"${row.brand}"（可用品牌编号、中文名或英文名）`); return; }
      let categoryId: number | null = null;
      if (row.category) {
        const hit = catIndex(row.category);
        if (typeof hit === 'string') { fail(i, hit); return; }
        categoryId = hit;
      }
      resolved.push({ i, row, brandId, categoryId });
    });

    // 同一文件内，同一款式的规格不能重复
    const seen = new Map<string, number>();
    for (const r of resolved) {
      const key = `${r.brandId}|${r.row.modelNo ? `m:${looseKey(r.row.modelNo)}` : `n:${looseKey(r.row.name)}`}|${r.row.skuCode ? `c:${looseKey(r.row.skuCode)}` : `v:${looseKey(r.row.color)}/${looseKey(r.row.size)}`}`;
      const first = seen.get(key);
      if (first !== undefined) fail(r.i, `和第 ${first + 2} 行是同一个规格（同款式、同${r.row.skuCode ? '规格编码' : '颜色尺寸'}）`);
      else seen.set(key, r.i);
    }
    if (result.errors.length) return this.sorted(result);

    try {
      await this.db.transaction(async (tx) => {
        const touched = new Map<number, { firstRow: number; name: string; listed: boolean | null }>();
        for (const { i, row, brandId, categoryId } of resolved) {
          // --- 款式 ---
          const [existing] = await tx.select().from(products).where(and(eq(products.brandId, brandId),
            row.modelNo ? eq(products.modelNo, row.modelNo) : and(eq(products.name, row.name), isNull(products.modelNo))));
          let productId: number;
          const filled = {
            name: row.name, ...(row.nameZh && { nameZh: row.nameZh }), ...(row.series && { series: row.series }), ...(row.material && { material: row.material }),
            ...(row.images.length && { images: row.images }), ...(row.sourceUrl && { sourceUrl: row.sourceUrl }),
            ...(row.procurement && { procurement: row.procurement }), ...(row.tags && { tags: row.tags }),
            ...(row.description && { description: row.description }), ...(categoryId && { categoryId }),
          };
          if (existing) {
            productId = existing.id;
            if (!touched.has(productId)) result.productsUpdated++;
            await tx.update(products).set(filled).where(eq(products.id, productId));
          } else {
            const [p] = await tx.insert(products).values({ ...filled, brandId, modelNo: row.modelNo }).returning();
            productId = p.id;
            result.productsCreated++;
          }
          const t = touched.get(productId) ?? { firstRow: i, name: row.name, listed: null };
          if (row.listed !== null) t.listed = row.listed;
          touched.set(productId, t);

          // --- 规格 ---
          const list = await tx.select().from(skus).where(eq(skus.productId, productId));
          const sku = row.skuCode
            ? list.find((s) => looseKey(s.skuCode) === looseKey(row.skuCode))
            : list.find((s) => looseKey(s.color) === looseKey(row.color) && looseKey(s.size) === looseKey(row.size));
          if (sku) {
            result.skusUpdated++;
            const set = {
              ...(row.color && { color: row.color }), ...(row.size && { size: row.size }),
              ...(row.listPrice && { listPrice: row.listPrice, lastCheckedAt: new Date() }),
            };
            if (Object.keys(set).length) await tx.update(skus).set(set).where(eq(skus.id, sku.id));
            if (row.listPrice && row.listPrice !== sku.listPrice) {
              result.priceChanged++;
              await tx.insert(skuPriceHistory).values({ skuId: sku.id, listPrice: row.listPrice, source: 'import' });
              if (sku.listPrice) await audit(tx, 'sku', sku.id, 'list_price_changed', { from: sku.listPrice, to: row.listPrice, source: 'import' });
            }
          } else {
            result.skusCreated++;
            const [s] = await tx.insert(skus).values({
              productId, color: row.color, size: row.size, skuCode: row.skuCode, listPrice: row.listPrice,
              lastCheckedAt: row.listPrice ? new Date() : null,
            }).returning();
            if (row.listPrice) await tx.insert(skuPriceHistory).values({ skuId: s.id, listPrice: row.listPrice, source: 'import' });
          }
        }

        // --- 上下架 ---
        for (const [productId, t] of touched) {
          if (t.listed === null) continue;
          const reason = t.listed ? await this.notListableReason(tx, productId) : null;
          if (reason) { result.notListable.push({ row: t.firstRow + 2, name: t.name, reason }); continue; }
          const [p] = await tx.select({ listed: products.listed }).from(products).where(eq(products.id, productId));
          if (p.listed !== t.listed) await this.setListed(tx, productId, t.listed, false);
          if (t.listed) result.listed++;
        }
        if (dryRun) throw new DryRunRollback();
        await audit(tx, 'import', 0, 'products_imported', {
          rows: result.rows, productsCreated: result.productsCreated, productsUpdated: result.productsUpdated,
          skusCreated: result.skusCreated, skusUpdated: result.skusUpdated, priceChanged: result.priceChanged,
        });
      });
    } catch (e) {
      if (!(e instanceof DryRunRollback)) throw e;
    }
    return this.sorted(result);
  }

  private sorted(r: ImportResult): ImportResult {
    r.errors.sort((a, b) => a.row - b.row);
    return r;
  }

  /** 品牌编号 / 中文名 / 英文名 → 品牌 id */
  private async brandIndex() {
    const all = await this.db.select({ id: brands.id, code: brands.code, nameZh: brands.nameZh, nameEn: brands.nameEn }).from(brands);
    const idx = new Map<string, number>();
    for (const b of all) for (const k of [b.code, b.nameZh, b.nameEn]) if (k && !idx.has(looseKey(k))) idx.set(looseKey(k), b.id);
    return idx;
  }

  /** 分类文字 → 二级分类 id；找不到或有歧义时返回错误说明 */
  private async categoryIndex() {
    const all = await this.db.select().from(categories);
    const tops = all.filter((c) => c.parentId === null);
    const leaves = all.filter((c) => c.parentId !== null);
    return (textValue: string): number | string => {
      const parts = textValue.split(/[>＞»→]/).map((s) => looseKey(s)).filter(Boolean);
      if (parts.length >= 2) {
        const top = tops.find((t) => looseKey(t.name) === parts[0]);
        const leaf = top && leaves.find((l) => l.parentId === top.id && looseKey(l.name) === parts[1]);
        return leaf ? leaf.id : `找不到分类"${textValue}"`;
      }
      const hits = leaves.filter((l) => looseKey(l.name) === parts[0]);
      if (hits.length === 1) return hits[0].id;
      if (hits.length > 1) return `分类"${textValue}"在多个一级分类下都有，请写成 一级>二级`;
      if (tops.some((t) => looseKey(t.name) === parts[0])) return `"${textValue}"是一级分类，请填它下面的二级分类`;
      return `找不到分类"${textValue}"（先在后台"分类管理"里添加）`;
    };
  }
}
