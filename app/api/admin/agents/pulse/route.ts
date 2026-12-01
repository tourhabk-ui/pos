/**
 * GET /api/admin/agents/pulse — «Пульс Ведара»: семь сигналов «что сломано /
 * чего нет» из существующих таблиц. Только чтение, только числа, без текстов и
 * ПД. Роль admin.
 *
 * Кэш на сервере 10 минут; ?fresh=1 (кнопка «Обновить») — не чаще раза в минуту.
 * `memory` — состояние памяти «Пульса» (этап 2.1): с какого дня, последний
 * снимок или код отказа. Колонка «7 дней назад» — поле `past` у каждой строки.
 * Отказ одного источника — «нет данных» у его строки и запись в `unavailable`.
 * Отказали все семь по отдельности — всё равно 200: транзакция жива, отказ
 * назван у каждой строки. 500 — только если не прочиталось ничего (нет
 * соединения, транзакции); наружу — код, без текста ошибки PostgreSQL.
 */

import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/middleware';
import { readVedarPulseCached } from '@/lib/agents/pulse/pulse-read';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  const fresh = request.nextUrl.searchParams.get('fresh') === '1';
  try {
    const { value, cached } = await readVedarPulseCached({ fresh });
    return NextResponse.json({
      success: true,
      measured_at: value.measured_at,
      cached,
      unavailable: value.unavailable,
      signals: value.signals,
      memory: value.memory,
    });
  } catch (err) {
    const raw = (err as { code?: unknown })?.code;
    const code = typeof raw === 'string' ? raw : 'нет SQLSTATE';
    console.error('[vedar-pulse] пульс не прочитан', code);
    return NextResponse.json(
      { success: false, error: 'Пульс не прочитан', code },
      { status: 500 },
    );
  }
}
