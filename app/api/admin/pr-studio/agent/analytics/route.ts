/**
 * GET /api/admin/pr-studio/agent/analytics?date1=YYYY-MM-DD&date2=YYYY-MM-DD&platform=
 *
 * Та же сводка, что вкладка «Аналитика» студии: визиты с UTM, привязка к
 * публикациям, визиты без меток по внешнему рефереру, итоги по площадкам и
 * дням. Счёт — loadAnalyticsRange → lib/pr-studio/analytics.ts. В ответе
 * только агрегаты, без персональных данных посетителей.
 *
 * Вход: Authorization: Bearer <CRON_SECRET>. Без секрета — 401.
 *
 *   curl -sS -H "Authorization: Bearer <CRON_SECRET>" \
 *     "https://vedarai.ru/api/admin/pr-studio/agent/analytics?date1=2026-12-01&date2=2026-12-26"
 */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { isRealDate, shiftDate } from '@/lib/analytics/kamchatka-day';
import { verifyCronSecret } from '@/lib/auth/cron';
import { requireAgentCron } from '@/lib/pr-studio/agent-auth';
import { AGENT_ANALYTICS_DAYS_MAX } from '@/lib/pr-studio/agent-publications';
import { loadAnalyticsRange } from '@/lib/pr-studio/analytics';
import { fail, reason } from '@/lib/pr-studio/http';

export const dynamic = 'force-dynamic';

/** Сторож периметра видит verifyCronSecret в файле роута; query до проверки отбрасывается. */
function denyUnlessAgent(req: NextRequest): NextResponse | null {
  const denied = requireAgentCron(req);
  if (denied) return denied;
  const headerOnly = { headers: req.headers, url: req.url.split('?')[0] ?? req.url };
  if (!verifyCronSecret(headerOnly)) return fail('Нужен заголовок Authorization: Bearer <CRON_SECRET>', 401);
  return null;
}

const Query = z.object({
  date1: z.string().min(1),
  date2: z.string().min(1),
  platform: z.string().min(1).max(100).nullable(),
});

function daysBetween(date1: string, date2: string): number {
  let n = 0;
  for (let d = date1; d <= date2; d = shiftDate(d, 1)) n += 1;
  return n;
}

export async function GET(req: NextRequest) {
  const denied = denyUnlessAgent(req);
  if (denied) return denied;
  const q = req.nextUrl.searchParams;
  const parsed = Query.safeParse({
    date1: q.get('date1') ?? '',
    date2: q.get('date2') ?? '',
    platform: q.get('platform') || null,
  });
  if (!parsed.success) return fail('Нужны date1 и date2 в виде YYYY-MM-DD', 400);
  const { date1, date2, platform } = parsed.data;
  if (!isRealDate(date1) || !isRealDate(date2)) return fail('date1 и date2 — YYYY-MM-DD', 400);
  if (date1 > date2) return fail('date1 позже date2', 400);
  if (daysBetween(date1, date2) > AGENT_ANALYTICS_DAYS_MAX) {
    return fail(`Период — не больше ${AGENT_ANALYTICS_DAYS_MAX} дней`, 400);
  }
  try {
    const data = await loadAnalyticsRange(date1, date2, platform);
    return NextResponse.json({ success: true, data: { date1, date2, ...data } });
  } catch (err) {
    console.error('[pr-studio/agent] аналитика не прочитана:', reason(err));
    return fail('Аналитика не прочитана', 500);
  }
}
