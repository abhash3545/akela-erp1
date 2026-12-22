export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export async function api<T = void>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(`/api/v1${path}`, {
    method,
    headers: { 'X-Requested-With': 'akela', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    if (res.status === 401 && path !== '/auth/login' && path !== '/auth/me') location.assign('/login/');
    const data = await res.json().catch(() => null);
    throw new ApiError(res.status, data?.message ?? 'Request failed');
  }
  return (res.status === 204 ? undefined : await res.json()) as T;
}

/** Lists for modules whose backend is not built yet are genuinely empty. */
export async function list(resource: string): Promise<Record<string, string>[]> {
  if (resource !== 'settings/audit') return [];
  const rows = await api<Record<string, unknown>[]>('/audit');
  return rows.map((r) => ({
    'Date and time': new Date(String(r.at)).toLocaleString('en-IN'),
    User: String(r.user ?? '—'),
    Action: String(r.action),
    Record: String(r.record),
    'Old value': r.oldValue ? JSON.stringify(r.oldValue) : '',
    'New value': r.newValue ? JSON.stringify(r.newValue) : '',
  }));
}
