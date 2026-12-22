/**
 * Запрос на действие мини-приложения — только со своей страницы.
 *
 * Сессия `vedar_miniapp` — cookie с SameSite=None (мини-приложение открыто во
 * фрейме web.max.ru), и браузер приложит её к запросу с любой чужой страницы.
 * Поэтому каждый POST /api/miniapp/*, который делает что-то по этой cookie,
 * требует JSON (форма и text/plain проходят без preflight) и свой Origin.
 *
 * До 22.12 проверка жила в /api/miniapp/partner, а «Прислать ваучер в чат MAX»
 * (#4463) её не звал: чужая страница могла слать человеку его же ваучер
 * (ревью безопасности #4463). Одна проверка на все двери; сторож —
 * tests/unit/miniapp-write-guard.test.ts.
 */
import type { NextRequest } from 'next/server';

export function writeAllowed(req: NextRequest): boolean {
  const ct = (req.headers.get('content-type') ?? '').toLowerCase();
  if (!ct.startsWith('application/json')) return false;
  const site = req.headers.get('sec-fetch-site');
  if (site && site !== 'same-origin' && site !== 'none') return false;
  const origin = req.headers.get('origin');
  if (origin) {
    try {
      const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host');
      if (!host || new URL(origin).host !== host) return false;
    } catch (err) {
      console.error('[miniapp] Origin не разобрался:', err instanceof Error ? err.name : 'unknown');
      return false;
    }
  }
  return true;
}
