/** fetch with a hard timeout; throws on non-2xx. */
export async function fetchJson<T>(url: string, init: RequestInit = {}, timeoutMs = 4000): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

export const LAGOS_BOUNDS = { south: 6.4, west: 3.1, north: 6.7, east: 3.65 } as const;

export const join = (...parts: Array<string | undefined | null>) =>
  parts.filter((p): p is string => !!p && p.trim().length > 0).filter((p, i, a) => a.indexOf(p) === i).join(', ');
