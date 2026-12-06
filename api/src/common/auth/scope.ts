/**
 * 数据范围（在角色权限之外再按"谁能看到哪些数据"收窄）：
 *  - 客户范围：只有客服 / 批发客户经理身份的员工，只能看到自己负责的客户和公共池（未分配负责人）的客户，
 *    以及这些客户的订单、需求单、对账单。兼任其他岗位（财务、采购主管、仓库、商品专员、超级管理员）的不受限。
 *  - 利润可见：采购成本、渠道折扣、利润只对超级管理员、财务、采购主管、商品专员显示（客服、客户经理、仓库只看到"需审核"标记）。
 */
import { ForbiddenException } from '@nestjs/common';
import { SQL, sql } from 'drizzle-orm';
import { AnyPgColumn } from 'drizzle-orm/pg-core';
import { contextUser } from '../request-context';
import type { AuthUser } from './decorators';
import type { AdminRole } from './roles';

const UNSCOPED: AdminRole[] = ['super_admin', 'finance', 'purchase_lead', 'warehouse', 'merchandiser'];
const PROFIT_ROLES: AdminRole[] = ['super_admin', 'finance', 'purchase_lead', 'merchandiser'];

export const hasRole = (u: AuthUser | undefined, ...roles: AdminRole[]) =>
  !!u?.roles?.some((r) => r === 'super_admin' || roles.includes(r));

/** 当前员工受客户范围限制时返回其 id；不受限（或非员工请求）返回 null */
export function scopedOwnerId(u: AuthUser | undefined = contextUser()): number | null {
  if (!u || u.type !== 'admin' || !u.roles?.length) return null;
  return u.roles.some((r) => UNSCOPED.includes(r)) ? null : u.id;
}

export const canSeeProfit = (u: AuthUser | undefined = contextUser()) =>
  !u || u.type !== 'admin' || !!u.roles?.some((r) => PROFIT_ROLES.includes(r));

/** 客户表的范围条件（传 customers.ownerId） */
export function customerScope(ownerCol: AnyPgColumn): SQL | undefined {
  const me = scopedOwnerId();
  return me === null ? undefined : sql`(${ownerCol} = ${me} or ${ownerCol} is null)`;
}

/** 其他表按 customer_id 的范围条件（传 orders.customerId 等） */
export function byCustomerScope(customerIdCol: AnyPgColumn): SQL | undefined {
  const me = scopedOwnerId();
  return me === null ? undefined
    : sql`${customerIdCol} in (select id from customers where owner_id = ${me} or owner_id is null)`;
}

/** 单个客户的可见性检查（详情、操作前调用） */
export function assertCustomerVisible(c: { ownerId: number | null } | undefined) {
  const me = scopedOwnerId();
  if (c && me !== null && c.ownerId !== null && c.ownerId !== me) {
    throw new ForbiddenException({ code: 'not_your_customer', message: '该客户由其他同事负责' });
  }
}

/** 把对象里的成本 / 利润字段置空（无权查看时用） */
export function blank<T extends object>(o: T, keys: string[]): T {
  const c = { ...o } as Record<string, unknown>;
  for (const k of keys) if (k in c) c[k] = null;
  return c as T;
}
