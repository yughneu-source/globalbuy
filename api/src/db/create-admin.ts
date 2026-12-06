/**
 * 创建第一个超级管理员（或其他员工）：
 *   npm run admin:create -w api -- --email you@example.com --name 张三 --role super_admin（多个角色用逗号分隔，如 cs,finance）
 * 密码从环境变量 ADMIN_PASSWORD 读取，避免留在命令历史里。
 */
import 'dotenv/config';
import { parseArgs } from 'node:util';
import { eq } from 'drizzle-orm';
import { hashSecret, passwordProblem } from '../common/auth/password';
import { createDb } from './client';
import { adminUsers } from './schema';

async function main() {
  const { values } = parseArgs({ options: { email: { type: 'string' }, name: { type: 'string' }, role: { type: 'string', default: 'super_admin' } }  /* 多个角色用逗号分隔 */ });
  const password = process.env.ADMIN_PASSWORD ?? '';
  if (!values.email || !values.name) throw new Error('需要 --email 和 --name');
  const problem = passwordProblem(password);
  if (problem) throw new Error(`ADMIN_PASSWORD 不符合要求：${problem}`);
  const { db, pool } = createDb(process.env.DATABASE_URL ?? '');
  try {
    const email = values.email.trim().toLowerCase();
    const [exists] = await db.select().from(adminUsers).where(eq(adminUsers.email, email));
    if (exists) throw new Error(`${email} 已存在`);
    const [a] = await db.insert(adminUsers).values({
      name: values.name, email, roles: values.role.split(',').map((r) => r.trim()) as typeof adminUsers.$inferInsert['roles'], passwordHash: await hashSecret(password),
    }).returning();
    console.log(`已创建员工 #${a.id} ${a.email}（${a.roles.join(', ')}）`);
  } finally {
    await pool.end();
  }
}
main().catch((e) => { console.error(e.message ?? e); process.exitCode = 1; });
