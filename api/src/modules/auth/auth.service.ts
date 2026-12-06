import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { and, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import { audit } from '../../common/audit';
import { signToken } from '../../common/auth/jwt';
import { hashSecret, normalizePhone, passwordProblem, sixDigitCode, verifySecret } from '../../common/auth/password';
import { AdminRole } from '../../common/auth/roles';
import { APP_CONFIG, AppConfig } from '../../common/config';
import { DB } from '../../common/db.module';
import { Db } from '../../db/client';
import { adminUsers, buyers, customers, loginCodes, portalUsers } from '../../db/schema';
import { conflict, DomainError, notFound } from '../../domain/errors';
import { SmsSender } from './sms';

const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;
const CODE_TTL_MINUTES = 5;
const CODE_RESEND_SECONDS = 60;
const CODE_MAX_ATTEMPTS = 5;

const bad = (message: string) => new UnauthorizedException({ code: 'login_failed', message });

type AdminRow = typeof adminUsers.$inferSelect;
/** 去重、排序；超级管理员已含全部权限，不和其他角色并存 */
const normRoles = (roles: AdminRole[]): AdminRole[] => (roles.includes('super_admin') ? ['super_admin'] : [...new Set(roles)].sort());

const publicAdmin = (a: AdminRow) => ({ id: a.id, name: a.name, email: a.email, roles: a.roles, warehouseId: a.warehouseId, active: a.active, lastLoginAt: a.lastLoginAt, createdAt: a.createdAt });

@Injectable()
export class AuthService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(APP_CONFIG) private readonly cfg: AppConfig,
    private readonly sms: SmsSender,
  ) {}

  // ---------- 员工 ----------

  async adminLogin(emailRaw: string, password: string) {
    const email = emailRaw.trim().toLowerCase();
    const [a] = await this.db.select().from(adminUsers).where(eq(adminUsers.email, email));
    // 账号不存在时也做一次哈希，避免通过响应时间判断邮箱是否存在
    if (!a) { await hashSecret(password); throw bad('邮箱或密码错误'); }
    if (!a.active) throw bad('账号已停用');
    if (a.lockedUntil && a.lockedUntil > new Date()) {
      throw bad(`连续输错次数过多，请 ${Math.ceil((a.lockedUntil.getTime() - Date.now()) / 60000)} 分钟后再试`);
    }
    if (!(await verifySecret(password, a.passwordHash))) {
      const failed = a.failedLogins + 1;
      const lock = failed >= MAX_FAILED_LOGINS;
      await this.db.update(adminUsers).set({
        failedLogins: lock ? 0 : failed,
        lockedUntil: lock ? new Date(Date.now() + LOCK_MINUTES * 60000) : a.lockedUntil,
      }).where(eq(adminUsers.id, a.id));
      if (lock) await audit(this.db, 'admin_user', a.id, 'locked', { reason: 'too_many_failed_logins' }, { type: 'system' });
      throw bad(lock ? `连续输错 ${MAX_FAILED_LOGINS} 次，账号锁定 ${LOCK_MINUTES} 分钟` : '邮箱或密码错误');
    }
    await this.db.update(adminUsers).set({ failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() }).where(eq(adminUsers.id, a.id));
    await audit(this.db, 'admin_user', a.id, 'login', undefined, { type: 'admin', id: a.id });
    return {
      token: signToken({ sub: a.id, typ: 'admin', ver: a.tokenVersion }, this.cfg.jwtSecret, this.cfg.adminTokenTtl),
      expiresIn: this.cfg.adminTokenTtl,
      user: publicAdmin(a),
    };
  }

  // ---------- 商城客户 ----------

  /** 商城账号登录（主账号 / 子账号）；令牌类型 portal，sub = 商城账号 id */
  async customerLogin(emailRaw: string, password: string) {
    const email = emailRaw.trim().toLowerCase();
    const [row] = await this.db.select({ u: portalUsers, c: customers }).from(portalUsers)
      .innerJoin(customers, eq(customers.id, portalUsers.customerId)).where(eq(portalUsers.email, email));
    if (!row) { await hashSecret(password); throw bad('邮箱或密码错误'); }
    const { u, c } = row;
    if (!u.active) throw bad('商城账号已停用，请联系主账号或客户经理');
    if (u.lockedUntil && u.lockedUntil > new Date()) {
      throw bad(`连续输错次数过多，请 ${Math.ceil((u.lockedUntil.getTime() - Date.now()) / 60000)} 分钟后再试`);
    }
    if (!(await verifySecret(password, u.passwordHash))) {
      const failed = u.failedLogins + 1;
      const lock = failed >= MAX_FAILED_LOGINS;
      await this.db.update(portalUsers).set({
        failedLogins: lock ? 0 : failed,
        lockedUntil: lock ? new Date(Date.now() + LOCK_MINUTES * 60000) : u.lockedUntil,
      }).where(eq(portalUsers.id, u.id));
      throw bad(lock ? `连续输错 ${MAX_FAILED_LOGINS} 次，账号锁定 ${LOCK_MINUTES} 分钟` : '邮箱或密码错误');
    }
    await this.db.update(portalUsers).set({ failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() }).where(eq(portalUsers.id, u.id));
    await audit(this.db, 'portal_user', u.id, 'login', { customerId: c.id }, { type: 'customer', id: c.id });
    return {
      token: signToken({ sub: u.id, typ: 'portal', ver: u.tokenVersion }, this.cfg.jwtSecret, this.cfg.customerTokenTtl),
      expiresIn: this.cfg.customerTokenTtl,
      customer: { id: c.id, name: c.name, companyName: c.companyName, type: c.type, level: c.level },
      user: { id: u.id, name: u.name, email: u.email, role: u.role },
    };
  }

  async customerChangePassword(portalUserId: number, oldPassword: string, newPassword: string) {
    const [u] = await this.db.select().from(portalUsers).where(eq(portalUsers.id, portalUserId));
    if (!u || !(await verifySecret(oldPassword, u.passwordHash))) throw new DomainError('wrong_password', '原密码错误');
    const problem = passwordProblem(newPassword);
    if (problem) throw new DomainError('weak_password', problem);
    const tokenVersion = u.tokenVersion + 1;
    await this.db.update(portalUsers).set({ passwordHash: await hashSecret(newPassword), tokenVersion }).where(eq(portalUsers.id, u.id));
    await audit(this.db, 'portal_user', u.id, 'password_changed', undefined, { type: 'customer', id: u.customerId });
    // 其他设备上的登录失效；当前设备换一个新令牌继续用
    return { ok: true, token: signToken({ sub: u.id, typ: 'portal', ver: tokenVersion }, this.cfg.jwtSecret, this.cfg.customerTokenTtl) };
  }

  async changePassword(adminId: number, oldPassword: string, newPassword: string) {
    const a = await this.getAdmin(adminId);
    if (!(await verifySecret(oldPassword, a.passwordHash))) throw new DomainError('wrong_password', '原密码错误');
    const problem = passwordProblem(newPassword);
    if (problem) throw new DomainError('weak_password', problem);
    // 改密码后其他设备上的登录全部失效
    await this.db.update(adminUsers).set({ passwordHash: await hashSecret(newPassword), tokenVersion: a.tokenVersion + 1 }).where(eq(adminUsers.id, a.id));
    await audit(this.db, 'admin_user', a.id, 'password_changed');
    return { ok: true, reloginRequired: true };
  }

  async logoutAll(type: 'admin' | 'buyer', id: number) {
    if (type === 'admin') await this.db.update(adminUsers).set({ tokenVersion: sql`${adminUsers.tokenVersion} + 1` }).where(eq(adminUsers.id, id));
    else await this.db.update(buyers).set({ tokenVersion: sql`${buyers.tokenVersion} + 1` }).where(eq(buyers.id, id));
    return { ok: true };
  }

  async me(type: 'admin' | 'buyer', id: number) {
    if (type === 'admin') return { type, ...publicAdmin(await this.getAdmin(id)) };
    const [b] = await this.db.select().from(buyers).where(eq(buyers.id, id));
    if (!b) throw notFound('买手', id);
    return { type, id: b.id, name: b.name, phone: b.phone, city: b.city, level: b.level, perOrderLimit: b.perOrderLimit, creditScore: b.creditScore };
  }

  // ---------- 员工账号管理（超级管理员） ----------

  listAdmins() {
    return this.db.select().from(adminUsers).orderBy(adminUsers.id).then((rows) => rows.map(publicAdmin));
  }

  async createAdmin(input: { name: string; email: string; roles: AdminRole[]; password: string; warehouseId?: number | null }) {
    const problem = passwordProblem(input.password);
    if (problem) throw new DomainError('weak_password', problem);
    const email = input.email.trim().toLowerCase();
    const [exists] = await this.db.select().from(adminUsers).where(eq(adminUsers.email, email));
    if (exists) throw conflict('email_taken', '该邮箱已有账号');
    const [a] = await this.db.insert(adminUsers).values({
      name: input.name, email, roles: normRoles(input.roles), passwordHash: await hashSecret(input.password),
      warehouseId: input.warehouseId ?? null,
    }).returning();
    await audit(this.db, 'admin_user', a.id, 'created', { email, roles: a.roles });
    return publicAdmin(a);
  }

  /** 改角色 / 停用 / 重置密码：都会让该员工的现有登录失效 */
  async updateAdmin(id: number, patch: { name?: string; roles?: AdminRole[]; active?: boolean; password?: string; warehouseId?: number | null }, actorId: number) {
    const a = await this.getAdmin(id);
    const roles = patch.roles ? normRoles(patch.roles) : undefined;
    const rolesChanged = !!roles && roles.join() !== [...a.roles].sort().join();
    if (id === actorId && (patch.active === false || rolesChanged)) {
      throw new DomainError('cannot_change_self', '不能停用自己或修改自己的角色');
    }
    const set: Partial<typeof adminUsers.$inferInsert> = {};
    if (patch.name) set.name = patch.name;
    if (roles) set.roles = roles;
    if (patch.active !== undefined) set.active = patch.active;
    if (patch.warehouseId !== undefined) set.warehouseId = patch.warehouseId;
    if (patch.password) {
      const problem = passwordProblem(patch.password);
      if (problem) throw new DomainError('weak_password', problem);
      set.passwordHash = await hashSecret(patch.password);
      set.failedLogins = 0; set.lockedUntil = null;
    }
    if (rolesChanged || patch.active !== undefined || patch.password) set.tokenVersion = a.tokenVersion + 1;
    const [row] = await this.db.update(adminUsers).set(set).where(eq(adminUsers.id, id)).returning();
    await audit(this.db, 'admin_user', id, 'updated', { ...patch, password: patch.password ? '***' : undefined });
    return publicAdmin(row);
  }

  private async getAdmin(id: number) {
    const [a] = await this.db.select().from(adminUsers).where(eq(adminUsers.id, id));
    if (!a) throw notFound('员工', id);
    return a;
  }

  // ---------- 买手：手机号 + 验证码 ----------

  /** 发验证码。手机号未登记为买手时也返回成功，避免被用来探测谁是买手 */
  async requestBuyerCode(phoneRaw: string) {
    const phone = normalizePhone(phoneRaw);
    if (phone.replace('+', '').length < 9) throw new DomainError('invalid_phone', '手机号格式不正确');
    const [recent] = await this.db.select().from(loginCodes).where(eq(loginCodes.phone, phone)).orderBy(desc(loginCodes.createdAt)).limit(1);
    if (recent && Date.now() - recent.createdAt.getTime() < CODE_RESEND_SECONDS * 1000) {
      throw new DomainError('too_frequent', `请 ${CODE_RESEND_SECONDS} 秒后再获取验证码`);
    }
    const [b] = await this.db.select().from(buyers).where(eq(buyers.phone, phone));
    const result: { sent: true; devCode?: string } = { sent: true };
    if (!b || b.status !== 'active') {
      // 仍记录一条（不可用的）验证码，使重发频率限制对任何号码都一致
      await this.db.insert(loginCodes).values({ phone, codeHash: 'none', expiresAt: new Date(), consumedAt: new Date() });
      return result;
    }
    const code = sixDigitCode();
    await this.db.insert(loginCodes).values({ phone, codeHash: await hashSecret(code), expiresAt: new Date(Date.now() + CODE_TTL_MINUTES * 60000) });
    await this.sms.send(phone, `【GlobalBuy】验证码 ${code}，${CODE_TTL_MINUTES} 分钟内有效。请勿告诉他人。`);
    if (this.cfg.smsDevEcho) result.devCode = code;
    return result;
  }

  async buyerLogin(phoneRaw: string, code: string) {
    const phone = normalizePhone(phoneRaw);
    const [c] = await this.db.select().from(loginCodes)
      .where(and(eq(loginCodes.phone, phone), isNull(loginCodes.consumedAt), gt(loginCodes.expiresAt, new Date())))
      .orderBy(desc(loginCodes.createdAt)).limit(1);
    if (!c || c.attempts >= CODE_MAX_ATTEMPTS) throw bad('验证码错误或已过期，请重新获取');
    if (!(await verifySecret(code, c.codeHash))) {
      await this.db.update(loginCodes).set({ attempts: c.attempts + 1 }).where(eq(loginCodes.id, c.id));
      throw bad('验证码错误或已过期，请重新获取');
    }
    const [b] = await this.db.select().from(buyers).where(eq(buyers.phone, phone));
    if (!b || b.status !== 'active') throw bad('买手账号不可用');
    await this.db.update(loginCodes).set({ consumedAt: new Date() }).where(eq(loginCodes.id, c.id));
    await audit(this.db, 'buyer', b.id, 'login', undefined, { type: 'buyer', id: b.id });
    return {
      token: signToken({ sub: b.id, typ: 'buyer', ver: b.tokenVersion }, this.cfg.jwtSecret, this.cfg.buyerTokenTtl),
      expiresIn: this.cfg.buyerTokenTtl,
      buyer: { id: b.id, name: b.name, level: b.level, city: b.city },
    };
  }
}
