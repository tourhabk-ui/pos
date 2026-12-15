/**
 * POST /api/planner/lodging-nearby — «Где переночевать рядом» по дням плана.
 *
 * Тело: { days: [{ day, places: [{ lat, lng }] }] } — только номера дней и
 * координаты мест. Персональных данных не принимает и не отдаёт.
 * Пока выключен флаг PLANNER_LODGING_ENABLED или не задан SUTOCHNO_ERID,
 * отвечает { enabled: false, days: [] } и в базу не ходит.
 * Вход — как у остальных API планера (lib/planner/require-session).
 */

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { plannerSession } from '@/lib/planner/require-session';
import { createRateLimiter, getClientIp } from '@/lib/rate-limit';
import { lodgingGate } from '@/lib/lodging/planner-nearby';
import { plannerLodgingForDays } from '@/lib/lodging/planner-nearby-data';

export const dynamic = 'force-dynamic';

const limiter = createRateLimiter({ windowMs: 60_000, max: 30 });

const Schema = z.object({
  days: z.array(z.object({
    day: z.number().int().min(1).max(60),
    places: z.array(z.object({
      lat: z.number().min(-90).max(90),
      lng: z.number().min(-180).max(180),
    })).min(1).max(10),
  })).max(40),
});

export async function POST(req: NextRequest) {
  const session = await plannerSession(req);
  if (session instanceof NextResponse) return session;
  if (!limiter.check(getClientIp(req.headers))) {
    return NextResponse.json({ success: false, error: 'Слишком много запросов' }, { status: 429 });
  }
  if (!lodgingGate().show) {
    return NextResponse.json({ success: true, data: { enabled: false, erid: null, days: [] } });
  }
  let body: unknown;
  try { body = await req.json(); } catch {
    return NextResponse.json({ success: false, error: 'Некорректный JSON' }, { status: 400 });
  }
  const parsed = Schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: 'Некорректные параметры' }, { status: 400 });
  }
  try {
    const data = await plannerLodgingForDays(parsed.data.days);
    return NextResponse.json({ success: true, data });
  } catch (err) {
    console.error('[planner/lodging-nearby]', err instanceof Error ? err.message : err);
    // Сбой — блока нет, а не пустой блок.
    return NextResponse.json({ success: true, data: { enabled: false, erid: null, days: [] } });
  }
}
