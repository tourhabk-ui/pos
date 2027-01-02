/**
 * Общая для чтений Пульса пауза после исчерпания лимита GitHub.
 * Основной API и поиск считаются отдельно. Содержимое ответов не журналируется.
 */
type Resource = 'core' | 'search';
const blocked = new Map<Resource, { until: number; status: number }>();

let lastRetryAt: number | null = null;

function resourceOf(url: string): Resource {
  return url.includes('/search/') ? 'search' : 'core';
}

function header(res: Response, name: string): string | null {
  return res.headers && typeof res.headers.get === 'function' ? res.headers.get(name) : null;
}

export function pulseLimitBlocked(url: string): string | null {
  const key = resourceOf(url);
  const b = blocked.get(key);
  if (!b) return null;
  if (Date.now() >= b.until) {
    blocked.delete(key);
    return null;
  }
  return 'github_http_' + b.status;
}

/** Запомнить отказ по лимиту; вернуть код HTTP, как и прежде. */
export async function pulseGitHubFailure(url: string, res: Response): Promise<string> {
  const code = 'github_http_' + res.status;
  if (res.status !== 403 && res.status !== 429) return code;
  const remaining = header(res, 'x-ratelimit-remaining');
  const retryAfter = header(res, 'retry-after');
  let secondary = false;
  if (remaining !== '0' && retryAfter === null && res.status === 403) {
    try {
      const body = await res.clone().json() as { message?: unknown };
      secondary = typeof body?.message === 'string' && /rate limit|abuse detection/i.test(body.message);
    } catch {
      console.error('[vedar-pulse] GitHub: причина отказа 403 не разобрана', resourceOf(url));
    }
  }
  if (remaining === '0' || retryAfter !== null || secondary || res.status === 429) {
    const now = Date.now();
    const reset = Number(header(res, 'x-ratelimit-reset')) * 1000;
    const retry = Number(retryAfter) * 1000;
    let until = now + 60_000;
    if (retryAfter !== null && Number.isFinite(retry) && retry > 0) until = now + retry;
    else if (remaining === '0' && Number.isFinite(reset) && reset > now) until = reset;
    until = Math.min(until, now + 60 * 60_000);
    const resource = resourceOf(url);
    lastRetryAt = Math.max(lastRetryAt && lastRetryAt > now ? lastRetryAt : 0, until);
    blocked.set(resource, { until, status: res.status });
    console.error('[vedar-pulse] GitHub: превышен лимит запросов', resource, res.status, new Date(until).toISOString());
  }
  return code;
}

/** Когда можно перечитать данные после отказа по лимиту. */
export function pulseRateRetryAt(failed: boolean): number | null {
  return failed && lastRetryAt !== null && lastRetryAt > Date.now() ? lastRetryAt : null;
}

export function clearPulseGitHubLimit(): void {
  blocked.clear();
  lastRetryAt = null;
}
