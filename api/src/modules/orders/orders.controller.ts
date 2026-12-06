import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { Roles } from '../../common/auth/decorators';
import { idParam, ZodPipe } from '../../common/zod.pipe';
import { OrdersService } from './orders.service';
import { MAX_ORDER_IMPORT_ROWS, OrdersImportService } from './orders-import.service';

const yen = z.number().int().nonnegative();
const itemSchema = z.object({
  skuId: z.number().int().positive().optional(), brandId: z.number().int().positive().optional(),
  listPrice: yen.positive().optional(), unitPriceOverride: yen.optional(), qty: z.number().int().positive().default(1),
  procurement: z.enum(['A', 'B', 'C']).optional(), description: z.string().optional(),
}).refine((i) => i.skuId || (i.brandId && i.listPrice), '每件商品需要 skuId，或 brandId + listPrice');
const orderSchema = z.object({
  customerId: z.number().int().positive(),
  channel: z.enum(['admin', 'miniapp', 'wholesale_portal', 'overseas_web', 'api']).default('admin'),
  currency: z.string().length(3).optional(), payMode: z.enum(['full', 'credit', 'deposit']).optional(), depositAmount: z.number().int().positive().optional(),
  route: z.enum(['jp_direct', 'cbec', 'hk_transit']).optional(), addressId: z.number().int().positive().optional(),
  remark: z.string().optional(), items: z.array(itemSchema).min(1),
});
const paymentSchema = z.object({
  method: z.enum(['wechat', 'alipay', 'card', 'bank', 'paypal']), currency: z.string().length(3),
  amount: z.number().positive(), amountJpy: yen.positive(), purpose: z.enum(['goods', 'shipping']).optional(),
  externalId: z.string().optional(),
});
const orderStatus = z.enum(['quoting', 'pending_payment', 'paid', 'purchasing', 'purchased', 'inbound', 'shipped', 'delivered', 'completed', 'cancelled']);
const importBody = new ZodPipe(z.object({ rows: z.array(z.record(z.string(), z.unknown())).min(1).max(MAX_ORDER_IMPORT_ROWS) }));
const reason = new ZodPipe(z.object({ reason: z.string().min(1) }));

@Controller('admin')
export class OrdersController {
  constructor(private readonly svc: OrdersService, private readonly importer: OrdersImportService) {}

  // ---------- 批量导入订单 ----------
  @Roles('cs', 'wholesale_manager') @Get('orders-import/template') importTemplate() { return this.importer.template(); }
  @Roles('cs', 'wholesale_manager') @Post('orders-import/preview') async importPreview(@Body(importBody) b: { rows: Record<string, unknown>[] }) {
    const { lines: _lines, ...preview } = await this.importer.preview(b.rows);
    return preview;
  }
  @Roles('cs', 'wholesale_manager') @Post('orders-import') importCommit(@Body(importBody) b: { rows: Record<string, unknown>[] }) { return this.importer.commit(b.rows); }

  @Roles('cs', 'wholesale_manager') @Post('orders') create(@Body(new ZodPipe(orderSchema)) o: z.infer<typeof orderSchema>) { return this.svc.create(o); }
  @Roles('cs', 'wholesale_manager', 'finance', 'purchase_lead', 'warehouse') @Get('orders') list(@Query('status') status?: string, @Query('customerId') customerId?: string, @Query('q') q?: string) {
    return this.svc.list({ status: orderStatus.optional().parse(status || undefined), customerId: customerId ? Number(customerId) : undefined, q: q || undefined });
  }
  @Roles('cs', 'wholesale_manager', 'finance', 'purchase_lead', 'warehouse') @Get('orders/:id') get(@Param('id', idParam) id: number) { return this.svc.get(id); }
  @Roles('finance') @Post('orders/:id/approve') approve(@Param('id', idParam) id: number, @Body(new ZodPipe(z.object({ note: z.string().optional() }))) b: { note?: string }) {
    return this.svc.approve(id, b.note);
  }
  @Roles('finance') @Post('orders/:id/payments') pay(@Param('id', idParam) id: number, @Body(new ZodPipe(paymentSchema)) p: z.infer<typeof paymentSchema>) {
    return this.svc.addPayment(id, p);
  }
  @Roles('finance', 'wholesale_manager') @Post('orders/:id/confirm-credit') async credit(@Param('id', idParam) id: number) { await this.svc.assertVisible(id); return this.svc.confirmCredit(id); }
  @Roles('cs', 'wholesale_manager') @Post('orders/:id/cancel') async cancel(@Param('id', idParam) id: number, @Body(reason) b: { reason: string }) { await this.svc.assertVisible(id); return this.svc.cancel(id, b.reason); }
  @Roles('cs', 'warehouse') @Patch('orders/:id/shipping-fee') async fee(@Param('id', idParam) id: number, @Body(new ZodPipe(z.object({ shippingFee: yen }))) b: { shippingFee: number }) {
    await this.svc.assertVisible(id);
    return this.svc.setShippingFee(id, b.shippingFee);
  }
  @Roles('cs', 'warehouse') @Post('orders/:id/delivered') async delivered(@Param('id', idParam) id: number) { await this.svc.assertVisible(id); return this.svc.markDelivered(id); }
  @Roles('cs', 'warehouse') @Post('orders/:id/complete') async complete(@Param('id', idParam) id: number) { await this.svc.assertVisible(id); return this.svc.complete(id); }
  @Roles('cs', 'wholesale_manager', 'purchase_lead') @Post('order-items/:id/cancel') async cancelItem(@Param('id', idParam) id: number, @Body(reason) b: { reason: string }) {
    await this.svc.assertItemVisible(id);
    return this.svc.cancelItem(id, b.reason);
  }
}
