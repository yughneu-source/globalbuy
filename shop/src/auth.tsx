import { createContext, ReactNode, useCallback, useContext, useEffect, useState } from 'react';
import { api, setUnauthorizedHandler, tokenStore } from './api';
import { Me } from './types';

interface AuthState { me: Me | null; ready: boolean; login(email: string, password: string): Promise<void>; logout(): void; refresh(): Promise<void> }
const Ctx = createContext<AuthState>(null as unknown as AuthState);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [ready, setReady] = useState(false);
  const logout = useCallback(() => { tokenStore.clear(); setMe(null); }, []);
  const refresh = useCallback(() => api.get<Me>('/shop/me').then(setMe), []);
  useEffect(() => {
    setUnauthorizedHandler(logout);
    if (!tokenStore.get()) { setReady(true); return; }
    refresh().catch(logout).finally(() => setReady(true));
  }, [logout, refresh]);
  const login = async (email: string, password: string) => {
    const r = await api.post<{ token: string }>('/auth/customer/login', { email, password });
    tokenStore.set(r.token);
    await refresh();
  };
  return <Ctx.Provider value={{ me, ready, login, logout, refresh }}>{children}</Ctx.Provider>;
}
export const useAuth = () => useContext(Ctx);
