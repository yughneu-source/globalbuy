import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { CustomerApi, CustomerId, PortalRoles, PortalUser } from '../../common/auth/decorators';
import { portalUserSchema, PortalUsersService } from '../parties/portal-users.service';
import { idParam, ZodPipe } from '../../common/zod.pipe';
import { PRODUCT_TAGS } from '../../domain/import';
import { AuthService } from '../auth/auth.service';
import { ShopService } from './shop.service';

const route = z.enum(['jp_direct', 'cbec', 'hk_transit']);
const payMode = z.enum(['full', 'credit']);
const url = z.string().regex(/^https?:\/\//i, '链接需以 http(s):// 开头').max(500);
const orderSchema = z.object({
  items: z.array(z.object({ skuId: z.number().int().positive(), qty: z.number().int().min(1).max(99) })).min(1).max(100),
  addressId: z.number().int().positive().optional(), route: route.optional(), payMode: payMode.optional(), remark: z.string().max(500).optional(),
});
const demandSchema = z.object({
  description: z.string().trim().min(1).max(1000), brandId: z.number().int().positive().optional(),
  images: z.array(url).max(9).optional(), links: z.array(url).max(9).optional(),
  qty: z.number().int().min(1).max(999).optional(), maxPrice: z.number().int().positive().optional(),
});
const addressSchema = z.object({
  country: z.string().length(2), recipient: z.string().trim().min(1).max(60), phone: z.string().trim().min(1).max(40),
  address: z.string().trim().min(1).max(300), isDefault: z.boolean().optional(),
});
const listQuery = z.object({
  brandId: z.coerce.number().int().positive(), categoryId: z.coerce.number().int().positive(), tag: z.enum(PRODUCT_TAGS),
  q: z.string().trim().max(60), minPrice: z.coerce.number().int().positive(), maxPrice: z.coerce.number().int().positive(),
  sort: z.enum(['new', 'price_asc', 'price_desc']), page: z.coerce.number().int().positive(), pageSize: z.coerce.number().int().positive(),
}).partial();
type PU = { id: number; name: string; role: 'owner' | 'orderer' | 'finance' };
const orderStatus = z.enum(['quoting', 'pending_payment', 'paid', 'purchasing', 'purchased', 'inbound', 'shipped', 'delivered', 'completed', 'cancelled']);

/** 同行商城接口：全部需要客户令牌；数据一律限定为当前登录客户自己的 */
@Controller('shop')
@CustomerApi()
export class ShopController {
  constructor(private readonly svc: ShopService, private readonly auth: AuthService, private readonly accounts: PortalUsersService) {}

  @Get('me') me(@CustomerId() cid: number, @PortalUser() pu: PU) { return this.svc.me(cid, pu); }
  @Post('password') password(@PortalUser() pu: PU,
    @Body(new ZodPipe(z.object({ oldPassword: z.string().min(1), newPassword: z.string().min(1) }))) b: { oldPassword: string; newPassword: string }) {
    return this.auth.customerChangePassword(pu.id, b.oldPassword, b.newPassword);
  }
  @PortalRoles('orderer') @Post('addresses') addAddress(@CustomerId() cid: number, @Body(new ZodPipe(addressSchema)) a: z.infer<typeof addressSchema>) { return this.svc.addAddress(cid, a); }

  @Get('home') home(@CustomerId() cid: number) { return this.svc.home(cid); }
  @Get('categories') categories() { return this.svc.categories(); }
  @Get('brands') brands(@CustomerId() cid: number) { return this.svc.brands(cid); }
  @Get('products') products(@CustomerId() cid: number, @Query() q: Record<string, string>) {
    const clean = Object.fromEntries(Object.entries(q).filter(([, v]) => v !== ''));
    return this.svc.listProducts(cid, new ZodPipe(listQuery).transform(clean));
  }
  @Get('products/:id') product(@CustomerId() cid: number, @Param('id', idParam) id: number) { return this.svc.getProduct(cid, id); }

  @PortalRoles('orderer') @Post('orders') createOrder(@CustomerId() cid: number, @PortalUser() pu: PU, @Body(new ZodPipe(orderSchema)) o: z.infer<typeof orderSchema>) {
    return this.svc.createOrder(cid, o, pu.id);
  }
  @Get('orders') orders(@CustomerId() cid: number, @Query('status') status?: string) { return this.svc.listOrders(cid, orderStatus.optional().parse(status || undefined)); }
  @Get('orders/:id') order(@CustomerId() cid: number, @Param('id', idParam) id: number) { return this.svc.getOrder(cid, id); }
  @PortalRoles('orderer') @Post('orders/:id/cancel') cancel(@CustomerId() cid: number, @Param('id', idParam) id: number) { return this.svc.cancelOrder(cid, id); }

  @PortalRoles('finance') @Get('statements') statements(@CustomerId() cid: number) { return this.svc.listStatements(cid); }
  @PortalRoles('finance') @Get('statements/:id') statement(@CustomerId() cid: number, @Param('id', idParam) id: number) { return this.svc.getStatement(cid, id); }

  @PortalRoles('orderer') @Post('demands') createDemand(@CustomerId() cid: number, @Body(new ZodPipe(demandSchema)) d: z.infer<typeof demandSchema>) { return this.svc.createDemand(cid, d); }
  @PortalRoles('orderer') @Get('demands') demands(@CustomerId() cid: number) { return this.svc.listDemands(cid); }
  @PortalRoles('orderer') @Post('demands/:id/accept') accept(@CustomerId() cid: number, @Param('id', idParam) id: number,
    @Body(new ZodPipe(z.object({ addressId: z.number().int().positive().optional(), route: route.optional(), payMode: payMode.optional() }))) b: { addressId?: number; route?: z.infer<typeof route>; payMode?: 'full' | 'credit' }) {
    return this.svc.acceptDemand(cid, id, b);
  }

  // ---------- 子账号（仅主账号） ----------
  @PortalRoles('owner') @Get('users') users(@CustomerId() cid: number) { return this.accounts.list(cid); }
  @PortalRoles('owner') @Post('users') createUser(@CustomerId() cid: number, @Body(new ZodPipe(portalUserSchema)) b: z.infer<typeof portalUserSchema>) {
    return this.accounts.create(cid, b, { type: 'customer', id: cid });
  }
  @PortalRoles('owner') @Patch('users/:id') updateUser(@CustomerId() cid: number, @PortalUser() pu: PU, @Param('id', idParam) id: number,
    @Body(new ZodPipe(portalUserSchema.partial())) b: Partial<z.infer<typeof portalUserSchema>>) {
    return this.accounts.update(id, b, { type: 'customer', id: cid }, { customerId: cid, selfId: pu.id });
  }
}
