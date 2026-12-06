import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { AuthUser, CurrentUser, Roles } from '../../common/auth/decorators';
import { idParam, ZodPipe } from '../../common/zod.pipe';
import { DemandsService } from './demands.service';

const yen = z.number().int().nonnegative();
const demandSchema = z.object({
  customerId: z.number().int().positive(), description: z.string().min(1), brandId: z.number().int().positive().optional(),
  images: z.array(z.string()).optional(), links: z.array(z.string()).optional(), qty: z.number().int().positive().optional(),
  maxPrice: yen.positive().optional(),
});
const quoteSchema = z.object({
  skuId: z.number().int().positive().optional(), brandId: z.number().int().positive().optional(), listPrice: yen.positive().optional(),
  unitPriceOverride: yen.positive().optional(), procurement: z.enum(['A', 'B', 'C']).optional(), note: z.string().optional(),
});
const convertSchema = z.object({
  payMode: z.enum(['full', 'credit', 'deposit']).optional(), route: z.enum(['jp_direct', 'cbec', 'hk_transit']).optional(),
  addressId: z.number().int().positive().optional(), currency: z.string().length(3).optional(),
});
const status = z.enum(['open', 'quoted', 'waiting', 'ordered', 'closed']);

@Controller('admin/demands')
@Roles('cs', 'wholesale_manager', 'merchandiser')
export class DemandsController {
  constructor(private readonly svc: DemandsService) {}

  @Post() create(@Body(new ZodPipe(demandSchema)) b: z.infer<typeof demandSchema>) { return this.svc.create(b); }

  @Get() list(@CurrentUser() u: AuthUser, @Query('status') s?: string, @Query('customerId') customerId?: string,
    @Query('brandId') brandId?: string, @Query('mine') mine?: string) {
    return this.svc.list({
      status: status.optional().parse(s || undefined), customerId: customerId ? Number(customerId) : undefined,
      brandId: brandId ? Number(brandId) : undefined, mine: mine === '1' ? u.id : undefined,
    });
  }

  @Get(':id') get(@Param('id', idParam) id: number) { return this.svc.get(id); }
  @Post(':id/claim') claim(@Param('id', idParam) id: number) { return this.svc.claim(id); }
  @Post(':id/quote') quote(@Param('id', idParam) id: number, @Body(new ZodPipe(quoteSchema)) b: z.infer<typeof quoteSchema>) { return this.svc.quote(id, b); }
  @Post(':id/wait') wait(@Param('id', idParam) id: number, @Body(new ZodPipe(z.object({ note: z.string().optional() }))) b: { note?: string }) {
    return this.svc.wait(id, b.note);
  }
  @Roles('cs', 'wholesale_manager')
  @Post(':id/convert') convert(@Param('id', idParam) id: number, @Body(new ZodPipe(convertSchema)) b: z.infer<typeof convertSchema>) {
    return this.svc.convert(id, b);
  }
  @Post(':id/close') close(@Param('id', idParam) id: number, @Body(new ZodPipe(z.object({ reason: z.string().min(1) }))) b: { reason: string }) {
    return this.svc.close(id, b.reason);
  }
}
