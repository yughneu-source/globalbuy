import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema';

export type Db = NodePgDatabase<typeof schema>;
/** 事务内外通用的数据库句柄 */
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
export type DbOrTx = Db | Tx;

export function createDb(url: string): { db: Db; pool: Pool } {
  const pool = new Pool({ connectionString: url });
  // 空闲连接被数据库断开（重启、网络中断、主备切换）时 pg 会触发 error 事件；
  // 不处理的话整个进程会崩溃。这里只记录，连接池会在下次查询时重新建连。
  pool.on('error', (e) => console.error(`[db] 空闲连接断开：${e.message}`));
  return { db: drizzle(pool, { schema }), pool };
}
