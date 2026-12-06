/** 请求上下文：让审计日志、任务日志自动知道是谁在操作 */
import { AsyncLocalStorage } from 'node:async_hooks';
import type { AuthUser } from './auth/decorators';

const als = new AsyncLocalStorage<{ user?: AuthUser }>();

export const runWithContext = <T>(fn: () => T): T => als.run({}, fn);
export const setContextUser = (u: AuthUser) => { const s = als.getStore(); if (s) s.user = u; };
export const contextUser = (): AuthUser | undefined => als.getStore()?.user;
