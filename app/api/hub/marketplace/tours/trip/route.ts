/**
 * GET /api/hub/marketplace/tours/trip?from=YYYY-MM-DD&to=YYYY-MM-DD
 * Какие туры каталога помещаются в дни поездки (lib/tours/trip-window).
 * Публичный, только чтение: id туров витрины и дата выезда, без числа мест.
 */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { kamchatkaDate } from '@/lib/analytics/kamchatka-day';
import { createRateLimiter, getTrustedClientIp } from '@/lib/rate-limit';
import { loadToursForTrip } from '@/lib/tours/trip-dates';
import { TRIP_MAX_DAYS, tripWindow } from '@/lib/tours/trip-window';

export const dynamic = 'force-dynamic';

const limiter = createRateLimiter({ windowMs: 60_000, max: 30 });
const Query = z.object({ from: z.string().max(10), to: z.string().max(10) });

export async function GET(req: NextRequest) {
  if (!limiter.check(getTrustedClientIp(req.headers))) {
    return NextResponse.json({ success: false, error: 'Слишком много запросов. Попробуйте через минуту.' }, { status: 429 });
  }
  const parsed = Query.safeParse(Object.fromEntries(new URL(req.url).searchParams));
  const trip = parsed.success ? tripWindow(parsed.data.from, parsed.data.to, kamchatkaDate(new Date())) : null;
  if (!trip) {
    return NextResponse.json({ success: false, error: `Укажите даты поездки: не раньше сегодня и не длиннее ${TRIP_MAX_DAYS} дней` }, { status: 400 });
  }
  const found = await loadToursForTrip(trip);
  if (found.state === 'failed') {
    return NextResponse.json({ success: false, error: 'Не удалось проверить даты туров. Попробуйте ещё раз.' }, { status: 503 });
  }
  const res = NextResponse.json({ success: true, from: trip.from, to: trip.to, tours: found.tours });
  res.headers.set('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=120');
  return res;
}
