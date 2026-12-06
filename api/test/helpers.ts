/** 端到端测试共用：独立临时数据库 + 应用实例 + 登录 */
import 'reflect-metadata';
import path from 'node:path';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Client } from 'pg';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { hashSecret } from '../src/common/auth/password';
import { AppConfig } from '../src/common/config';
import { createDb } from '../src/db/client';
import { runMigrations } from '../src/db/migrate';
import { seed } from '../src/db/seed';
import { adminUsers } from '../src/db/schema';

const ADMIN_URL = process.env.TEST_DATABASE_URL ?? 'postgres://globalbuy:globalbuy@localhost:5432/postgres';
export const ROOT_EMAIL = 'root@example.com';
export const ROOT_PASSWORD = 'RootPassw0rd!';

export interface TestCtx {
  app: INestApplication;
  dbName: string;
  /** 以某个令牌调用接口并断言状态码 */
  call: (method: 'get' | 'post' | 'put' | 'patch' | 'delete', p: string, token: string | null, body?: unknown, expectStatus?: number) => Promise<any>;
  http: () => ReturnType<typeof request>;
  rootToken: string;
  close: () => Promise<void>;
}

export async function setup(overrides: Partial<AppConfig> = {}): Promise<TestCtx> {
  process.env.DISABLE_SCHEDULER = '1';
  const dbName = `globalbuy_e2e_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const u = new URL(ADMIN_URL); u.pathname = `/${dbName}`;
  const dbUrl = u.toString();

  const admin = new Client({ connectionString: ADMIN_URL });
  await admin.connect();
  await admin.query(`create database ${dbName}`);
  await admin.end();
  await runMigrations(dbUrl);
  const { db, pool } = createDb(dbUrl);
  await seed(db, path.join(__dirname, '../../data/brands.csv'));
  await db.insert(adminUsers).values({ name: '超级管理员', email: ROOT_EMAIL, roles: ['super_admin'], passwordHash: await hashSecret(ROOT_PASSWORD) });
  await pool.end();

  const cfg: AppConfig = {
    databaseUrl: dbUrl, port: 0, companyName: '株式会社テスト', costCapitalRate: 0.005, costQcRate: 0.005,
    paymentFeeRateRetail: 0.015, paymentFeeRateWholesale: 0, buyerTimeoutPenalty: 5, taskDeadlineHours: 6, creditApprovalThreshold: 2_000_000,
    retailPriceFactor: 1.1, retailMinMargin: 0.05, depositRate: 0.3, acceptNoReasonReturns: false,
    creditAlertRatio: 0.9, statementOverdueDays: 30, taskUnclaimedMinutes: 60,
    jwtSecret: 'test-secret-test-secret-test-secret-0123456789', adminTokenTtl: 3600, buyerTokenTtl: 3600, customerTokenTtl: 3600, smsDevEcho: true,
    ...overrides,
  };
  const mod = await Test.createTestingModule({ imports: [AppModule.forRoot(cfg)] }).compile();
  const app = mod.createNestApplication({ logger: false });
  app.setGlobalPrefix('api', { exclude: ['health'] });
  await app.init();

  const http = () => request(app.getHttpServer());
  const call: TestCtx['call'] = async (method, p, token, body, expectStatus) => {
    const r = http()[method](`/api${p}`);
    if (token) r.set('Authorization', `Bearer ${token}`);
    const res = await (body !== undefined ? r.send(body as object) : r);
    const want = expectStatus ?? (method === 'post' ? 201 : 200);
    if (res.status !== want) throw new Error(`${method.toUpperCase()} ${p} → ${res.status}（期望 ${want}）${JSON.stringify(res.body)}`);
    return res.text && res.type === 'text/csv' ? res : res.body;
  };
  const login = await call('post', '/auth/admin/login', null, { email: ROOT_EMAIL, password: ROOT_PASSWORD });

  return {
    app, dbName, call, http, rootToken: login.token,
    close: async () => {
      await app.close();
      const c = new Client({ connectionString: ADMIN_URL });
      await c.connect();
      await c.query(`drop database if exists ${dbName} with (force)`);
      await c.end();
    },
  };
}

/** 买手用验证码登录（测试环境开启了 smsDevEcho，验证码会直接返回） */
export async function buyerLogin(ctx: TestCtx, phone: string): Promise<string> {
  const sent = await ctx.call('post', '/auth/buyer/code', null, { phone });
  const r = await ctx.call('post', '/auth/buyer/login', null, { phone, code: sent.devCode });
  return r.token;
}
