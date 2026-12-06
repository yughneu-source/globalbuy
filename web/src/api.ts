/** 后端接口调用：自动带令牌；401 时回到登录页 */
const TOKEN_KEY = 'gb_admin_token';

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}

export const tokenStore = {
  get: () => localStorage.getItem(TOKEN_KEY),
  set: (t: string) => localStorage.setItem(TOKEN_KEY, t),
  clear: () => localStorage.removeItem(TOKEN_KEY),
};

let onUnauthorized: () => void = () => {};
export const setUnauthorizedHandler = (fn: () => void) => { onUnauthorized = fn; };

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const token = tokenStore.get();
  const res = await fetch(`/api${path}`, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const data = text ? safeJson(text) : undefined;
  if (!res.ok) {
    if (res.status === 401 && token) onUnauthorized();
    const msg = (data as { message?: unknown })?.message;
    throw new ApiError(res.status, (data as { code?: string })?.code ?? 'error', formatMessage(msg) ?? `请求失败（${res.status}）`);
  }
  return data as T;
}

const safeJson = (t: string) => { try { return JSON.parse(t); } catch { return t; } };
const formatMessage = (m: unknown): string | undefined =>
  Array.isArray(m) ? m.join('；') : typeof m === 'string' ? m : undefined;

export const api = {
  get: <T = any>(p: string) => request<T>('GET', p),
  post: <T = any>(p: string, b: unknown = {}) => request<T>('POST', p, b),
  patch: <T = any>(p: string, b: unknown) => request<T>('PATCH', p, b),
  put: <T = any>(p: string, b: unknown) => request<T>('PUT', p, b),
  del: <T = any>(p: string) => request<T>('DELETE', p),
};

/** 下载 CSV 等文件（需要带令牌，不能直接用链接） */
export async function download(path: string, filename: string) {
  const res = await fetch(`/api${path}`, { headers: { Authorization: `Bearer ${tokenStore.get()}` } });
  if (!res.ok) {
    const d = safeJson(await res.text());
    throw new ApiError(res.status, d?.code ?? 'error', formatMessage(d?.message) ?? '下载失败');
  }
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}

/** 查询参数：去掉空值 */
export const qs = (o: Record<string, string | number | undefined | null | false>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== '' && v !== false) p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
};
