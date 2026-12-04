/**
 * GET /api/admin/agents/pulse/edits — приговор по правкам (план
 * самоулучшения, этап 5): влитые PR, назвавшие строку «Пульса», и стало ли
 * от них лучше. Только чтение, только числа: номер PR, ключ строки, даты,
 * числа снимков и приговор. Роль admin.
 *
 * Отдельный адрес, а не поле общего ответа «Пульса»: отказ GitHub или памяти
 * гасит только этот блок. Отказ — 200 с `success: false` и кодом: блок
 * покажет «не прочитано», а не пустой список (§4.0). Кэш на сервере 30 минут.
 * Правило и поля — lib/agents/pulse/pulse-edits.ts.
 */
import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/middleware';
import { readPulseEdits } from '@/lib/agents/pulse/pulse-edits-read';
import { EDIT_LOOKBACK_DAYS, type PulseEditsBody } from '@/lib/agents/pulse/pulse-edits';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  const read = await readPulseEdits();
  const body: PulseEditsBody = read.state === 'read'
    ? { success: true, measured_at: read.measured_at, lookback_days: EDIT_LOOKBACK_DAYS, edits: read.edits, tally: read.tally }
    : { success: false, error: 'Правки не прочитаны', code: read.code };
  return NextResponse.json(body);
}
