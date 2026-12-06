import { Body, Controller, Get, Header, Post, Query, Res } from '@nestjs/common';
import { Response } from 'express';
import { z } from 'zod';
import { Roles } from '../../common/auth/decorators';
import { ZodPipe } from '../../common/zod.pipe';
import { TaxService } from './tax.service';

const period = z.string().regex(/^\d{4}-\d{2}$/, '格式应为 YYYY-MM');
const status = z.enum(['pending_docs', 'ready', 'filed', 'refunded', 'rejected']);

@Controller('admin/tax-ledger')
@Roles('finance')
export class TaxController {
  constructor(private readonly svc: TaxService) {}

  @Get() list(@Query('period') p?: string, @Query('status') s?: string) {
    return this.svc.list({ period: period.optional().parse(p || undefined), status: status.optional().parse(s || undefined) });
  }

  @Get('summary') summary(@Query('period') p?: string) { return this.svc.summary(period.optional().parse(p || undefined)); }

  @Get('export')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  async export(@Query('period', new ZodPipe(period)) p: string, @Res() res: Response) {
    const { csv } = await this.svc.exportCsv(p);
    res.setHeader('Content-Disposition', `attachment; filename="tax-ledger-${p}.csv"`);
    res.send(csv);
  }

  @Post('file') file(@Body(new ZodPipe(z.object({ period, filedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }))) b: { period: string; filedAt: string }) {
    return this.svc.markFiled(b.period, b.filedAt);
  }

  @Get('periods') periods() { return this.svc.periods(); }

  @Post('refund-receipts') refundReceipt(@Body(new ZodPipe(z.object({
    period, amount: z.number().int().positive(), receivedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    reference: z.string().trim().max(100).optional(), note: z.string().trim().max(500).optional(),
  }))) b: { period: string; amount: number; receivedAt: string; reference?: string; note?: string }) {
    return this.svc.addRefundReceipt(b);
  }
}
