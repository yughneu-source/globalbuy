import { DbOrTx } from '../db/client';
import { auditLogs } from '../db/schema';

export async function audit(db: DbOrTx, entity: string, entityId: number, action: string, detail?: unknown, actor: { type: string; id?: number } = { type: 'admin' }) {
  await db.insert(auditLogs).values({ actorType: actor.type, actorId: actor.id ?? null, entity, entityId, action, detail: detail ?? null });
}
