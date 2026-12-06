import { Body, Controller, Delete, Get, Param, Post, Query, Res } from '@nestjs/common';
import { Response } from 'express';
import { z } from 'zod';
import { BuyerApi, BuyerId, Roles } from '../../common/auth/decorators';
import { idParam, ZodPipe } from '../../common/zod.pipe';
import { SettlementsService } from './settlements.service';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

@Controller('admin/settlements')
@Roles('finance', 'purchase_lead', 'wholesale_manager')
export class SettlementsController {
  constructor(private readonly svc: SettlementsService) {}

  @Roles('finance', 'purchase_lead')
  @Post('buyer-commissions/generate')
  genBuyer(@Body(new ZodPipe(z.object({ from: day, to: day, buyerId: z.number().int().positive().optional() }).refine((p) => p.from <= p.to, '开始日期不能晚于结束日期'))) b: { from: string; to: string; buyerId?: number }) {
    return this.svc.generateBuyerCommissions(b.from, b.to, b.buyerId);
  }

  @Roles('finance', 'wholesale_manager')
  @Post('wholesale-statements/generate')
  genWholesale(@Body(new ZodPipe(z.object({ from: day, to: day, customerId: z.number().int().positive().optional() }).refine((p) => p.from <= p.to, '开始日期不能晚于结束日期'))) b: { from: string; to: string; customerId?: number }) {
    return this.svc.generateWholesaleStatements(b.from, b.to, b.customerId);
  }

  @Get() list(@Query('kind') kind?: string, @Query('status') status?: string, @Query('buyerId') buyerId?: string, @Query('customerId') customerId?: string) {
    return this.svc.list({
      kind: z.enum(['buyer_commission', 'wholesale_statement']).optional().parse(kind || undefined),
      status: z.enum(['draft', 'confirmed', 'partially_paid', 'paid']).optional().parse(status || undefined),
      buyerId: buyerId ? Number(buyerId) : undefined, customerId: customerId ? Number(customerId) : undefined,
    });
  }

  @Get(':id') get(@Param('id', idParam) id: number) { return this.svc.get(id); }

  @Get(':id/export') async export(@Param('id', idParam) id: number, @Res() res: Response) {
    const { csv, filename } = await this.svc.exportCsv(id);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(csv);
  }

  @Post(':id/adjustments') adjust(@Param('id', idParam) id: number,
    @Body(new ZodPipe(z.object({ description: z.string().min(1), amount: z.number().int().refine((n) => n !== 0, '金额不能为 0') }))) b: { description: string; amount: number }) {
    return this.svc.addAdjustment(id, b.description, b.amount);
  }

  @Delete(':id/lines/:lineId') removeLine(@Param('id', idParam) id: number, @Param('lineId', idParam) lineId: number) {
    return this.svc.removeLine(id, lineId);
  }

  @Delete(':id') void(@Param('id', idParam) id: number) { return this.svc.voidDraft(id); }

  @Roles('finance')
  @Post(':id/confirm') confirm(@Param('id', idParam) id: number, @Body(new ZodPipe(z.object({ note: z.string().optional() }))) b: { note?: string }) {
    return this.svc.confirm(id, b.note);
  }

  @Roles('finance')
  @Post(':id/payments') pay(@Param('id', idParam) id: number, @Body(new ZodPipe(z.object({
    amount: z.number().int().positive(), method: z.enum(['bank', 'cash', 'wechat', 'alipay', 'other']),
    reference: z.string().optional(), paidAt: z.coerce.date().optional(),
  }))) b: { amount: number; method: string; reference?: string; paidAt?: Date }) {
    return this.svc.pay(id, b);
  }
}

@Controller('buyer')
@BuyerApi()
export class BuyerEarningsController {
  constructor(private readonly svc: SettlementsService) {}
  @Get('earnings') earnings(@BuyerId() buyerId: number) { return this.svc.buyerEarnings(buyerId); }
  @Get('settlements/:id') statement(@BuyerId() buyerId: number, @Param('id', idParam) id: number) { return this.svc.buyerStatement(buyerId, id); }
}

