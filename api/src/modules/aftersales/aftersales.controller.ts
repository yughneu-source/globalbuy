import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { Roles } from '../../common/auth/decorators';
import { idParam, ZodPipe } from '../../common/zod.pipe';
import { AFTER_SALE_TYPES, AfterSalesService } from './aftersales.service';

const caseSchema = z.object({
  orderId: z.number().int().positive(), orderItemId: z.number().int().positive().optional(),
  type: z.enum(AFTER_SALE_TYPES as [string, ...string[]]), description: z.string().min(1), photos: z.array(z.string()).optional(),
});
const decisionSchema = z.object({
  approve: z.boolean(), resolution: z.enum(['refund', 'partial_refund', 'reship', 'none']).optional(),
  refundAmount: z.number().int().positive().optional(), needsReturn: z.boolean().optional(), note: z.string().optional(),
});
const note = z.object({ note: z.string().optional() });

@Controller('admin')
export class AfterSalesController {
  constructor(private readonly svc: AfterSalesService) {}

  @Roles('cs', 'wholesale_manager', 'finance', 'warehouse') @Get('after-sales') list(@Query('status') status?: string, @Query('orderId') orderId?: string) {
    return this.svc.list({ status, orderId: orderId ? Number(orderId) : undefined });
  }
  @Roles('cs', 'wholesale_manager') @Post('after-sales') create(@Body(new ZodPipe(caseSchema)) b: z.infer<typeof caseSchema>) {
    return this.svc.create(b as Parameters<AfterSalesService['create']>[0]);
  }
  @Roles('finance') @Post('after-sales/:id/decide') decide(@Param('id', idParam) id: number, @Body(new ZodPipe(decisionSchema)) b: z.infer<typeof decisionSchema>) {
    return this.svc.decide(id, b);
  }
  @Roles('warehouse') @Post('after-sales/:id/receive-return') receiveReturn(@Param('id', idParam) id: number, @Body(new ZodPipe(note)) b: { note?: string }) {
    return this.svc.receiveReturn(id, b.note);
  }

  @Roles('finance', 'cs', 'wholesale_manager') @Get('refunds') refunds(@Query('status') status?: string) { return this.svc.listRefunds(status); }
  @Roles('finance') @Post('refunds/:id/pay') pay(@Param('id', idParam) id: number,
    @Body(new ZodPipe(z.object({ method: z.string().min(1), reference: z.string().optional(), note: z.string().optional() }))) b: { method: string; reference?: string; note?: string }) {
    return this.svc.payRefund(id, b);
  }
  @Roles('finance') @Post('refunds/:id/reject') reject(@Param('id', idParam) id: number, @Body(new ZodPipe(z.object({ note: z.string().min(1) }))) b: { note: string }) {
    return this.svc.rejectRefund(id, b.note);
  }

  @Roles('purchase_lead', 'warehouse', 'cs', 'wholesale_manager') @Get('inbounds/qc-failed') qcFailed() { return this.svc.qcFailed(); }
  @Roles('purchase_lead') @Post('inbounds/:id/qc-resolve') resolveQc(@Param('id', idParam) id: number,
    @Body(new ZodPipe(z.object({ action: z.enum(['release', 'repurchase', 'cancel']), note: z.string().min(1) }))) b: { action: 'release' | 'repurchase' | 'cancel'; note: string }) {
    return this.svc.resolveQc(id, b.action, b.note);
  }
}
