import { DbOrTx } from '../db/client';
import { auditLogs } from '../db/schema';
import { contextUser } from './request-context';

/** 写审计日志；操作人默认取当前登录用户 */
export async function audit(db: DbOrTx, entity: string, entityId: number, action: string, detail?: unknown, actor?: { type: string; id?: number }) {
  const u = contextUser();
  const a = actor ?? (u ? { type: u.type, id: u.id } : { type: 'system' });
  await db.insert(auditLogs).values({ actorType: a.type, actorId: a.id ?? null, entity, entityId, action, detail: detail ?? null });
}
