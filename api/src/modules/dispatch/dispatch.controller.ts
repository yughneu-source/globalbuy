import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { BuyerApi, BuyerId, Roles } from '../../common/auth/decorators';
import { idParam, ZodPipe } from '../../common/zod.pipe';
import { DispatchService } from './dispatch.service';

const yen = z.number().int().nonnegative();
const receiptSchema = z.object({
  storeName: z.string().min(1), paidAmount: yen.positive(), consumptionTax: yen,
  invoiceRegNo: z.string().optional(), receiptImages: z.array(z.string()).optional(),
  purchasedAt: z.coerce.date().optional(), channelId: z.number().int().positive().optional(),
});
const taskStatus = z.enum(['waiting_dispatch', 'accepted', 'arrived', 'paid_unverified', 'verified', 'delivered', 'timeout', 'failed', 'cancelled']);

@Controller('admin')
@Roles('purchase_lead')
export class DispatchAdminController {
  constructor(private readonly svc: DispatchService) {}

  @Get('tasks') list(@Query('status') status?: string, @Query('buyerId') buyerId?: string, @Query('mode') mode?: string) {
    return this.svc.listTasks({
      status: taskStatus.optional().parse(status || undefined),
      buyerId: buyerId ? Number(buyerId) : undefined,
      mode: z.enum(['grab', 'assign', 'directed']).optional().parse(mode || undefined),
    });
  }

  @Get('tasks/:id/candidates') candidates(@Param('id', idParam) id: number) { return this.svc.candidates(id); }

  @Post('tasks/:id/assign') assign(@Param('id', idParam) id: number,
    @Body(new ZodPipe(z.object({ buyerId: z.number().int().positive(), deadline: z.coerce.date().optional() }))) b: { buyerId: number; deadline?: Date }) {
    return this.svc.assign(id, b.buyerId, b.deadline);
  }

  @Post('tasks/process-timeouts') timeouts() { return this.svc.processTimeouts(); }

  @Post('order-items/:id/redispatch') redispatch(@Param('id', idParam) id: number,
    @Body(new ZodPipe(z.object({ mode: z.enum(['grab', 'directed']).optional(), channelId: z.number().int().positive().optional() }))) b: { mode?: 'grab' | 'directed'; channelId?: number }) {
    return this.svc.redispatch(id, b);
  }

  /** A 类官网下单 / 员工代买：直接登记凭证 */
  @Post('order-items/:id/purchase-records') direct(@Param('id', idParam) id: number, @Body(new ZodPipe(receiptSchema)) r: z.infer<typeof receiptSchema>) {
    return this.svc.recordDirectPurchase(id, r);
  }

  @Roles('purchase_lead', 'finance') @Get('purchase-records/pending') pending() { return this.svc.listPendingReceipts(); }

  @Roles('purchase_lead', 'finance') @Post('purchase-records/:id/verify') verify(@Param('id', idParam) id: number,
    @Body(new ZodPipe(z.object({ approve: z.boolean(), note: z.string().optional() }))) b: { approve: boolean; note?: string }) {
    return this.svc.verifyReceipt(id, b.approve, b.note);
  }
}

/** 买手端接口：需买手登录令牌 */
@Controller('buyer')
@BuyerApi()
export class BuyerController {
  constructor(private readonly svc: DispatchService) {}

  @Get('hall') hall(@BuyerId() buyerId: number) { return this.svc.hall(buyerId); }
  @Get('tasks') mine(@BuyerId() buyerId: number) { return this.svc.myTasks(buyerId); }
  @Post('tasks/:id/grab') grab(@BuyerId() buyerId: number, @Param('id', idParam) id: number) { return this.svc.grab(id, buyerId); }
  @Post('tasks/:id/arrive') arrive(@BuyerId() buyerId: number, @Param('id', idParam) id: number,
    @Body(new ZodPipe(z.object({ lat: z.number().optional(), lng: z.number().optional() }))) b: { lat?: number; lng?: number }) {
    // 定位可能拿不到：没有经纬度也允许打卡，后台可看到未定位
    return this.svc.arrive(id, buyerId, b.lat !== undefined && b.lng !== undefined ? { lat: b.lat, lng: b.lng } : undefined);
  }
  @Post('tasks/:id/receipt') receipt(@BuyerId() buyerId: number, @Param('id', idParam) id: number, @Body(new ZodPipe(receiptSchema)) r: z.infer<typeof receiptSchema>) {
    return this.svc.submitReceipt(id, buyerId, r);
  }
  @Post('tasks/:id/fail') fail(@BuyerId() buyerId: number, @Param('id', idParam) id: number,
    @Body(new ZodPipe(z.object({ reason: z.string().min(1) }))) b: { reason: string }) {
    return this.svc.fail(id, buyerId, b.reason);
  }
}
