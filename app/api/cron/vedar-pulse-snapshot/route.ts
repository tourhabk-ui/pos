/**
 * GET /api/cron/vedar-pulse-snapshot (Authorization: Bearer <CRON_SECRET>)
 *
 * Память «Пульса Ведара» (этап 2.1 плана самоулучшения): раз в камчатские
 * сутки одна строка журнала прогонов с числами семи строк. Блок «Пульса»
 * сравнивает с ней живые числа через семь дней. Модель не зовётся.
 *
 * Зовут два планировщика: супервизор start.js (SAFETY_JOBS, раз в час) и
 * четвёртый шаг суточного cron-client-errors.yml. Аренда окна 60 мин не даёт
 * им прочитать «Пульс» дважды; второй за сутки прогон отвечает
 * `already_today` и ничего не пишет.
 *
 * Ответы — только числа и коды:
 *  - 200 `written` / `already_today` / `lease_held` / `switched_off`;
 *  - 502 `not_written` — снимок не записан («не запомнили», а не «чисел нет»).
 * `?dry=1` — прочитать числа без аренды и без записи.
 * Выключатель — `VEDAR_PULSE_MEMORY=off` в окружении приложения.
 */
import type { NextRequest } from 'next/server';
import { timingSafeCompare } from '@/lib/security/timing-safe';
import { getCronSecret, diagnoseCronAuth } from '@/lib/auth/cron';
import { claimCronWindow, shouldRun, leaseSkipBody } from '@/lib/agents/cron-lease';
import { kamchatkaToday } from '@/lib/seat-requests/core';
import { readVedarPulse } from '@/lib/agents/pulse/pulse-read';
import { rememberPulseIfDue } from '@/lib/agents/pulse/pulse-write';

export const dynamic = 'force-dynamic';
/** Восемь запросов по 3 с потолка каждый и одна запись — с запасом. */
export const maxDuration = 60;

const WINDOW_MIN = 60;

export async function GET(req: NextRequest) {
  const secret = getCronSecret(req);
  if (!process.env.CRON_SECRET) return Response.json({ error: 'CRON_SECRET not configured' }, { status: 500 });
  if (!timingSafeCompare(secret, process.env.CRON_SECRET)) {
    return Response.json({ error: 'Unauthorized', ...diagnoseCronAuth(req) }, { status: 401 });
  }

  if (process.env.VEDAR_PULSE_MEMORY === 'off') {
    return Response.json({ success: true, skipped: 'switched_off', note: 'память «Пульса» выключена: VEDAR_PULSE_MEMORY=off' });
  }

  const nowMs = Date.now();
  if (req.nextUrl.searchParams.get('dry') === '1') {
    try {
      const read = await readVedarPulse(nowMs);
      return Response.json({
        success: true,
        dry: true,
        pulse_date: kamchatkaToday(nowMs),
        values: read.signals.filter((s) => s.value !== null).length,
        unread: read.unavailable.map((u) => ({ source: u.source, code: u.code })),
      });
    } catch (err) {
      const raw = (err as { code?: unknown })?.code;
      const code = typeof raw === 'string' ? raw : 'нет SQLSTATE';
      console.error('[vedar-pulse-snapshot] сухое чтение не прошло', code);
      return Response.json({ success: false, dry: true, state: 'not_read', code }, { status: 502 });
    }
  }

  const lease = await claimCronWindow('vedar-pulse', WINDOW_MIN, 'external');
  if (!shouldRun(lease)) return Response.json(leaseSkipBody('vedar-pulse', WINDOW_MIN));

  const r = await rememberPulseIfDue(nowMs);
  if (r.state === 'not_written') {
    return Response.json({ success: false, ...r }, { status: 502 });
  }
  return Response.json({ success: true, ...r });
}
