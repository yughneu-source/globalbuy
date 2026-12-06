import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { canSeeProfit } from '../../common/auth/scope';
import { Roles } from '../../common/auth/decorators';
import { idParam, ZodPipe } from '../../common/zod.pipe';
import { PRODUCT_TAGS } from '../../domain/import';
import { CatalogAdminService } from './catalog-admin.service';
import { CatalogService } from './catalog.service';
import { QuoteService } from './quote.service';

const yen = z.number().int().nonnegative();
const rate = z.number().min(0).max(10);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const proc = z.enum(['A', 'B', 'C']);
const custType = z.enum(['retail', 'wholesale', 'overseas']);

const tagList = z.array(z.enum(PRODUCT_TAGS));

const skuSchema = z.object({
  color: z.string().optional(), size: z.string().optional(), skuCode: z.string().optional(),
  listPrice: yen.positive().optional(), stockStatus: z.string().optional(),
});
const productSchema = z.object({
  brandId: z.number().int().positive(), name: z.string().min(1), nameZh: z.string().trim().max(200).optional(), series: z.string().optional(),
  modelNo: z.string().optional(), category: z.string().optional(), material: z.string().optional(),
  images: z.array(z.string()).optional(), sourceUrl: z.string().optional(), procurement: proc.optional(),
  categoryId: z.number().int().positive().optional(), tags: tagList.optional(), description: z.string().optional(),
  scarcity: z.number().int().min(0).max(3).optional(), skus: z.array(skuSchema).optional(),
});
const imageList = z.array(z.string().regex(/^https?:\/\//i, '图片链接需以 http(s):// 开头')).max(20);
const productPatch = z.object({
  name: z.string().min(1), nameZh: z.string().trim().max(200).nullable(), series: z.string().nullable(), modelNo: z.string().nullable(), material: z.string().nullable(),
  images: imageList, sourceUrl: z.string().nullable(), procurement: proc.nullable(), scarcity: z.number().int().min(0).max(3),
  categoryId: z.number().int().positive().nullable(), tags: tagList, description: z.string().nullable(),
  active: z.boolean(), listed: z.boolean(),
}).partial();
const categorySchema = z.object({ name: z.string().trim().min(1).max(30), parentId: z.number().int().positive().nullable().optional(), sort: z.number().int().optional() });
const importSchema = z.object({ rows: z.array(z.record(z.string(), z.unknown())).max(5000), dryRun: z.boolean().optional() });
const flag = (v?: string) => (v === '1' || v === 'true' ? true : v === '0' || v === 'false' ? false : undefined);
const brandPatch = z.object({
  nameZh: z.string(), nameEn: z.string(), category: z.string(), siteUrl: z.string().nullable(),
  defaultProcurement: proc, limitNote: z.string().nullable(), logisticsNote: z.string().nullable(),
  active: z.boolean(), notes: z.string().nullable(),
}).partial();
const ruleSchema = z.object({
  brandId: z.number().int().positive().optional(), productId: z.number().int().positive().optional(),
  skuId: z.number().int().positive().optional(), customerType: custType, customerLevel: z.string().optional(),
  priceFactor: rate.positive(), scarcityPremium: yen.optional(), minMargin: z.number().min(-1).max(1).optional(),
  validFrom: day.optional(), validTo: day.optional(),
}).refine((r) => r.brandId || r.productId || r.skuId, '需要指定品牌、款式或规格之一');
const channelSchema = z.object({
  name: z.string().min(1), kind: z.enum(['department_store', 'boutique', 'online']), city: z.string().optional(),
  address: z.string().optional(), conditions: z.string().optional(),
});
const discountSchema = z.object({
  brandId: z.number().int().positive(), discountRate: z.number().min(0).lt(1), excluded: z.boolean().optional(),
  validFrom: day.optional(), validTo: day.optional(),
});
const fxSchema = z.object({ currency: z.string().length(3), jpyPerUnit: z.number().positive(), markup: z.number().min(0).max(0.2).optional() });
const quoteSchema = z.object({
  customerId: z.number().int().positive(), skuId: z.number().int().positive().optional(),
  brandId: z.number().int().positive().optional(), listPrice: yen.positive().optional(),
  unitPriceOverride: yen.optional(), procurement: proc.optional(),
});

@Controller('admin')
export class CatalogController {
  constructor(private readonly catalog: CatalogService, private readonly quotes: QuoteService, private readonly admin: CatalogAdminService) {}

  @Get('brands') listBrands(@Query('q') q?: string) { return this.catalog.listBrands(q); }
  @Get('brands/:id') getBrand(@Param('id', idParam) id: number) { return this.catalog.getBrand(id); }
  @Roles('merchandiser') @Patch('brands/:id') updateBrand(@Param('id', idParam) id: number, @Body(new ZodPipe(brandPatch)) b: z.infer<typeof brandPatch>) {
    return this.catalog.updateBrand(id, b);
  }
  @Get('brands/:id/channels') brandChannels(@Param('id', idParam) id: number) { return this.catalog.brandDiscounts(id); }

  @Roles('merchandiser') @Post('products') createProduct(@Body(new ZodPipe(productSchema)) p: z.infer<typeof productSchema>) { return this.catalog.createProduct(p); }
  // ---------- 分类 ----------
  @Get('categories') categories() { return this.admin.categoryTree(); }
  @Roles('merchandiser') @Post('categories') createCategory(@Body(new ZodPipe(categorySchema)) c: z.infer<typeof categorySchema>) { return this.admin.createCategory(c); }
  @Roles('merchandiser') @Patch('categories/:id') updateCategory(@Param('id', idParam) id: number,
    @Body(new ZodPipe(z.object({ name: z.string().trim().min(1).max(30), sort: z.number().int(), active: z.boolean() }).partial())) c: { name?: string; sort?: number; active?: boolean }) {
    return this.admin.updateCategory(id, c);
  }
  @Roles('merchandiser') @Delete('categories/:id') deleteCategory(@Param('id', idParam) id: number) { return this.admin.deleteCategory(id); }

  // ---------- 商品管理（跨品牌列表、上下架、批量导入） ----------
  @Get('catalog/products') manageProducts(@Query() q: Record<string, string>) {
    return this.admin.listProducts({
      brandId: q.brandId ? Number(q.brandId) : undefined, categoryId: q.categoryId ? Number(q.categoryId) : undefined,
      listed: flag(q.listed), tag: q.tag || undefined, q: q.q?.trim() || undefined, uncategorized: q.uncategorized === '1',
      page: q.page ? Number(q.page) : undefined, pageSize: q.pageSize ? Number(q.pageSize) : undefined,
    });
  }
  @Roles('merchandiser') @Post('catalog/products/listing')
  bulkListing(@Body(new ZodPipe(z.object({ ids: z.array(z.number().int().positive()).min(1).max(500), listed: z.boolean() }))) b: { ids: number[]; listed: boolean }) {
    return this.admin.bulkListing(b.ids, b.listed);
  }
  @Get('catalog/import-template') importTemplate() { return this.admin.importTemplate(); }
  @Roles('merchandiser') @Post('catalog/import') importProducts(@Body(new ZodPipe(importSchema)) b: z.infer<typeof importSchema>) {
    return this.admin.importProducts(b.rows, { dryRun: b.dryRun });
  }
  @Roles('merchandiser') @Patch('products/:id') updateProduct(@Param('id', idParam) id: number, @Body(new ZodPipe(productPatch)) p: z.infer<typeof productPatch>) {
    return this.admin.updateProduct(id, p);
  }

  @Get('products') listProducts(@Query('brandId') brandId?: string) { return this.catalog.listProducts(brandId ? Number(brandId) : undefined); }
  @Get('products/:id') getProduct(@Param('id', idParam) id: number) { return this.catalog.getProduct(id); }
  @Roles('merchandiser') @Post('products/:id/skus') addSku(@Param('id', idParam) id: number, @Body(new ZodPipe(skuSchema)) s: z.infer<typeof skuSchema>) {
    return this.catalog.addSku(id, s);
  }
  @Roles('merchandiser') @Patch('skus/:id') updateSku(@Param('id', idParam) id: number, @Body(new ZodPipe(skuSchema.partial())) s: z.infer<typeof skuSchema>) {
    return this.catalog.updateSku(id, s);
  }

  @Get('price-rules') listRules(@Query('brandId') brandId?: string) { return this.catalog.listPriceRules(brandId ? Number(brandId) : undefined); }
  @Roles('merchandiser') @Post('price-rules') createRule(@Body(new ZodPipe(ruleSchema)) r: z.infer<typeof ruleSchema>) { return this.catalog.createPriceRule(r); }
  @Roles('merchandiser') @Patch('price-rules/:id') updateRule(@Param('id', idParam) id: number, @Body(new ZodPipe(z.object({
    priceFactor: rate.positive(), scarcityPremium: yen, minMargin: z.number().min(-1).max(1).nullable(),
    validFrom: day.nullable(), validTo: day.nullable(), customerLevel: z.string().nullable(),
  }).partial())) r: Record<string, unknown>) { return this.catalog.updatePriceRule(id, r); }
  @Roles('merchandiser') @Delete('price-rules/:id') deleteRule(@Param('id', idParam) id: number) { return this.catalog.deletePriceRule(id); }

  @Get('channels') listChannels() { return this.catalog.listChannels(); }
  @Roles('merchandiser', 'purchase_lead') @Post('channels') createChannel(@Body(new ZodPipe(channelSchema)) c: z.infer<typeof channelSchema>) { return this.catalog.createChannel(c); }
  @Roles('merchandiser', 'purchase_lead') @Post('channels/:id/discounts') setDiscount(@Param('id', idParam) id: number, @Body(new ZodPipe(discountSchema)) d: z.infer<typeof discountSchema>) {
    return this.catalog.setChannelDiscount(id, d);
  }

  @Roles('merchandiser') @Post('fx-rates') addFx(@Body(new ZodPipe(fxSchema)) r: z.infer<typeof fxSchema>) { return this.catalog.addFxRate(r); }
  @Get('fx-rates') listFx() { return this.catalog.listFx(); }
  @Get('fx-rates/:currency') latestFx(@Param('currency') c: string) { return this.catalog.latestFx(c.toUpperCase()); }

  /** 报价试算：不建单，只返回报价和预估利润 */
  @Roles('cs', 'wholesale_manager', 'merchandiser', 'finance')
  @Post('quote') async quote(@Body(new ZodPipe(quoteSchema)) q: z.infer<typeof quoteSchema>) {
    const r = await this.quotes.quote(q);
    // 无权看利润的员工只看到报价和"是否低于利润下限"
    return canSeeProfit() ? r : { ...r, channel: null, margin: null };
  }
}
