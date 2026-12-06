import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DB } from '../../common/db.module';
import { withLevelDefaults } from '../../domain/buyer-level';
import { audit } from '../../common/audit';
import { Db, DbOrTx } from '../../db/client';
import { adminUsers, buyers, customerAddresses, customers, orders } from '../../db/schema';
import { conflict, DomainError, notFound } from '../../domain/errors';
import { hashSecret, normalizePhone, passwordProblem } from '../../common/auth/password';
import { assertCustomerVisible, customerScope, scopedOwnerId } from '../../common/auth/scope';
import { contextUser } from '../../common/request-context';

type CustomerRow = typeof customers.$inferSelect;
/** 对外返回的客户资料：去掉密码哈希等登录内部字段 */
export const publicCustomer = ({ portalPasswordHash, portalFailedLogins: _f, portalLockedUntil: _l, tokenVersion: _v, ...c }: CustomerRow) =>
  ({ ...c, portalEnabled: Boolean(c.portalEmail && portalPasswordHash && c.portalActive) });

@Injectable()
export class PartiesService {
  constructor(@Inject(DB) private readonly db: Db) {}

  // ---------- 客户 ----------
  /**
   * 客户列表。客服 / 批发客户经理只看到自己负责的和公共池的客户（见 common/auth/scope.ts）。
   * owner: 'mine' 只看我负责的，'pool' 只看公共池
   */
  async listCustomers(type?: 'retail' | 'wholesale' | 'overseas', owner?: 'mine' | 'pool') {
    const me = contextUser()?.id ?? 0;
    const rows = await this.db.select({ c: customers, ownerName: adminUsers.name }).from(customers)
      .leftJoin(adminUsers, eq(adminUsers.id, customers.ownerId))
      .where(and(
        type ? eq(customers.type, type) : undefined,
        customerScope(customers.ownerId),
        owner === 'mine' ? eq(customers.ownerId, me) : owner === 'pool' ? isNull(customers.ownerId) : undefined,
      ))
      .orderBy(desc(customers.id)).limit(500);
    return rows.map((r) => ({ ...publicCustomer(r.c), ownerName: r.ownerName }));
  }

  /** 取客户并检查当前员工是否可见 */
  async visibleCustomer(id: number, db: DbOrTx = this.db) {
    const [c] = await db.select().from(customers).where(eq(customers.id, id));
    if (!c) throw notFound('客户', id);
    assertCustomerVisible(c);
    return c;
  }

  async getCustomer(id: number, db: DbOrTx = this.db) {
    const c = await this.visibleCustomer(id, db);
    const addresses = await db.select().from(customerAddresses).where(eq(customerAddresses.customerId, id));
    const [owner] = c.ownerId ? await db.select({ name: adminUsers.name }).from(adminUsers).where(eq(adminUsers.id, c.ownerId)) : [];
    return { ...publicCustomer(c), ownerName: owner?.name ?? null, addresses };
  }

  /** 客服 / 客户经理新建的客户默认由自己负责 */
  async createCustomer(c: typeof customers.$inferInsert) {
    if (c.ownerId) await this.assertStaff(c.ownerId);
    const ownerId = c.ownerId ?? scopedOwnerId() ?? null;
    const [row] = await this.db.insert(customers).values({ ...c, ownerId }).returning();
    return publicCustomer(row);
  }

  async updateCustomer(id: number, patch: Partial<typeof customers.$inferInsert>) {
    const before = await this.visibleCustomer(id);
    const scoped = scopedOwnerId();
    if (scoped && patch.ownerId !== undefined && patch.ownerId !== before.ownerId && patch.ownerId !== scoped) {
      throw new DomainError('forbidden_field', '只能把客户分给自己（认领），转给其他同事请找主管', 403);
    }
    if (patch.ownerId) await this.assertStaff(patch.ownerId);
    const [row] = await this.db.update(customers).set(patch).where(eq(customers.id, id)).returning();
    if (patch.creditLimit !== undefined || patch.deposit !== undefined) await audit(this.db, 'customer', id, 'credit_changed', patch);
    if (patch.ownerId !== undefined && patch.ownerId !== before.ownerId) {
      await audit(this.db, 'customer', id, 'owner_changed', { from: before.ownerId, to: patch.ownerId });
    }
    return publicCustomer(row);
  }

  /** 从公共池认领客户 */
  async claimCustomer(id: number) {
    const c = await this.visibleCustomer(id);
    const me = contextUser()?.id;
    if (!me) throw new DomainError('forbidden', '请先登录', 401);
    if (c.ownerId && c.ownerId !== me) throw conflict('already_owned', '该客户已有负责人');
    return this.updateCustomer(id, { ownerId: me });
  }

  private async assertStaff(id: number) {
    const [a] = await this.db.select().from(adminUsers).where(eq(adminUsers.id, id));
    if (!a || !a.active) throw new DomainError('bad_owner', '负责人必须是在职员工');
    if (!a.roles.some((r) => ['cs', 'wholesale_manager', 'super_admin'].includes(r))) {
      throw new DomainError('bad_owner', '负责人需要是客服或批发客户经理');
    }
  }

  /**
   * 开通 / 修改商城账号：登录邮箱 + 初始密码（由客户经理告知客户，客户登录后可自行修改）。
   * 改密码或停用后，该客户已有的登录全部失效。
   */
  async setPortalAccount(id: number, input: { email?: string; password?: string; active?: boolean }) {
    const c = await this.visibleCustomer(id);
    const set: Partial<typeof customers.$inferInsert> = {};
    const email = input.email?.trim().toLowerCase();
    if (email && email !== c.portalEmail) {
      const [dup] = await this.db.select({ id: customers.id }).from(customers).where(eq(customers.portalEmail, email));
      if (dup) throw conflict('email_taken', '该邮箱已被其他客户用作商城账号');
      set.portalEmail = email;
    }
    if (input.password) {
      const problem = passwordProblem(input.password);
      if (problem) throw new DomainError('weak_password', problem);
      set.portalPasswordHash = await hashSecret(input.password);
      set.portalFailedLogins = 0;
      set.portalLockedUntil = null;
    }
    if (input.active !== undefined) set.portalActive = input.active;
    if (!(set.portalEmail ?? c.portalEmail)) throw new DomainError('portal_email_required', '请填写登录邮箱');
    if (!(set.portalPasswordHash ?? c.portalPasswordHash)) throw new DomainError('portal_password_required', '首次开通需要设置初始密码');
    if (input.password || input.active === false) set.tokenVersion = c.tokenVersion + 1;
    const [row] = Object.keys(set).length ? await this.db.update(customers).set(set).where(eq(customers.id, id)).returning() : [c];
    await audit(this.db, 'customer', id, 'portal_account_changed', { email: row.portalEmail, active: row.portalActive, passwordReset: Boolean(input.password) });
    return publicCustomer(row);
  }

  async addAddress(customerId: number, a: Omit<typeof customerAddresses.$inferInsert, 'customerId'>) {
    await this.visibleCustomer(customerId);
    const [row] = await this.db.insert(customerAddresses).values({ ...a, customerId }).returning();
    return row;
  }

  /** 授信占用：授信订单中未付清的商品金额（邮费另计，不占用） */
  async creditUsage(customerId: number, db: DbOrTx = this.db) {
    const c = await this.visibleCustomer(customerId, db);
    const [row] = await db.select({
      used: sql<string>`coalesce(sum(${orders.goodsAmount} - ${orders.paidJpy}), 0)`,
    }).from(orders).where(and(
      eq(orders.customerId, customerId), eq(orders.payMode, 'credit'),
      inArray(orders.status, ['paid', 'purchasing', 'purchased', 'inbound', 'shipped', 'delivered', 'completed']),
      sql`${orders.goodsAmount} > ${orders.paidJpy}`,
    ));
    const used = Number(row.used);
    return { creditLimit: c.creditLimit, used, available: c.creditLimit - used };
  }

  // ---------- 买手 ----------
  listBuyers(status?: string) {
    return this.db.select().from(buyers).where(status ? eq(buyers.status, status) : undefined).orderBy(desc(buyers.id));
  }

  async getBuyer(id: number, db: DbOrTx = this.db) {
    const [b] = await db.select().from(buyers).where(eq(buyers.id, id));
    if (!b) throw notFound('买手', id);
    return b;
  }

  async createBuyer(b: typeof buyers.$inferInsert) {
    const phone = normalizePhone(b.phone);
    const [dup] = await this.db.select().from(buyers).where(eq(buyers.phone, phone));
    if (dup) throw conflict('phone_taken', '该手机号已登记为买手');
    const [row] = await this.db.insert(buyers).values(withLevelDefaults({ ...b, phone, level: b.level ?? 1 })).returning();
    return row;
  }

  async updateBuyer(id: number, patch: Partial<typeof buyers.$inferInsert>) {
    if (patch.phone) patch = { ...patch, phone: normalizePhone(patch.phone) };
    patch = withLevelDefaults(patch); // 调整等级时，没指定的额度 / 佣金按新等级默认值
    const [row] = await this.db.update(buyers).set(patch).where(eq(buyers.id, id)).returning();
    if (!row) throw notFound('买手', id);
    await audit(this.db, 'buyer', id, 'updated', patch);
    return row;
  }
}

