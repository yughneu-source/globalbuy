/** 客户跟进：记录沟通要点，时间线汇总跟进、需求单、订单、售后，交接时不丢信息 */
import { Inject, Injectable } from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import { audit } from '../../common/audit';
import { DB } from '../../common/db.module';
import { contextUser } from '../../common/request-context';
import { Db } from '../../db/client';
import { adminUsers, afterSales, customerFollowups, demandRequests, orders } from '../../db/schema';
import { conflict, DomainError, notFound } from '../../domain/errors';
import { PartiesService } from './parties.service';

export const FOLLOWUP_CHANNELS = ['phone', 'wechat', 'line', 'email', 'visit', 'other'] as const;

@Injectable()
export class FollowupsService {
  constructor(@Inject(DB) private readonly db: Db, private readonly parties: PartiesService) {}

  async add(customerId: number, f: { channel: string; content: string; nextAt?: string }) {
    await this.parties.visibleCustomer(customerId);
    const u = contextUser();
    const [row] = await this.db.insert(customerFollowups).values({
      customerId, channel: f.channel, content: f.content, nextAt: f.nextAt ?? null, createdBy: u?.type === 'admin' ? u.id : null,
    }).returning();
    await audit(this.db, 'customer', customerId, 'followup', { id: row.id, channel: f.channel, nextAt: f.nextAt ?? null });
    return row;
  }

  /** 下次跟进已完成（只有记录人或能看到该客户的员工可以操作） */
  async done(id: number) {
    const [f] = await this.db.select().from(customerFollowups).where(eq(customerFollowups.id, id));
    if (!f) throw notFound('跟进记录', id);
    await this.parties.visibleCustomer(f.customerId);
    if (!f.nextAt) throw new DomainError('no_next', '这条记录没有设下次跟进');
    if (f.doneAt) throw conflict('already_done', '已经标记完成');
    const [row] = await this.db.update(customerFollowups).set({ doneAt: new Date() }).where(and(eq(customerFollowups.id, id), isNull(customerFollowups.doneAt))).returning();
    return row;
  }

  /** 时间线：最新在前 */
  async timeline(customerId: number) {
    await this.parties.visibleCustomer(customerId);
    const fs = await this.db.select({ f: customerFollowups, by: adminUsers.name }).from(customerFollowups)
      .leftJoin(adminUsers, eq(adminUsers.id, customerFollowups.createdBy)).where(eq(customerFollowups.customerId, customerId));
    const os = await this.db.select({ id: orders.id, no: orders.orderNo, status: orders.status, amount: orders.goodsAmount, payMode: orders.payMode, at: orders.createdAt })
      .from(orders).where(eq(orders.customerId, customerId));
    const ds = await this.db.select({ id: demandRequests.id, no: demandRequests.requestNo, status: demandRequests.status, description: demandRequests.description, at: demandRequests.createdAt })
      .from(demandRequests).where(eq(demandRequests.customerId, customerId));
    const as = await this.db.select({ id: afterSales.id, no: afterSales.caseNo, status: afterSales.status, type: afterSales.type, description: afterSales.description, at: afterSales.createdAt })
      .from(afterSales).innerJoin(orders, eq(orders.id, afterSales.orderId)).where(eq(orders.customerId, customerId));
    const items = [
      ...fs.map(({ f, by }) => ({ kind: 'followup' as const, id: f.id, at: f.createdAt, channel: f.channel, content: f.content, nextAt: f.nextAt, doneAt: f.doneAt, by })),
      ...os.map((o) => ({ kind: 'order' as const, ...o })),
      ...ds.map((d) => ({ kind: 'demand' as const, ...d })),
      ...as.map((a) => ({ kind: 'after_sale' as const, ...a })),
    ];
    return items.sort((a, b) => b.at.getTime() - a.at.getTime() || b.id - a.id);
  }
}
