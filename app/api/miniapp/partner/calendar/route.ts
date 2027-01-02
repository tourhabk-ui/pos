/**
 * GET/POST /api/miniapp/partner/calendar — календарь занятости в /m (#5013).
 *
 * GET ?role=operator|guide[&month=YYYY-MM] — месяц; &part=warnings — дни под
 * предупреждениями (отдельно: они не задерживают календарь). POST —
 * предпросмотр закрытия, закрытие, «Открыть снова».
 * Вход — только сессия мини-приложения; POST — JSON со своего origin. Ответы
 * не кэшируются: в списке заявок могут быть имена туристов владельца.
 */
import type { NextRequest } from 'next/server';
import { query } from '@/lib/database';
import { createRateLimiter, getTrustedClientIp } from '@/lib/rate-limit';
import { json } from '@/lib/miniapp/respond';
import { readCalendar, readWarnings, writeCalendar } from '@/lib/miniapp/closures';
import { writeAllowed } from '@/lib/miniapp/write-guard';
import { CalendarWrite } from '@/lib/tours/closures/schema';

export const dynamic = 'force-dynamic';

const limiter = createRateLimiter({ windowMs: 60_000, max: 120 });
const STATUS: Readonly<Record<string, number>> = { guest: 401, not_partner: 403, not_found: 404, refused: 409, changed: 409, failed: 503 };
const reply = (r: { outcome: string }) => json(r, STATUS[r.outcome] ?? 200);

export async function GET(req: NextRequest) {
  if (!limiter.check(getTrustedClientIp(req.headers))) return json({ outcome: 'rate_limited' }, 429);
  const sp = req.nextUrl.searchParams;
  const role = sp.get('role');
  if (role !== 'operator' && role !== 'guide') return json({ outcome: 'bad_request' }, 400);
  const read = sp.get('part') === 'warnings' ? readWarnings : readCalendar;
  return reply(await read(req.headers, { role, month: sp.get('month') }, { query }));
}

export async function POST(req: NextRequest) {
  if (!limiter.check(getTrustedClientIp(req.headers))) return json({ outcome: 'rate_limited' }, 429);
  if (!writeAllowed(req)) return json({ outcome: 'bad_request' }, 415);
  const text = await req.text();
  let body: unknown = null;
  try {
    body = Buffer.byteLength(text) <= 2000 ? JSON.parse(text) : null;
  } catch (err) {
    console.error('[miniapp/calendar] тело запроса не разобралось:', err instanceof Error ? err.name : 'unknown');
  }
  const input = CalendarWrite.safeParse(body);
  if (!input.success) return json({ outcome: 'bad_request' }, 400);
  return reply(await writeCalendar(req.headers, input.data, { query }));
}
