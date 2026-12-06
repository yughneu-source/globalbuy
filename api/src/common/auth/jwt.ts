/** 最小 HS256 JWT（只用 node:crypto，不引第三方依赖） */
import { createHmac, timingSafeEqual } from 'node:crypto';

export interface TokenPayload {
  sub: number;
  typ: 'admin' | 'buyer' | 'portal'; // portal = 商城账号（sub 为 portal_users.id）
  ver: number;      // token_version：账号的版本号变化后旧令牌全部失效
  iat: number;
  exp: number;
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString('base64url');

export function signToken(p: Omit<TokenPayload, 'iat' | 'exp'>, secret: string, ttlSeconds: number, now = Date.now()): string {
  const iat = Math.floor(now / 1000);
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64url(JSON.stringify({ ...p, iat, exp: iat + ttlSeconds }));
  const sig = createHmac('sha256', secret).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${sig}`;
}

/** 校验签名和过期时间；失败返回 null */
export function verifyToken(token: string, secret: string, now = Date.now()): TokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  const expected = createHmac('sha256', secret).update(`${header}.${body}`).digest();
  const given = Buffer.from(sig, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const h = JSON.parse(Buffer.from(header, 'base64url').toString());
    if (h.alg !== 'HS256') return null;
    const p = JSON.parse(Buffer.from(body, 'base64url').toString()) as TokenPayload;
    if (typeof p.exp !== 'number' || p.exp * 1000 <= now) return null;
    if (p.typ !== 'admin' && p.typ !== 'buyer' && p.typ !== 'portal') return null;
    if (!Number.isInteger(p.sub) || !Number.isInteger(p.ver)) return null;
    return p;
  } catch {
    return null;
  }
}
