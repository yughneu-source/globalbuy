import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { DB } from '../../common/db.module';
import { audit } from '../../common/audit';
import { Db, DbOrTx } from '../../db/client';
import { buyers, customerAddresses, customers, orders } from '../../db/schema';
import { conflict, notFound } from '../../domain/errors';
import { normalizePhone } from '../../common/auth/password';

@Injectable()
export class PartiesService {
  constructor(@Inject(DB) private readonly db: Db) {}

  // ---------- 客户 ----------
  listCustomers(type?: 'retail' | 'wholesale' | 'overseas') {
    return this.db.select().from(customers).where(type ? eq(customers.type, type) : undefined).orderBy(desc(customers.id)).limit(500);
  }

  async getCustomer(id: number, db: DbOrTx = this.db) {
    const [c] = await db.select().from(customers).where(eq(customers.id, id));
    if (!c) throw notFound('客户', id);
    const addresses = await db.select().from(customerAddresses).where(eq(customerAddresses.customerId, id));
    return { ...c, addresses };
  }

  async createCustomer(c: typeof customers.$inferInsert) {
    const [row] = await this.db.insert(customers).values(c).returning();
    return row;
  }

  async updateCustomer(id: number, patch: Partial<typeof customers.$inferInsert>) {
    const [row] = await this.db.update(customers).set(patch).where(eq(customers.id, id)).returning();
    if (!row) throw notFound('客户', id);
    if (patch.creditLimit !== undefined || patch.deposit !== undefined) await audit(this.db, 'customer', id, 'credit_changed', patch);
    return row;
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

