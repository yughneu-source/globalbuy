import { CanActivate, ExecutionContext, ForbiddenException, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { eq } from 'drizzle-orm';
import { APP_CONFIG, AppConfig } from '../config';
import { DB } from '../db.module';
import { setContextUser } from '../request-context';
import { Db } from '../../db/client';
import { adminUsers, buyers, customers, portalUsers } from '../../db/schema';
import { AuthUser, BUYER_API, CUSTOMER_API, PORTAL_ROLES, PortalRole, IS_PUBLIC, ROLES } from './decorators';
import { verifyToken } from './jwt';
import { AdminRole } from './roles';

const unauthorized = (message = '请先登录') => new UnauthorizedException({ code: 'unauthorized', message });

/**
 * 全局守卫（默认拒绝）：
 *  - @Public 的接口放行
 *  - @BuyerApi 的接口只接受买手令牌，且买手需为 active
 *  - @CustomerApi 的接口只接受客户令牌，且客户的商城账号需为开通状态
 *  - 其余接口只接受员工令牌，按 @Roles 检查角色（super_admin 总是允许）
 *  - 每次请求都核对账号状态和 token_version，冻结 / 离职 / 退出全部设备后立即失效
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(DB) private readonly db: Db,
    @Inject(APP_CONFIG) private readonly cfg: AppConfig,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    const req = ctx.switchToHttp().getRequest();
    const header: string | undefined = req.headers.authorization;
    const token = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
    if (!token) throw unauthorized();
    const p = verifyToken(token, this.cfg.jwtSecret);
    if (!p) throw unauthorized('登录已过期，请重新登录');

    const buyerApi = this.reflector.getAllAndOverride<boolean>(BUYER_API, targets) ?? false;
    const customerApi = this.reflector.getAllAndOverride<boolean>(CUSTOMER_API, targets) ?? false;
    let user: AuthUser;
    if (customerApi) {
      if (p.typ !== 'portal') throw new ForbiddenException({ code: 'forbidden', message: '仅限商城客户使用' });
      const [r] = await this.db.select({ u: portalUsers, customerName: customers.name }).from(portalUsers)
        .innerJoin(customers, eq(customers.id, portalUsers.customerId)).where(eq(portalUsers.id, p.sub));
      if (!r || r.u.tokenVersion !== p.ver || !r.u.active) throw unauthorized('登录已失效，请重新登录');
      const allowed = this.reflector.getAllAndOverride<PortalRole[] | undefined>(PORTAL_ROLES, targets);
      if (allowed?.length && r.u.role !== 'owner' && !allowed.includes(r.u.role)) {
        throw new ForbiddenException({ code: 'portal_forbidden', message: '当前账号没有这个权限，请联系主账号' });
      }
      user = { type: 'customer', id: r.u.customerId, name: r.customerName, portalUser: { id: r.u.id, name: r.u.name, role: r.u.role } };
    } else if (buyerApi) {
      if (p.typ !== 'buyer') throw new ForbiddenException({ code: 'forbidden', message: '仅限买手使用' });
      const [b] = await this.db.select().from(buyers).where(eq(buyers.id, p.sub));
      if (!b || b.tokenVersion !== p.ver) throw unauthorized('登录已失效，请重新登录');
      if (b.status !== 'active') throw new ForbiddenException({ code: 'buyer_inactive', message: '买手账号已冻结或离职' });
      user = { type: 'buyer', id: b.id, name: b.name };
    } else {
      if (p.typ !== 'admin') throw new ForbiddenException({ code: 'forbidden', message: '无权访问后台接口' });
      const [a] = await this.db.select().from(adminUsers).where(eq(adminUsers.id, p.sub));
      if (!a || a.tokenVersion !== p.ver || !a.active) throw unauthorized('登录已失效，请重新登录');
      const roles = this.reflector.getAllAndOverride<AdminRole[] | undefined>(ROLES, targets);
      // @Roles() 不带参数：覆盖控制器上的角色限制，所有已登录员工可用
      if (roles?.length && !a.roles.includes('super_admin') && !a.roles.some((r) => roles.includes(r))) {
        throw new ForbiddenException({ code: 'forbidden', message: '当前角色无权执行此操作' });
      }
      user = { type: 'admin', id: a.id, roles: a.roles, name: a.name, warehouseId: a.warehouseId };
    }
    req.user = user;
    setContextUser(user);
    return true;
  }
}
