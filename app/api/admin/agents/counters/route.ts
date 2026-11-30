/**
 * GET /api/admin/agents/counters — счётчики 7 и 30 дней по всем записям
 * cron-реестра: запуски и (где есть таблица) доставка до людей.
 * Только чтение, только числа, без ПД. Роль admin.
 */

import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/middleware';
import { WINDOW_LONG_DAYS, WINDOW_SHORT_DAYS } from '@/lib/agents/agents-outreach-counters';
import { readAgentsOutreachCounters } from '@/lib/agents/agents-outreach-counters-read';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const items = await readAgentsOutreachCounters();
    return NextResponse.json({
      success: true,
      windows: { days_short: WINDOW_SHORT_DAYS, days_long: WINDOW_LONG_DAYS },
      count: items.length,
      items,
    });
  } catch (err) {
    const code = (err as { code?: string }).code;
    console.error('[agents-counters] счётчики не прочитаны', code ?? '', err instanceof Error ? err.message : err);
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Ошибка БД' },
      { status: 500 },
    );
  }
}
