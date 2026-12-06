import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { DB } from '../../common/db.module';
import { audit } from '../../common/audit';
import { Db, DbOrTx } from '../../db/client';
import { buyers, customerAddresses, customers, orders } from '../../db/schema';
import { conflict, DomainError, notFound } from '../../domain/errors';
import { hashSecret, normalizePhone, passwordProblem } from '../../common/auth/password';

type CustomerRow = typeof customers.$inferSelect;
/** 对外返回的客户资料：去掉密码哈希等登录内部字段 */
export const publicCustomer = ({ portalPasswordHash, portalFailedLogins: _f, portalLockedUntil: _l, tokenVersion: _v, ...c }: CustomerRow) =>
  ({ ...c, portalEnabled: Boolean(c.portalEmail && portalPasswordHash && c.portalActive) });

@Injectable()
export class PartiesService {
  constructor(@Inject(DB) private readonly db: Db) {}

  // ---------- 客户 ----------
  listCustomers(type?: 'retail' | 'wholesale' | 'overseas') {
    return this.db.select().from(customers).where(type ? eq(customers.type, type) : undefined).orderBy(desc(customers.id)).limit(500)
      .then((rows) => rows.map(publicCustomer));
  }

  async getCustomer(id: number, db: DbOrTx = this.db) {
    const [c] = await db.select().from(customers).where(eq(customers.id, id));
    if (!c) throw notFound('客户', id);
    const addresses = await db.select().from(customerAddresses).where(eq(customerAddresses.customerId, id));
    return { ...publicCustomer(c), addresses };
  }

  async createCustomer(c: typeof customers.$inferInsert) {
    const [row] = await this.db.insert(customers).values(c).returning();
    return publicCustomer(row);
  }

  async updateCustomer(id: number, patch: Partial<typeof customers.$inferInsert>) {
    const [row] = await this.db.update(customers).set(patch).where(eq(customers.id, id)).returning();
    if (!row) throw notFound('客户', id);
    if (patch.creditLimit !== undefined || patch.deposit !== undefined) await audit(this.db, 'customer', id, 'credit_changed', patch);
    return publicCustomer(row);
  }

  /**
   * 开通 / 修改商城账号：登录邮箱 + 初始密码（由客户经理告知客户，客户登录后可自行修改）。
   * 改密码或停用后，该客户已有的登录全部失效。
   */
  async setPortalAccount(id: number, input: { email?: string; password?: string; active?: boolean }) {
    const [c] = await this.db.select().from(customers).where(eq(customers.id, id));
    if (!c) throw notFound('客户', id);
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
    await this.getCustomer(customerId);
    const [row] = await this.db.insert(customerAddresses).values({ ...a, customerId }).returning();
    return row;
  }

  /** 授信占用：授信订单中未付清的商品金额（邮费另计，不占用） */
  async creditUsage(customerId: number, db: DbOrTx = this.db) {
    const [c] = await db.select().from(customers).where(eq(customers.id, customerId));
    if (!c) throw notFound('客户', customerId);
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
    const [row] = await this.db.insert(buyers).values({ ...b, phone }).returning();
    return row;
  }

  async updateBuyer(id: number, patch: Partial<typeof buyers.$inferInsert>) {
    if (patch.phone) patch = { ...patch, phone: normalizePhone(patch.phone) };
    const [row] = await this.db.update(buyers).set(patch).where(eq(buyers.id, id)).returning();
    if (!row) throw notFound('买手', id);
    await audit(this.db, 'buyer', id, 'updated', patch);
    return row;
  }
}

