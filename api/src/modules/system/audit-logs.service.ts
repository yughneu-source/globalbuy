import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, gte, lt, sql } from 'drizzle-orm';
import { DB } from '../../common/db.module';
import { Db } from '../../db/client';
import { adminUsers, auditLogs, buyers } from '../../db/schema';
import { jstRange } from '../settlements/allocation';

export interface AuditFilter { entity?: string; entityId?: number; action?: string; actorId?: number; from?: string; to?: string; page: number; pageSize: number }

/** 审计日志查询（只读） */
@Injectable()
export class AuditLogsService {
  constructor(@Inject(DB) private readonly db: Db) {}

  async list(f: AuditFilter) {
    const range = f.from && f.to ? jstRange(f.from, f.to) : null;
    const where = and(
      f.entity ? eq(auditLogs.entity, f.entity) : undefined,
      f.entityId ? eq(auditLogs.entityId, f.entityId) : undefined,
      f.action ? eq(auditLogs.action, f.action) : undefined,
      f.actorId ? and(eq(auditLogs.actorType, 'admin'), eq(auditLogs.actorId, f.actorId)) : undefined,
      range ? gte(auditLogs.createdAt, range[0]) : undefined,
      range ? lt(auditLogs.createdAt, range[1]) : undefined,
    );
    const [{ total }] = await this.db.select({ total: sql<number>`count(*)::int` }).from(auditLogs).where(where);
    const rows = await this.db.select({
      id: auditLogs.id, actorType: auditLogs.actorType, actorId: auditLogs.actorId, entity: auditLogs.entity, entityId: auditLogs.entityId,
      action: auditLogs.action, detail: auditLogs.detail, createdAt: auditLogs.createdAt,
      actorName: sql<string | null>`case ${auditLogs.actorType} when 'admin' then ${adminUsers.name} when 'buyer' then ${buyers.name} else null end`,
    }).from(auditLogs)
      .leftJoin(adminUsers, and(eq(auditLogs.actorType, 'admin'), eq(adminUsers.id, auditLogs.actorId)))
      .leftJoin(buyers, and(eq(auditLogs.actorType, 'buyer'), eq(buyers.id, auditLogs.actorId)))
      .where(where).orderBy(desc(auditLogs.id)).limit(f.pageSize).offset((f.page - 1) * f.pageSize);
    return { total, page: f.page, pageSize: f.pageSize, rows };
  }

  /** 筛选项：出现过的对象类型和动作 */
  async facets() {
    const rows = await this.db.selectDistinct({ entity: auditLogs.entity, action: auditLogs.action }).from(auditLogs);
    const entities = [...new Set(rows.map((r) => r.entity))].sort();
    return { entities, actions: Object.fromEntries(entities.map((e) => [e, rows.filter((r) => r.entity === e).map((r) => r.action).sort()])) };
  }
}
