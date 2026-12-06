import { api } from '../api';
import { useAuth } from '../auth';
import { Btn, Card, Field, FormGrid, Input, Page, useAction, useForm } from '../ui';

export function Account() {
  const { logout } = useAuth();
  const f = useForm({ oldPassword: '', newPassword: '', confirm: '' });
  const { run, busy } = useAction();
  const mismatch = f.v.confirm !== '' && f.v.newPassword !== f.v.confirm;
  const submit = async () => {
    const r = await run(() => api.post('/auth/password', { oldPassword: f.v.oldPassword, newPassword: f.v.newPassword }), '密码已修改，请重新登录');
    if (r) logout();
  };
  return (
    <Page title="修改密码" sub="新密码至少 10 位，需同时包含字母和数字。修改后所有设备需要重新登录。">
      <Card>
        <FormGrid>
          <Field label="当前密码"><Input type="password" autoComplete="current-password" {...f.bind('oldPassword')} /></Field>
          <Field label="新密码"><Input type="password" autoComplete="new-password" {...f.bind('newPassword')} /></Field>
          <Field label="再次输入新密码" hint={mismatch ? '两次输入不一致' : undefined}><Input type="password" autoComplete="new-password" {...f.bind('confirm')} /></Field>
        </FormGrid>
        <div className="row-gap" style={{ marginTop: 16 }}>
          <Btn kind="primary" disabled={busy || !f.v.oldPassword || !f.v.newPassword || mismatch || !f.v.confirm} onClick={submit}>保存</Btn>
          <Btn onClick={() => run(() => api.post('/auth/logout-all'), '已退出全部设备').then((r) => r && logout())}>退出全部设备</Btn>
        </div>
      </Card>
    </Page>
  );
}
