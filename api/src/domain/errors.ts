/** 业务规则错误：HTTP 层映射为 400 / 404 / 409 */
export class DomainError extends Error {
  constructor(public readonly code: string, message: string, public readonly status: 400 | 401 | 403 | 404 | 409 = 400) {
    super(message);
  }
}
export const notFound = (what: string, id: number | string) =>
  new DomainError('not_found', `${what} ${id} 不存在`, 404);
export const conflict = (code: string, message: string) => new DomainError(code, message, 409);
