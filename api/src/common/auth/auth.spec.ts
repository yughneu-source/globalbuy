import { signToken, verifyToken } from './jwt';
import { hashSecret, normalizePhone, passwordProblem, verifySecret } from './password';

const SECRET = 'unit-test-secret-unit-test-secret-0123';

describe('jwt', () => {
  it('签发后可验证', () => {
    const tok = signToken({ sub: 7, typ: 'admin', ver: 2, role: 'finance' }, SECRET, 60);
    expect(verifyToken(tok, SECRET)).toMatchObject({ sub: 7, typ: 'admin', ver: 2, role: 'finance' });
  });
  it('过期、错密钥、篡改都无效', () => {
    const tok = signToken({ sub: 7, typ: 'buyer', ver: 0 }, SECRET, 60, Date.now() - 120_000);
    expect(verifyToken(tok, SECRET)).toBeNull();
    const ok = signToken({ sub: 7, typ: 'buyer', ver: 0 }, SECRET, 60);
    expect(verifyToken(ok, SECRET + 'x')).toBeNull();
    const [h, , s] = ok.split('.');
    const body = Buffer.from(JSON.stringify({ sub: 1, typ: 'admin', ver: 0, iat: 0, exp: 9999999999 })).toString('base64url');
    expect(verifyToken(`${h}.${body}.${s}`, SECRET)).toBeNull();
    expect(verifyToken('garbage', SECRET)).toBeNull();
  });
  it('拒绝 alg 不是 HS256 的令牌', () => {
    const header = Buffer.from(JSON.stringify({ alg: 'none' })).toString('base64url');
    const body = Buffer.from(JSON.stringify({ sub: 1, typ: 'admin', ver: 0, iat: 0, exp: 9999999999 })).toString('base64url');
    expect(verifyToken(`${header}.${body}.`, SECRET)).toBeNull();
  });
});

describe('password', () => {
  it('哈希与校验', async () => {
    const h = await hashSecret('Passw0rd123');
    expect(h).not.toContain('Passw0rd123');
    expect(await verifySecret('Passw0rd123', h)).toBe(true);
    expect(await verifySecret('wrong', h)).toBe(false);
    expect(await verifySecret('x', 'bogus')).toBe(false);
  });
  it('密码规则', () => {
    expect(passwordProblem('short1')).not.toBeNull();
    expect(passwordProblem('onlyletters')).not.toBeNull();
    expect(passwordProblem('letters1234')).toBeNull();
  });
  it('手机号规范化', () => {
    expect(normalizePhone('+81 90-1234-5678')).toBe('+819012345678');
    expect(normalizePhone('090 (1234) 5678')).toBe('09012345678');
  });
});
