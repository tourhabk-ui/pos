/**
 * GET/POST /api/miniapp/me — кто открыл мини-приложение и его роли (P1a).
 *
 * GET: активная сессия (cookie vedar_miniapp) или свежая initData в
 * заголовках x-vedar-init-data / x-vedar-platform.
 * POST: то же, плюс initData и platform в JSON-теле — по валидной initData
 * выдаётся HttpOnly-сессия на 4 часа (SameSite=None; Secure; Path=/).
 * Без авторизации и вне MAX — 200 { outcome: 'anonymous' }, без 500.
 * Логика — lib/miniapp/me.ts.
 */
import type { NextRequest } from 'next/server';
import { query } from '@/lib/database';
import { createRateLimiter, getTrustedClientIp } from '@/lib/rate-limit';
import { resolveMiniappMe } from '@/lib/miniapp/me';
import { MINIAPP_INIT_HEADER } from '@/lib/miniapp/my-trip';
import { sessionClearCookie, sessionSetCookie, MINIAPP_SESSION_TTL_SEC } from '@/lib/miniapp/session';
import { json } from '@/lib/miniapp/respond';

export const dynamic = 'force-dynamic';

const limiter = createRateLimiter({ windowMs: 60_000, max: 60 });

/**
 * Подпись из тела принимается только как JSON: HTML-форма с чужого сайта
 * умеет слать лишь form/text-plain, а JSON с чужого origin не пройдёт
 * preflight. Так чужая страница не подложит свою сессию (Bugbot, PR #4457).
 * Заголовки x-vedar-* форма тоже выставить не может.
 */
export function bodyAllowed(req: NextRequest): boolean {
  const ct = (req.headers.get('content-type') ?? '').toLowerCase();
  return ct.startsWith('application/json');
}

async function handle(req: NextRequest, body: { initData?: unknown; platform?: unknown } | null) {
  if (!limiter.check(getTrustedClientIp(req.headers))) return json({ outcome: 'rate_limited' }, 429);
  try {
    const { me, setCookie, clearCookie } = await resolveMiniappMe(req.headers, body, { query });
    const res = json(me);
    if (setCookie) res.headers.append('Set-Cookie', sessionSetCookie(setCookie.token, MINIAPP_SESSION_TTL_SEC));
    else if (clearCookie) res.headers.append('Set-Cookie', sessionClearCookie());
    return res;
  } catch (err) {
    console.error('[miniapp/me] ответ не собрался:', err instanceof Error ? err.name : 'unknown');
    return json({ outcome: 'anonymous', via: null, platform: null, linked: false, roles: ['tourist'], partner: false, home: null, reason: 'failed' });
  }
}

export async function GET(req: NextRequest) {
  return handle(req, null);
}

export async function POST(req: NextRequest) {
  let body: { initData?: unknown; platform?: unknown } | null = null;
  try {
    const text = await req.text();
    body = text && bodyAllowed(req) ? (JSON.parse(text) as { initData?: unknown; platform?: unknown }) : null;
  } catch (err) {
    // Пустое или битое тело — считаем, что подписи в теле нет.
    console.error('[miniapp/me] тело запроса не разобралось:', err instanceof Error ? err.name : 'unknown');
  }
  return handle(req, body && typeof body === 'object' ? body : null);
}
