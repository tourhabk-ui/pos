/**
 * GET /api/planner/self-places?month=8 — места из базы для самостоятельного
 * дня (lib/planner/self-fill), Планер 2.0 этап 1 (слово владельца «го», 18.12).
 * Нужны чипу «Убрать свободные дни» и заполнению пустых дней на экране.
 * Только после входа, как весь планер. Ничего не пишет.
 * База не ответила — { places: null }: экран говорит «не смогли», а не
 * показывает выдуманное место (§4.0).
 */
import { NextRequest, NextResponse } from 'next/server';
import { plannerSession } from '@/lib/planner/require-session';
import { createRateLimiter, getClientIp } from '@/lib/rate-limit';
import { fetchSelfFillPlaces } from '@/lib/planner/self-fill';

export const dynamic = 'force-dynamic';

const limiter = createRateLimiter({ windowMs: 60_000, max: 30 });

export async function GET(req: NextRequest) {
  const session = await plannerSession(req);
  if (session instanceof NextResponse) return session;
  if (!limiter.check(getClientIp(req.headers))) {
    return NextResponse.json({ success: false, error: 'Слишком много запросов' }, { status: 429 });
  }
  const raw = Number(req.nextUrl.searchParams.get('month') ?? '');
  const month = Number.isInteger(raw) && raw >= 1 && raw <= 12 ? raw : new Date().getUTCMonth() + 1;
  const places = await fetchSelfFillPlaces(month, 24);
  return NextResponse.json({ success: true, places });
}
