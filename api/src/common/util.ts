/** 日本时间的今天 YYYY-MM-DD */
export function todayJst(now = new Date()): string {
  return new Date(now.getTime() + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

/** 业务单号：前缀-YYMMDD + 5 位流水（取自数据库 id） */
export function businessNo(prefix: string, id: number, now = new Date()): string {
  const d = todayJst(now).replace(/-/g, '').slice(2);
  return `${prefix}-${d}${String(id % 100000).padStart(5, '0')}`;
}

export const tempNo = () => `TMP-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
