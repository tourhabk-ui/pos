/** PR-студия: вызов роутов админки. Отказ возвращается словами сервера, а не кодом. */
export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: string; status: number; body: Record<string, unknown> };

export async function api<T>(path: string, body?: unknown, method?: 'POST' | 'PATCH'): Promise<ApiResult<T>> {
  try {
    const res = await fetch(`/api/admin/pr-studio/${path}`, body === undefined ? undefined : {
      method: method ?? 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const json = (await res.json().catch(() => null)) as { success?: boolean; data?: T; error?: string } | null;
    if (res.ok && json?.success && json.data !== undefined) return { ok: true, data: json.data };
    return { ok: false, error: json?.error ?? `код ответа ${res.status}`, status: res.status, body: (json ?? {}) as Record<string, unknown> };
  } catch {
    return { ok: false, error: 'нет связи с сервером', status: 0, body: {} };
  }
}
