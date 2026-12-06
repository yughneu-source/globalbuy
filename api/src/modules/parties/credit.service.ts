import { Inject, Injectable } from '@nestjs/common';
import { alias } from 'drizzle-orm/pg-core';
import { and, desc, eq, SQL } from 'drizzle-orm';
import { audit } from '../../common/audit';
import { APP_CONFIG, AppConfig } from '../../common/config';
import { DB } from '../../common/db.module';
import { byCustomerScope, hasRole } from '../../common/auth/scope';
import { contextUser } from '../../common/request-context';
import { Db } from '../../db/client';
import { adminUsers, creditRequests, customers } from '../../db/schema';
import { conflict, DomainError, notFound } from '../../domain/errors';
import { PartiesService } from './parties.service';

type Status = typeof creditRequests.$inferSelect['status'];

/**
 * 授信额度调整走申请 → 审批：
 *  - 批发客户经理 / 财务提出申请；同一客户同时只能有一张待审批的申请
 *  - 调低额度（风险变小）直接生效
 *  - 调高：新额度 ≤ 审批线（默认 200 万日元）由财务批准；超过需超级管理员批准
 *  - 申请人不能批自己的申请；超级管理员提出的申请直接生效（审计记 self_approved）
 */
@Injectable()
export class CreditService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(APP_CONFIG) private readonly cfg: AppConfig,
    private readonly parties: PartiesService,
  ) {}

  async request(customerId: number, requestedLimit: number, reason?: string) {
    const me = contextUser();
    if (!me || !hasRole(me, 'wholesale_manager', 'finance')) throw new DomainError('forbidden_field', '只有批发客户经理或财务可以申请调整授信额度', 403);
    const c = await this.parties.visibleCustomer(customerId);
    if (c.type !== 'wholesale') throw new DomainError('credit_wholesale_only', '只有同行（批发）客户可以授信');
    if (requestedLimit === c.creditLimit) throw new DomainError('credit_unchanged', '新额度与当前额度相同');
    const [pending] = await this.db.select({ id: creditRequests.id }).from(creditRequests)
      .where(and(eq(creditRequests.customerId, customerId), eq(creditRequests.status, 'pending')));
    if (pending) throw conflict('credit_request_pending', `该客户已有待审批的授信申请 #${pending.id}`);
    const [req] = await this.db.insert(creditRequests).values({
      customerId, currentLimit: c.creditLimit, requestedLimit, reason: reason ?? null, requestedBy: me.id,
    }).returning();
    await audit(this.db, 'credit_request', req.id, 'requested', { customerId, from: c.creditLimit, to: requestedLimit, reason });
    if (requestedLimit < c.creditLimit) return this.apply(req.id, '调低额度，直接生效', 'auto_decrease');
    if (me.roles?.includes('super_admin')) return this.apply(req.id, '超级管理员提出，直接生效', 'self_approved');
    return { ...req, needsSuperAdmin: requestedLimit > this.cfg.creditApprovalThreshold };
  }

  async decide(id: number, approve: boolean, note?: string) {
    const me = contextUser();
    const req = await this.visible(id);
    if (req.status !== 'pending') throw conflict('credit_request_closed', '该申请已处理');
    const superAdmin = !!me?.roles?.includes('super_admin');
    if (req.requestedBy === me?.id && !superAdmin) throw new DomainError('self_approve', '不能审批自己提出的授信申请', 403);
    if (!approve) {
      const [row] = await this.db.update(creditRequests)
        .set({ status: 'rejected', decidedBy: me?.id ?? null, decidedAt: new Date(), decisionNote: note ?? null })
        .where(and(eq(creditRequests.id, id), eq(creditRequests.status, 'pending'))).returning();
      await audit(this.db, 'credit_request', id, 'rejected', { note });
      return row;
    }
    if (req.requestedLimit > this.cfg.creditApprovalThreshold && !superAdmin) {
      throw new DomainError('needs_super_admin', `授信额度超过 ${this.cfg.creditApprovalThreshold.toLocaleString()} 日元，需超级管理员批准`, 403);
    }
    return this.apply(id, note, req.requestedBy === me?.id ? 'self_approved' : 'approved');
  }

  /** 申请人撤回自己的待审批申请 */
  async cancel(id: number) {
    const req = await this.visible(id);
    if (req.status !== 'pending') throw conflict('credit_request_closed', '该申请已处理');
    if (req.requestedBy !== contextUser()?.id) throw new DomainError('forbidden', '只能撤回自己提出的申请', 403);
    const [row] = await this.db.update(creditRequests).set({ status: 'cancelled', decidedAt: new Date() }).where(eq(creditRequests.id, id)).returning();
    await audit(this.db, 'credit_request', id, 'cancelled', {});
    return row;
  }

  async list(f: { status?: Status; customerId?: number }) {
    const requester = alias(adminUsers, 'requester');
    const decider = alias(adminUsers, 'decider');
    const where: (SQL | undefined)[] = [
      f.status ? eq(creditRequests.status, f.status) : undefined,
      f.customerId ? eq(creditRequests.customerId, f.customerId) : undefined,
      byCustomerScope(creditRequests.customerId),
    ];
    const rows = await this.db.select({
      r: creditRequests, customerName: customers.name, requestedByName: requester.name, decidedByName: decider.name,
    }).from(creditRequests)
      .innerJoin(customers, eq(customers.id, creditRequests.customerId))
      .innerJoin(requester, eq(requester.id, creditRequests.requestedBy))
      .leftJoin(decider, eq(decider.id, creditRequests.decidedBy))
      .where(and(...where)).orderBy(desc(creditRequests.id)).limit(200);
    return rows.map(({ r, ...x }) => ({ ...r, ...x, needsSuperAdmin: r.requestedLimit > this.cfg.creditApprovalThreshold }));
  }

  private async visible(id: number) {
    const [req] = await this.db.select().from(creditRequests).where(eq(creditRequests.id, id));
    if (!req) throw notFound('授信申请', id);
    await this.parties.visibleCustomer(req.customerId);
    return req;
  }

  private async apply(id: number, note: string | undefined, action: 'approved' | 'self_approved' | 'auto_decrease') {
    const me = contextUser();
    return this.db.transaction(async (tx) => {
      const [req] = await tx.update(creditRequests)
        .set({ status: 'approved', decidedBy: me?.id ?? null, decidedAt: new Date(), decisionNote: note ?? null })
        .where(and(eq(creditRequests.id, id), eq(creditRequests.status, 'pending'))).returning();
      if (!req) throw conflict('credit_request_closed', '该申请已处理');
      await tx.update(customers).set({ creditLimit: req.requestedLimit }).where(eq(customers.id, req.customerId));
      await audit(tx, 'credit_request', id, action, { customerId: req.customerId, from: req.currentLimit, to: req.requestedLimit, note });
      await audit(tx, 'customer', req.customerId, 'credit_changed', { creditLimit: req.requestedLimit, creditRequestId: id });
      return { ...req, needsSuperAdmin: req.requestedLimit > this.cfg.creditApprovalThreshold };
    });
  }
}
