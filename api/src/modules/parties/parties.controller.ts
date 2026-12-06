import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { Roles } from '../../common/auth/decorators';
import { AuthUser, CurrentUser } from '../../common/auth/decorators';
import { DomainError } from '../../domain/errors';
import { hasRole } from '../../common/auth/scope';
import { idParam, ZodPipe } from '../../common/zod.pipe';
import { CreditService } from './credit.service';
import { PartiesService } from './parties.service';
import { FOLLOWUP_CHANNELS, FollowupsService } from './followups.service';
import { portalUserSchema, PortalUsersService } from './portal-users.service';

const yen = z.number().int().nonnegative();
const custType = z.enum(['retail', 'wholesale', 'overseas']);
const customerSchema = z.object({
  type: custType, level: z.string().optional(), name: z.string().min(1), companyName: z.string().optional(),
  phone: z.string().optional(), email: z.string().optional(), currency: z.string().length(3).optional(),
  creditLimit: yen.optional(), deposit: yen.optional(), source: z.string().optional(),
  ownerId: z.number().int().positive().nullable().optional(),
});
const addressSchema = z.object({
  country: z.string().length(2), recipient: z.string().min(1), phone: z.string().min(1),
  address: z.string().min(1), isDefault: z.boolean().optional(),
});
const buyerSchema = z.object({
  name: z.string().min(1), phone: z.string().min(1), lineId: z.string().optional(), city: z.string().min(1),
  areas: z.array(z.string()).optional(), brandIds: z.array(z.number().int().positive()).optional(),
  level: z.number().int().min(1).max(5).optional(), perOrderLimit: yen.optional(),
  deposit: yen.optional(), commissionRate: z.number().min(0).max(0.2).optional(),
});

@Controller('admin')
export class PartiesController {
  constructor(private readonly svc: PartiesService, private readonly credits: CreditService, private readonly accounts: PortalUsersService, private readonly followups: FollowupsService) {}

  @Roles('cs', 'wholesale_manager', 'finance') @Get('customers') list(@Query('type') type?: string, @Query('owner') owner?: string) {
    return this.svc.listCustomers(custType.optional().parse(type || undefined), z.enum(['mine', 'pool']).optional().parse(owner || undefined));
  }
  @Roles('cs', 'wholesale_manager') @Post('customers/:id/claim') claim(@Param('id', idParam) id: number) { return this.svc.claimCustomer(id); }
  @Roles('cs', 'wholesale_manager', 'finance') @Get('customers/:id') get(@Param('id', idParam) id: number) { return this.svc.getCustomer(id); }
  @Roles('cs', 'wholesale_manager', 'finance') @Get('customers/:id/timeline') timeline(@Param('id', idParam) id: number) { return this.followups.timeline(id); }
  @Roles('cs', 'wholesale_manager', 'finance') @Post('customers/:id/followups') addFollowup(@Param('id', idParam) id: number, @Body(new ZodPipe(z.object({
    channel: z.enum(FOLLOWUP_CHANNELS), content: z.string().trim().min(1).max(2000),
    nextAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((s) => !Number.isNaN(Date.parse(s)), '日期无效').optional(),
  }))) b: { channel: string; content: string; nextAt?: string }) { return this.followups.add(id, b); }
  @Roles('cs', 'wholesale_manager', 'finance') @Post('followups/:id/done') followupDone(@Param('id', idParam) id: number) { return this.followups.done(id); }
  @Roles('cs', 'wholesale_manager', 'finance') @Get('customers/:id/credit') credit(@Param('id', idParam) id: number) { return this.svc.creditUsage(id); }
  /** 新建时填了授信额度 → 自动生成一张授信申请（超级管理员建的直接生效，其他人需审批） */
  @Roles('cs', 'wholesale_manager') @Post('customers') async create(@Body(new ZodPipe(customerSchema)) { creditLimit, ...c }: z.infer<typeof customerSchema>) {
    const row = await this.svc.createCustomer(c);
    if (!creditLimit) return row;
    const creditRequest = await this.credits.request(row.id, creditLimit, '新建客户');
    return { ...(await this.svc.getCustomer(row.id)), creditRequest };
  }
  @Roles('cs', 'wholesale_manager', 'finance') @Patch('customers/:id') update(@Param('id', idParam) id: number, @CurrentUser() u: AuthUser, @Body(new ZodPipe(customerSchema.partial().extend({ kycStatus: z.enum(['none', 'pending', 'verified']).optional() }))) c: Record<string, unknown>) {
    if (c.creditLimit !== undefined) throw new DomainError('use_credit_request', '授信额度请通过"授信申请"调整，需审批后生效');
    // 保证金只能由批发客户经理 / 财务修改
    if (c.deposit !== undefined && !hasRole(u, 'wholesale_manager', 'finance')) {
      throw new DomainError('forbidden_field', '只有批发客户经理或财务可以修改保证金', 400);
    }
    return this.svc.updateCustomer(id, c);
  }
  // ---------- 商城账号（主账号 / 子账号） ----------
  @Roles('cs', 'wholesale_manager', 'finance') @Get('customers/:id/portal-users') async portalUsers(@Param('id', idParam) id: number) {
    await this.svc.visibleCustomer(id);
    return this.accounts.list(id);
  }
  @Roles('cs', 'wholesale_manager') @Post('customers/:id/portal-users') async createPortalUser(@Param('id', idParam) id: number, @CurrentUser() u: AuthUser,
    @Body(new ZodPipe(portalUserSchema.extend({ role: portalUserSchema.shape.role.optional() }))) b: z.infer<typeof portalUserSchema>) {
    await this.svc.visibleCustomer(id);
    return this.accounts.create(id, b, { type: 'admin', id: u.id });
  }
  @Roles('cs', 'wholesale_manager') @Patch('portal-users/:id') async updatePortalUser(@Param('id', idParam) id: number, @CurrentUser() u: AuthUser,
    @Body(new ZodPipe(portalUserSchema.partial())) b: Partial<z.infer<typeof portalUserSchema>>) {
    await this.svc.visibleCustomer(await this.accounts.customerOf(id));
    return this.accounts.update(id, b, { type: 'admin', id: u.id });
  }
  @Roles('cs', 'wholesale_manager') @Post('customers/:id/addresses') addAddress(@Param('id', idParam) id: number, @Body(new ZodPipe(addressSchema)) a: z.infer<typeof addressSchema>) {
    return this.svc.addAddress(id, a);
  }

  // ---------- 授信申请 ----------
  @Roles('wholesale_manager', 'finance') @Post('customers/:id/credit-requests') requestCredit(@Param('id', idParam) id: number,
    @Body(new ZodPipe(z.object({ requestedLimit: yen, reason: z.string().max(500).optional() }))) b: { requestedLimit: number; reason?: string }) {
    return this.credits.request(id, b.requestedLimit, b.reason);
  }
  @Roles('wholesale_manager', 'finance') @Get('credit-requests') creditRequests(@Query('status') status?: string, @Query('customerId') customerId?: string) {
    return this.credits.list({
      status: z.enum(['pending', 'approved', 'rejected', 'cancelled']).optional().parse(status || undefined),
      customerId: z.coerce.number().int().positive().optional().parse(customerId || undefined),
    });
  }
  @Roles('finance') @Post('credit-requests/:id/decide') decideCredit(@Param('id', idParam) id: number,
    @Body(new ZodPipe(z.object({ approve: z.boolean(), note: z.string().max(500).optional() }))) b: { approve: boolean; note?: string }) {
    return this.credits.decide(id, b.approve, b.note);
  }
  @Roles('wholesale_manager', 'finance') @Post('credit-requests/:id/cancel') cancelCredit(@Param('id', idParam) id: number) { return this.credits.cancel(id); }

  @Roles('purchase_lead') @Get('buyers') listBuyers(@Query('status') status?: string) { return this.svc.listBuyers(status); }
  @Roles('purchase_lead') @Get('buyers/:id') getBuyer(@Param('id', idParam) id: number) { return this.svc.getBuyer(id); }
  @Roles('purchase_lead') @Post('buyers') createBuyer(@Body(new ZodPipe(buyerSchema)) b: z.infer<typeof buyerSchema>) { return this.svc.createBuyer(b); }
  @Roles('purchase_lead') @Patch('buyers/:id') updateBuyer(@Param('id', idParam) id: number, @Body(new ZodPipe(buyerSchema.partial().extend({
    status: z.enum(['active', 'frozen', 'left']).optional(), creditScore: z.number().int().min(0).max(200).optional(),
  }))) b: Record<string, unknown>) { return this.svc.updateBuyer(id, b); }
}
