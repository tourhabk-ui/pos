/**
 * GET /api/admin/agents/pulse/loop — петля самоулучшения: пять шагов от замера
 * до приговора, где она разорвана, и счёт самоулучшений (слово владельца 04.12
 * «мне важно чтоб пульс показывал rsi»). Только чтение, только числа и слова
 * шагов. Роль admin.
 *
 * Отдельный адрес, а не поле общего ответа «Пульса»: отказ GitHub гасит только
 * этот блок. Отказ чтения целиком — 200 с `success: false` и кодом: блок
 * покажет «не прочитано», а не «петля замкнута» (§4.0). Кэш — у источников
 * (GitHub и приговор по правке, 30 минут).
 * Правило — lib/agents/pulse/pulse-loop.ts.
 */
import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/middleware';
import { readPulseLoopFull } from '@/lib/agents/pulse/pulse-loop-read';
import type { PulseLoopBody } from '@/lib/agents/pulse/pulse-loop';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  let body: PulseLoopBody;
  try {
    const read = await readPulseLoopFull();
    body = { success: true, measured_at: read.measured_at, loop: read.loop, self: read.self };
  } catch (err) {
    // Читатель сам не бросает; сюда попадает только поломка расчёта.
    console.error('[vedar-pulse] петля не рассужена', err instanceof Error ? err.name : 'ошибка');
    body = { success: false, error: 'Петля не прочитана', code: 'compute_error' };
  }
  return NextResponse.json(body);
}
