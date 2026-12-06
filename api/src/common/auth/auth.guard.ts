import { CanActivate, ExecutionContext, ForbiddenException, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { eq } from 'drizzle-orm';
import { APP_CONFIG, AppConfig } from '../config';
import { DB } from '../db.module';
import { setContextUser } from '../request-context';
import { Db } from '../../db/client';
import { adminUsers, buyers } from '../../db/schema';
import { AuthUser, BUYER_API, IS_PUBLIC, ROLES } from './decorators';
import { verifyToken } from './jwt';
import { AdminRole } from './roles';

const unauthorized = (message = '请先登录') => new UnauthorizedException({ code: 'unauthorized', message });

/**
 * 全局守卫（默认拒绝）：
 *  - @Public 的接口放行
 *  - @BuyerApi 的接口只接受买手令牌，且买手需为 active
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
    let user: AuthUser;
    if (buyerApi) {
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
      if (roles?.length && a.role !== 'super_admin' && !roles.includes(a.role)) {
        throw new ForbiddenException({ code: 'forbidden', message: '当前角色无权执行此操作' });
      }
      user = { type: 'admin', id: a.id, role: a.role, name: a.name };
    }
    req.user = user;
    setContextUser(user);
    return true;
  }
}
