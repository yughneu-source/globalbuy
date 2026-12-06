import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { z } from 'zod';
import { AuthUser, BuyerApi, CurrentUser, Public, Roles } from '../../common/auth/decorators';
import { idParam, ZodPipe } from '../../common/zod.pipe';
import { AuthService } from './auth.service';

const role = z.enum(['super_admin', 'merchandiser', 'cs', 'wholesale_manager', 'purchase_lead', 'warehouse', 'finance']);

@Controller('auth')
export class AuthController {
  constructor(private readonly svc: AuthService) {}

  @Public() @Post('admin/login')
  login(@Body(new ZodPipe(z.object({ email: z.string().min(3), password: z.string().min(1) }))) b: { email: string; password: string }) {
    return this.svc.adminLogin(b.email, b.password);
  }

  @Public() @Post('buyer/code')
  code(@Body(new ZodPipe(z.object({ phone: z.string().min(6) }))) b: { phone: string }) { return this.svc.requestBuyerCode(b.phone); }

  @Public() @Post('buyer/login')
  buyerLogin(@Body(new ZodPipe(z.object({ phone: z.string().min(6), code: z.string().regex(/^\d{6}$/) }))) b: { phone: string; code: string }) {
    return this.svc.buyerLogin(b.phone, b.code);
  }

  @Public() @Post('customer/login')
  customerLogin(@Body(new ZodPipe(z.object({ email: z.string().min(3), password: z.string().min(1) }))) b: { email: string; password: string }) {
    return this.svc.customerLogin(b.email, b.password);
  }

  @Get('me') me(@CurrentUser() u: AuthUser) { return this.svc.me('admin', u.id); }
  @Post('logout-all') logoutAll(@CurrentUser() u: AuthUser) { return this.svc.logoutAll('admin', u.id); }
  @Post('password') password(@CurrentUser() u: AuthUser,
    @Body(new ZodPipe(z.object({ oldPassword: z.string().min(1), newPassword: z.string().min(1) }))) b: { oldPassword: string; newPassword: string }) {
    return this.svc.changePassword(u.id, b.oldPassword, b.newPassword);
  }
}

/** 买手端的"我的信息 / 退出全部设备"（使用买手令牌） */
@Controller('buyer')
@BuyerApi()
export class BuyerAuthController {
  constructor(private readonly svc: AuthService) {}
  @Get('me') me(@CurrentUser() u: AuthUser) { return this.svc.me('buyer', u.id); }
  @Post('logout-all') logoutAll(@CurrentUser() u: AuthUser) { return this.svc.logoutAll('buyer', u.id); }
}

@Controller('admin/users')
@Roles('super_admin')
export class AdminUsersController {
  constructor(private readonly svc: AuthService) {}
  @Get() list() { return this.svc.listAdmins(); }
  @Post() create(@Body(new ZodPipe(z.object({ name: z.string().min(1), email: z.string().email(), roles: z.array(role).min(1), password: z.string(), warehouseId: z.number().int().positive().nullable().optional() }))) b: { name: string; email: string; roles: z.infer<typeof role>[]; password: string; warehouseId?: number | null }) {
    return this.svc.createAdmin(b);
  }
  @Patch(':id') update(@Param('id', idParam) id: number, @CurrentUser() u: AuthUser,
    @Body(new ZodPipe(z.object({ name: z.string().min(1), roles: z.array(role).min(1), active: z.boolean(), password: z.string(), warehouseId: z.number().int().positive().nullable() }).partial())) b: { name?: string; roles?: z.infer<typeof role>[]; active?: boolean; password?: string; warehouseId?: number | null }) {
    return this.svc.updateAdmin(id, b, u.id);
  }
}
