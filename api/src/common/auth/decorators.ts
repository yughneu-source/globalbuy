import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import { AdminRole } from './roles';

export const IS_PUBLIC = 'auth:public';
export const ROLES = 'auth:roles';
export const BUYER_API = 'auth:buyer';
export const CUSTOMER_API = 'auth:customer';
export const PORTAL_ROLES = 'auth:portal-roles';

/** 不需要登录 */
export const Public = () => SetMetadata(IS_PUBLIC, true);
/** 允许的员工角色（超级管理员总是允许）；不加则任何已登录员工都可访问 */
export const Roles = (...roles: AdminRole[]) => SetMetadata(ROLES, roles);
/** 买手端接口：只接受买手令牌 */
export const BuyerApi = () => SetMetadata(BUYER_API, true);

/** 商城接口：只接受客户令牌（已开通商城账号的客户） */
export const CustomerApi = () => SetMetadata(CUSTOMER_API, true);
/** 商城接口允许的账号角色（主账号总是允许）；不加则所有商城账号都可访问 */
export const PortalRoles = (...roles: PortalRole[]) => SetMetadata(PORTAL_ROLES, roles);
export type PortalRole = 'owner' | 'orderer' | 'finance';

/** 商城请求时 id 是客户 id，portalUser 是登录的商城账号 */
export interface AuthUser {
  type: 'admin' | 'buyer' | 'customer'; id: number; roles?: AdminRole[]; name: string;
  warehouseId?: number | null; // 员工所属仓库（仓库员工只能操作自己的仓）
  portalUser?: { id: number; name: string; role: PortalRole };
}

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthUser => ctx.switchToHttp().getRequest().user);
export const BuyerId = createParamDecorator((_: unknown, ctx: ExecutionContext): number => ctx.switchToHttp().getRequest().user.id);
export const PortalUser = createParamDecorator((_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest().user.portalUser as NonNullable<AuthUser['portalUser']>);
export const CustomerId = createParamDecorator((_: unknown, ctx: ExecutionContext): number => ctx.switchToHttp().getRequest().user.id);
