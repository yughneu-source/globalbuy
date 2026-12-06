import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, ne } from 'drizzle-orm';
import { audit } from '../../common/audit';
import { hashSecret, passwordProblem } from '../../common/auth/password';
import { DB } from '../../common/db.module';
import { Db } from '../../db/client';
import { portalUsers } from '../../db/schema';
import { conflict, DomainError, notFound } from '../../domain/errors';

import { z } from 'zod';

/** 商城账号：主账号 owner / 下单员 orderer / 财务 finance */
export const portalUserSchema = z.object({
  name: z.string().trim().min(1).max(60), email: z.string().email(), role: z.enum(['owner', 'orderer', 'finance']),
  password: z.string().min(1), active: z.boolean().optional(),
});
export type PortalRole = typeof portalUsers.$inferSelect['role'];
type Row = typeof portalUsers.$inferSelect;

/** 对外返回：去掉密码哈希、登录失败计数等内部字段 */
export const publicPortalUser = ({ passwordHash: _p, failedLogins: _f, tokenVersion: _v, ...u }: Row) => u;

export interface PortalUserInput { name?: string; email?: string; role?: PortalRole; password?: string; active?: boolean }

/**
 * 商城账号（主账号 / 下单员 / 财务）。后台客服、客户经理开通，客户主账号也可以自己管理子账号。
 * 改密码、改角色、停用后，该账号已有的登录全部失效。每个客户至少保留一个启用的主账号。
 */
@Injectable()
export class PortalUsersService {
  constructor(@Inject(DB) private readonly db: Db) {}

  async list(customerId: number) {
    const rows = await this.db.select().from(portalUsers).where(eq(portalUsers.customerId, customerId)).orderBy(asc(portalUsers.id));
    return rows.map(publicPortalUser);
  }

  async customerOf(id: number) {
    const [u] = await this.db.select({ customerId: portalUsers.customerId }).from(portalUsers).where(eq(portalUsers.id, id));
    if (!u) throw notFound('商城账号', id);
    return u.customerId;
  }

  async create(customerId: number, input: PortalUserInput, actor: { type: string; id: number }) {
    const email = input.email?.trim().toLowerCase();
    if (!email) throw new DomainError('portal_email_required', '请填写登录邮箱');
    if (!input.name?.trim()) throw new DomainError('portal_name_required', '请填写使用人姓名');
    if (!input.password) throw new DomainError('portal_password_required', '请设置初始密码');
    const problem = passwordProblem(input.password);
    if (problem) throw new DomainError('weak_password', problem);
    await this.assertEmailFree(email);
    // 第一个账号默认是主账号
    const [first] = await this.db.select({ id: portalUsers.id }).from(portalUsers).where(eq(portalUsers.customerId, customerId)).limit(1);
    const [row] = await this.db.insert(portalUsers).values({
      customerId, name: input.name.trim(), email, passwordHash: await hashSecret(input.password),
      role: input.role ?? (first ? 'orderer' : 'owner'), active: input.active ?? true,
    }).returning();
    await audit(this.db, 'portal_user', row.id, 'created', { customerId, email, role: row.role }, actor);
    return publicPortalUser(row);
  }

  /** customerId 传入时限定只能改该客户的账号（商城主账号管理子账号用）；selfId 为操作人自己的账号 */
  async update(id: number, input: PortalUserInput, actor: { type: string; id: number }, opts: { customerId?: number; selfId?: number } = {}) {
    const [u] = await this.db.select().from(portalUsers).where(eq(portalUsers.id, id));
    if (!u || (opts.customerId && u.customerId !== opts.customerId)) throw notFound('商城账号', id);
    if (opts.selfId === id && ((input.role && input.role !== u.role) || input.active === false)) {
      throw new DomainError('portal_self', '不能修改自己的角色或停用自己');
    }
    const set: Partial<typeof portalUsers.$inferInsert> = {};
    if (input.name?.trim()) set.name = input.name.trim();
    const email = input.email?.trim().toLowerCase();
    if (email && email !== u.email) { await this.assertEmailFree(email); set.email = email; }
    if (input.role) set.role = input.role;
    if (input.active !== undefined) set.active = input.active;
    if (input.password) {
      const problem = passwordProblem(input.password);
      if (problem) throw new DomainError('weak_password', problem);
      set.passwordHash = await hashSecret(input.password);
      set.failedLogins = 0;
      set.lockedUntil = null;
    }
    if (set.passwordHash || set.active === false || (set.role && set.role !== u.role) || set.email) set.tokenVersion = u.tokenVersion + 1;
    // 不能把最后一个启用的主账号降级或停用
    if (u.role === 'owner' && u.active && ((set.role && set.role !== 'owner') || set.active === false)) {
      const [other] = await this.db.select({ id: portalUsers.id }).from(portalUsers).where(and(
        eq(portalUsers.customerId, u.customerId), eq(portalUsers.role, 'owner'), eq(portalUsers.active, true), ne(portalUsers.id, id),
      )).limit(1);
      if (!other) throw new DomainError('last_owner', '至少要保留一个启用的主账号');
    }
    if (!Object.keys(set).length) return publicPortalUser(u);
    const [row] = await this.db.update(portalUsers).set(set).where(eq(portalUsers.id, id)).returning();
    await audit(this.db, 'portal_user', id, 'updated', {
      name: set.name, email: set.email, role: set.role, active: set.active, passwordReset: Boolean(input.password),
    }, actor);
    return publicPortalUser(row);
  }

  private async assertEmailFree(email: string) {
    const [dup] = await this.db.select({ id: portalUsers.id }).from(portalUsers).where(eq(portalUsers.email, email));
    if (dup) throw conflict('email_taken', '该邮箱已被用作商城账号');
  }
}
