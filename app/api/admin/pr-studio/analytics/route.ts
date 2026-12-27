/**
 * GET /api/admin/pr-studio/analytics?days=7|30|90&platform=<код> — сводка
 * публикаций, переходов по UTM, переходов без меток по внешнему сайту,
 * целевых шагов, цитирования ИИ и обхода роботами.
 */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth/middleware';
import { loadAnalytics } from '@/lib/pr-studio/analytics';
import { fail } from '@/lib/pr-studio/http';

export const dynamic = 'force-dynamic';

const Query = z.object({
  days: z.enum(['7', '30', '90']).default('30').transform((v) => Number(v) as 7 | 30 | 90),
  platform: z.string().min(1).max(100).nullable().default(null),
});

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (auth instanceof NextResponse) return auth;
  const q = req.nextUrl.searchParams;
  const parsed = Query.safeParse({ days: q.get('days') ?? undefined, platform: q.get('platform') || null });
  if (!parsed.success) return fail('Период — 7, 30 или 90 дней', 400);
  // Каждый блок отвечает за себя: «не прочитался» приходит в данных, а не кодом 500.
  return NextResponse.json({ success: true, data: await loadAnalytics(parsed.data.days, parsed.data.platform) });
}
