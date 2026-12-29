/**
 * GET /api/admin/analytics/day-summary — четыре числа суток для обзора
 * админки: люди, MCP, A2A, Кузьмич (слово владельца 22.10). Сегодня и вчера
 * по Камчатке. Правила счёта и исходы — lib/analytics/day-summary.
 *
 * `?days=7|30|90` — то же за последние N камчатских дней против N дней перед ними
 * (слово владельца 29.12). Без параметра — сутки. Границы задаёт Камчатка, а не клиент.
 */
import { z } from 'zod';
import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/middleware';
import { readDaySummary } from '@/lib/analytics/day-summary';
import { SUMMARY_DAYS } from '@/lib/analytics/day-summary-types';

export const dynamic = 'force-dynamic';

const Days = z.coerce.number().pipe(z.literal([...SUMMARY_DAYS])).default(1);

export async function GET(request: NextRequest) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;
  const days = Days.safeParse(request.nextUrl.searchParams.get('days') ?? undefined);
  if (!days.success) return NextResponse.json({ success: false, error: 'Период — 1, 7, 30 или 90 дней' }, { status: 400 });
  // Каждое число читается отдельно и отказывает отдельно (readDaySummary не
  // бросает): ответ 200 и при отказе одного запроса, с ошибкой в его поле.
  const data = await readDaySummary(new Date(), days.data);
  return NextResponse.json({ success: true, data });
}
