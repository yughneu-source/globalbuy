/** 订单、订单明细、采购任务的状态规则 */
import { conflict } from './errors';

export type ItemStatus = 'pending' | 'purchasing' | 'purchased' | 'inbound' | 'shipped' | 'cancelled';
export type OrderStatus = 'quoting' | 'pending_payment' | 'paid' | 'purchasing' | 'purchased'
  | 'inbound' | 'shipped' | 'delivered' | 'completed' | 'cancelled';
export type TaskStatus = 'waiting_dispatch' | 'accepted' | 'arrived' | 'paid_unverified' | 'verified'
  | 'delivered' | 'timeout' | 'failed' | 'cancelled';

const ITEM_RANK: Record<Exclude<ItemStatus, 'cancelled'>, number> = {
  pending: 0, purchasing: 1, purchased: 2, inbound: 3, shipped: 4,
};
const RANK_TO_ORDER: OrderStatus[] = ['paid', 'purchasing', 'purchased', 'inbound', 'shipped'];

/**
 * 付款之后，订单状态由明细推导：取未取消明细中进度最慢的那一个。
 * 全部取消 → cancelled。付款前（quoting / pending_payment）及签收后（delivered / completed）不由明细推导。
 */
export function deriveOrderStatus(current: OrderStatus, items: ItemStatus[]): OrderStatus {
  if (['quoting', 'pending_payment', 'delivered', 'completed', 'cancelled'].includes(current)) return current;
  const live = items.filter((s): s is Exclude<ItemStatus, 'cancelled'> => s !== 'cancelled');
  if (live.length === 0) return 'cancelled';
  const min = Math.min(...live.map((s) => ITEM_RANK[s]));
  return RANK_TO_ORDER[min];
}

const TASK_FLOW: Record<TaskStatus, TaskStatus[]> = {
  waiting_dispatch: ['accepted', 'cancelled'],
  accepted: ['arrived', 'paid_unverified', 'timeout', 'failed', 'cancelled'],
  arrived: ['paid_unverified', 'timeout', 'failed', 'cancelled'],
  paid_unverified: ['verified', 'arrived'], // 核验驳回 → 退回重新上传
  verified: ['delivered'],
  delivered: [],
  timeout: [],
  failed: [],
  cancelled: [],
};

export function canTaskTransition(from: TaskStatus, to: TaskStatus): boolean {
  return TASK_FLOW[from].includes(to);
}

export function assertTaskTransition(from: TaskStatus, to: TaskStatus): void {
  if (!canTaskTransition(from, to)) throw conflict('invalid_task_transition', `任务不能从 ${from} 变为 ${to}`);
}

/** 进行中的任务（已有买手负责、未结束） */
export const ACTIVE_TASK: TaskStatus[] = ['accepted', 'arrived', 'paid_unverified', 'verified'];
