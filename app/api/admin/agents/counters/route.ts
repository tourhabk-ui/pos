/**
 * GET /api/admin/agents/counters — счётчики 7 и 30 дней по всем записям
 * cron-реестра: запуски и (где есть таблица) отправки людям.
 * Только чтение, только числа, без ПД. Роль admin.
 * Кэш на сервере 5 минут; ?fresh=1 (кнопка «обновить») — не чаще раза в 30 с.
 * Отказ одного источника — «нет данных» у его агента и запись в `unavailable`;
 * 500 — только если не прочиталось ничего (нет соединения, транзакции).
 */

import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/middleware';
import { WINDOW_LONG_DAYS, WINDOW_SHORT_DAYS } from '@/lib/agents/agents-outreach-counters';
import { readAgentsOutreachCountersCached } from '@/lib/agents/agents-outreach-counters-read';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  const fresh = request.nextUrl.searchParams.get('fresh') === '1';
  try {
    const { value, cached } = await readAgentsOutreachCountersCached({ fresh });
    return NextResponse.json({
      success: true,
      windows: { days_short: WINDOW_SHORT_DAYS, days_long: WINDOW_LONG_DAYS },
      measured_at: value.measured_at,
      cached,
      runs_available: value.runs_available,
      unavailable: value.unavailable,
      count: value.items.length,
      items: value.items,
    });
  } catch (err) {
    const raw = (err as { code?: unknown })?.code;
    const code = typeof raw === 'string' ? raw : 'нет SQLSTATE';
    console.error('[agents-counters] счётчики не прочитаны', code);
    // Текст ошибки PostgreSQL наружу не отдаём — только код.
    return NextResponse.json(
      { success: false, error: 'Счётчики не прочитаны', code },
      { status: 500 },
    );
  }
}
