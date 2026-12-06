import { createContext, ReactNode, useCallback, useContext, useEffect, useState } from 'react';
import { api, setUnauthorizedHandler, tokenStore } from './api';

export type Role = 'super_admin' | 'merchandiser' | 'cs' | 'wholesale_manager' | 'purchase_lead' | 'warehouse' | 'finance';
export interface Me { id: number; name: string; email: string; roles: Role[]; warehouseId?: number | null }

interface AuthState { me: Me | null; ready: boolean; login(email: string, password: string): Promise<void>; logout(): void; can(...roles: Role[]): boolean }
const Ctx = createContext<AuthState>(null as unknown as AuthState);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [ready, setReady] = useState(false);

  const logout = useCallback(() => { tokenStore.clear(); setMe(null); }, []);
  useEffect(() => {
    setUnauthorizedHandler(logout);
    if (!tokenStore.get()) { setReady(true); return; }
    api.get<Me>('/auth/me').then(setMe).catch(logout).finally(() => setReady(true));
  }, [logout]);

  const login = async (email: string, password: string) => {
    const r = await api.post<{ token: string; user: Me }>('/auth/admin/login', { email, password });
    tokenStore.set(r.token);
    setMe(r.user);
  };
  // 与后端一致：一人可兼多个角色，权限取并集；超级管理员拥有全部权限；不传角色 = 所有员工
  const can = (...roles: Role[]) => !!me && (me.roles.includes('super_admin') || roles.length === 0 || me.roles.some((r) => roles.includes(r)));

  return <Ctx.Provider value={{ me, ready, login, logout, can }}>{children}</Ctx.Provider>;
}

export const useAuth = () => useContext(Ctx);
