/**
 * GET/POST /api/miniapp/partner — кабинеты ролей мини-приложения (P1b, блок 2).
 *
 * GET  ?role=guide|operator|stay|carrier[&month=YYYY-MM][&resource=…] — экран роли и календарь.
 * POST { role, action, date?, resource? } — 1 тап: закрыть/открыть день,
 *      «занято/свободно» жилья, клетка проката, машина «на линии / снята».
 * Вход — только сессия мини-приложения (cookie vedar_miniapp) внутри роута;
 * POST принимается только как JSON со своего origin. Ответы не кэшируются.
 * Логика — lib/miniapp/partner.ts.
 */
import type { NextRequest } from 'next/server';
import { query } from '@/lib/database';
import { createRateLimiter, getTrustedClientIp } from '@/lib/rate-limit';
import { json } from '@/lib/miniapp/respond';
import { isPartnerRole, parseWrite, readPartnerView, writePartner } from '@/lib/miniapp/partner';

export const dynamic = 'force-dynamic';

const limiter = createRateLimiter({ windowMs: 60_000, max: 120 });

/** JSON и свой origin: чужая страница не переключит день партнёра через cookie (SameSite=None). */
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
      console.error('[miniapp/partner] Origin не разобрался:', err instanceof Error ? err.name : 'unknown');
      return false;
    }
  }
  return true;
}

export async function GET(req: NextRequest) {
  if (!limiter.check(getTrustedClientIp(req.headers))) return json({ outcome: 'rate_limited' }, 429);
  const sp = req.nextUrl.searchParams;
  const role = sp.get('role');
  if (!isPartnerRole(role)) return json({ outcome: 'bad_request' }, 400);
  try {
    const view = await readPartnerView(req.headers, { role, month: sp.get('month'), resource: sp.get('resource') }, { query });
    return json(view);
  } catch (err) {
    console.error('[miniapp/partner] GET не собрался:', err instanceof Error ? err.name : 'unknown');
    return json({ outcome: 'failed', role });
  }
}

export async function POST(req: NextRequest) {
  if (!limiter.check(getTrustedClientIp(req.headers))) return json({ outcome: 'rate_limited' }, 429);
  if (!writeAllowed(req)) return json({ outcome: 'bad_request' }, 415);
  let body: unknown = null;
  try {
    const text = await req.text();
    body = text.length <= 2000 ? JSON.parse(text) : null;
  } catch (err) {
    console.error('[miniapp/partner] тело запроса не разобралось:', err instanceof Error ? err.name : 'unknown');
  }
  const input = parseWrite(body);
  if (!input) return json({ outcome: 'bad_request' }, 400);
  try {
    const r = await writePartner(req.headers, input, { query });
    const status = r.outcome === 'guest' ? 401 : r.outcome === 'not_partner' ? 403 : r.outcome === 'failed' ? 503
      : r.outcome === 'bad_request' || r.outcome === 'past' || r.outcome === 'locked' ? 409 : 200;
    return json(r, status);
  } catch (err) {
    console.error('[miniapp/partner] POST не выполнился:', err instanceof Error ? err.name : 'unknown');
    return json({ outcome: 'failed' }, 503);
  }
}
