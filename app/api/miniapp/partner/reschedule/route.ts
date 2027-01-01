/**
 * GET/POST /api/miniapp/partner/reschedule — перенос выезда в /m (#5013).
 *
 * GET без параметров — выезды сегодня и завтра с обстановкой и заявки
 * «перенос»; GET ?offer=…[&month=YYYY-MM] — шаг предложения. POST — начать,
 * выбрать даты, отменить, отправить, подтвердить, предложить другую дату.
 * Вход — только сессия мини-приложения; POST — JSON со своего origin. Ответы
 * не кэшируются: в них могут быть имена туристов владельца.
 */
import type { NextRequest } from 'next/server';
import { query } from '@/lib/database';
import { createRateLimiter, getTrustedClientIp } from '@/lib/rate-limit';
import { json } from '@/lib/miniapp/respond';
import { MoveWrite, readMove, readToday, writeMove } from '@/lib/miniapp/reschedule';
import { writeAllowed } from '@/lib/miniapp/write-guard';

export const dynamic = 'force-dynamic';

const limiter = createRateLimiter({ windowMs: 60_000, max: 120 });
const STATUS: Readonly<Record<string, number>> = { guest: 401, not_partner: 403, owner_only: 403, not_found: 404, refused: 409, failed: 503 };
const reply = (r: { outcome: string }) => json(r, STATUS[r.outcome] ?? 200);

export async function GET(req: NextRequest) {
  if (!limiter.check(getTrustedClientIp(req.headers))) return json({ outcome: 'rate_limited' }, 429);
  const offer = req.nextUrl.searchParams.get('offer');
  return reply(offer
    ? await readMove(req.headers, { offer, month: req.nextUrl.searchParams.get('month') }, { query })
    : await readToday(req.headers, { query }));
}

export async function POST(req: NextRequest) {
  if (!limiter.check(getTrustedClientIp(req.headers))) return json({ outcome: 'rate_limited' }, 429);
  if (!writeAllowed(req)) return json({ outcome: 'bad_request' }, 415);
  const text = await req.text();
  let body: unknown = null;
  try {
    body = text.length <= 2000 ? JSON.parse(text) : null;
  } catch (err) {
    console.error('[miniapp/reschedule] тело запроса не разобралось:', err instanceof Error ? err.name : 'unknown');
  }
  const input = MoveWrite.safeParse(body);
  if (!input.success) return json({ outcome: 'bad_request' }, 400);
  return reply(await writeMove(req.headers, input.data, { query }));
}
