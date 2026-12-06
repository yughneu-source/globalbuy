/** 购物车：存在浏览器本地（按客户区分）；价格不存，结算页每次按最新报价重算 */
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useAuth } from './auth';

export interface CartItem { skuId: number; productId: number; qty: number }
interface CartState { items: CartItem[]; count: number; add(i: CartItem): void; setQty(skuId: number, qty: number): void; remove(skuId: number): void; clear(): void }
const Ctx = createContext<CartState>(null as unknown as CartState);
const MAX_QTY = 99;
const clamp = (n: number) => Math.min(MAX_QTY, Math.max(1, Math.round(n) || 1));

function read(key: string): CartItem[] {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(v) ? v.filter((i) => Number.isInteger(i?.skuId) && Number.isInteger(i?.productId)).map((i) => ({ skuId: i.skuId, productId: i.productId, qty: clamp(i.qty) })) : [];
  } catch { return []; }
}

export function CartProvider({ children }: { children: ReactNode }) {
  const { me } = useAuth();
  const key = `gb_shop_cart_${me?.id ?? 0}`;
  const [items, setItems] = useState<CartItem[]>([]);
  useEffect(() => setItems(me ? read(key) : []), [key, me]);
  const save = useCallback((fn: (l: CartItem[]) => CartItem[]) => setItems((l) => {
    const next = fn(l);
    localStorage.setItem(key, JSON.stringify(next));
    return next;
  }), [key]);
  const value = useMemo<CartState>(() => ({
    items, count: items.reduce((s, i) => s + i.qty, 0),
    add: (i) => save((l) => (l.some((x) => x.skuId === i.skuId) ? l.map((x) => (x.skuId === i.skuId ? { ...x, qty: clamp(x.qty + i.qty) } : x)) : [...l, { ...i, qty: clamp(i.qty) }])),
    setQty: (skuId, qty) => save((l) => l.map((x) => (x.skuId === skuId ? { ...x, qty: clamp(qty) } : x))),
    remove: (skuId) => save((l) => l.filter((x) => x.skuId !== skuId)),
    clear: () => save(() => []),
  }), [items, save]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
export const useCart = () => useContext(Ctx);
