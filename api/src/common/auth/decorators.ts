import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import { AdminRole } from './roles';

export const IS_PUBLIC = 'auth:public';
export const ROLES = 'auth:roles';
export const BUYER_API = 'auth:buyer';

/** 不需要登录 */
export const Public = () => SetMetadata(IS_PUBLIC, true);
/** 允许的员工角色（超级管理员总是允许）；不加则任何已登录员工都可访问 */
export const Roles = (...roles: AdminRole[]) => SetMetadata(ROLES, roles);
/** 买手端接口：只接受买手令牌 */
export const BuyerApi = () => SetMetadata(BUYER_API, true);

export interface AuthUser { type: 'admin' | 'buyer'; id: number; role?: AdminRole; name: string }

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthUser => ctx.switchToHttp().getRequest().user);
export const BuyerId = createParamDecorator((_: unknown, ctx: ExecutionContext): number => ctx.switchToHttp().getRequest().user.id);
