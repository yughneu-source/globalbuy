import { FormEvent, useState } from 'react';
import { useAuth } from '../auth';
import { Btn, ErrorBox, Field } from '../ui';

export function Login() {
  const { login } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(undefined);
    try { await login(email, password); } catch (err) { setError(err instanceof Error ? err.message : '登录失败'); } finally { setBusy(false); }
  };
  return (
    <div className="login">
      <form className="login-card" onSubmit={submit}>
        <div className="logo big"><b>G</b><span>GlobalBuy<small>同行商城</small></span></div>
        <p className="muted">日本品牌直采 · 同行供货价 · 授信月结</p>
        <ErrorBox error={error} />
        <Field label="邮箱"><input className="input" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        <Field label="密码"><input className="input" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        <Btn kind="primary" type="submit" disabled={busy}>{busy ? '登录中…' : '登录'}</Btn>
        <p className="hint">账号由客户经理开通。忘记密码请联系客户经理重置。</p>
      </form>
    </div>
  );
}
