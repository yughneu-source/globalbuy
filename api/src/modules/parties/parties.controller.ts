import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { idParam, ZodPipe } from '../../common/zod.pipe';
import { PartiesService } from './parties.service';

const yen = z.number().int().nonnegative();
const custType = z.enum(['retail', 'wholesale', 'overseas']);
const customerSchema = z.object({
  type: custType, level: z.string().optional(), name: z.string().min(1), companyName: z.string().optional(),
  phone: z.string().optional(), email: z.string().optional(), currency: z.string().length(3).optional(),
  creditLimit: yen.optional(), deposit: yen.optional(), source: z.string().optional(),
});
const addressSchema = z.object({
  country: z.string().length(2), recipient: z.string().min(1), phone: z.string().min(1),
  address: z.string().min(1), isDefault: z.boolean().optional(),
});
const buyerSchema = z.object({
  name: z.string().min(1), phone: z.string().min(1), lineId: z.string().optional(), city: z.string().min(1),
  areas: z.array(z.string()).optional(), brandIds: z.array(z.number().int().positive()).optional(),
  level: z.enum(['novice', 'regular', 'senior']).optional(), perOrderLimit: yen.optional(),
  deposit: yen.optional(), commissionRate: z.number().min(0).max(0.2).optional(),
});

@Controller('admin')
export class PartiesController {
  constructor(private readonly svc: PartiesService) {}

  @Get('customers') list(@Query('type') type?: string) { return this.svc.listCustomers(custType.optional().parse(type || undefined)); }
  @Get('customers/:id') get(@Param('id', idParam) id: number) { return this.svc.getCustomer(id); }
  @Get('customers/:id/credit') credit(@Param('id', idParam) id: number) { return this.svc.creditUsage(id); }
  @Post('customers') create(@Body(new ZodPipe(customerSchema)) c: z.infer<typeof customerSchema>) { return this.svc.createCustomer(c); }
  @Patch('customers/:id') update(@Param('id', idParam) id: number, @Body(new ZodPipe(customerSchema.partial().extend({ kycStatus: z.enum(['none', 'pending', 'verified']).optional() }))) c: Record<string, unknown>) {
    return this.svc.updateCustomer(id, c);
  }
  @Post('customers/:id/addresses') addAddress(@Param('id', idParam) id: number, @Body(new ZodPipe(addressSchema)) a: z.infer<typeof addressSchema>) {
    return this.svc.addAddress(id, a);
  }

  @Get('buyers') listBuyers(@Query('status') status?: string) { return this.svc.listBuyers(status); }
  @Get('buyers/:id') getBuyer(@Param('id', idParam) id: number) { return this.svc.getBuyer(id); }
  @Post('buyers') createBuyer(@Body(new ZodPipe(buyerSchema)) b: z.infer<typeof buyerSchema>) { return this.svc.createBuyer(b); }
  @Patch('buyers/:id') updateBuyer(@Param('id', idParam) id: number, @Body(new ZodPipe(buyerSchema.partial().extend({
    status: z.enum(['active', 'frozen', 'left']).optional(), creditScore: z.number().int().min(0).max(200).optional(),
  }))) b: Record<string, unknown>) { return this.svc.updateBuyer(id, b); }
}
