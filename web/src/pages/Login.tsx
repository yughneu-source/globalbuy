import { FormEvent, useState } from 'react';
import { useAuth } from '../auth';
import { Btn, ErrorBox, Field, Input } from '../ui';

export function Login() {
  const { login } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(undefined);
    try { await login(email.trim(), password); } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="login">
      <form className="card" onSubmit={submit}>
        <div className="logo" style={{ color: 'var(--text)', padding: 0 }}><b style={{ color: '#fff' }}>G</b>GlobalBuy 后台</div>
        <ErrorBox error={error} />
        <Field label="邮箱"><Input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        <Field label="密码"><Input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        <Btn kind="primary" type="submit" disabled={busy}>{busy ? '登录中…' : '登录'}</Btn>
        <p className="muted" style={{ margin: 0 }}>连续输错 5 次会锁定 15 分钟。忘记密码请联系超级管理员重置。</p>
      </form>
    </div>
  );
}
