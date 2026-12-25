/**
 * GET /api/cron/partner-channel-watch — наблюдение за Telegram-каналами
 * партнёров. Bearer CRON_SECRET. Раз в сутки, шагом в cron-operator-site-audit.yml.
 *
 * Слово владельца 25.12: «дать задание кто у нас отслеживает партнеров»
 * (#4580). Партнёр объявил в канале новую цену облёта, а наблюдение читало
 * только сайты. Здесь читается публичная лента канала из карточки партнёра;
 * новый или исправленный пост с ценой, датой или названием его тура идёт
 * владельцу в Telegram и в задачу партнёра. Туры наблюдение не правит.
 * Правила — lib/partners/channel-watch.ts, прогон — channel-watch-run.ts.
 *
 * Три исхода, а не два (§4.0): есть посты про туры, таких постов нет и
 * «ленту прочитать не смог» — последний пишется в журнал и после второго
 * подряд отказа доходит до владельца.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getCronSecret } from '@/lib/auth/cron';
import { timingSafeCompare } from '@/lib/security/timing-safe';
import { logAgentRun } from '@/lib/agents/run-logger';
import { runChannelWatch } from '@/lib/partners/channel-watch-run';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || !timingSafeCompare(getCronSecret(request) ?? '', secret)) {
    if (!secret) console.error('[partner-channel-watch] CRON_SECRET не настроен: наблюдение не выполнится');
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const started_at = new Date();
  try {
    const result = await runChannelWatch();
    void logAgentRun({
      agent_id: 'partner-channel-watch', status: 'success', started_at,
      duration_ms: Date.now() - started_at.getTime(),
      items_processed: result.read,
      metadata: { events: result.events, deferred: result.deferred, skipped: result.skipped.length, notified: result.notified?.ok ?? null },
    });
    return NextResponse.json({
      success: true,
      read: result.read,
      // Ноль каналов — не «постов нет»: значит, у партнёров с турами на витрине
      // канал в карточке не записан или записан ссылкой, которую читать нельзя (§4.0).
      note: result.read === 0 ? 'ни одного канала под наблюдением: публичный канал в карточках партнёров не записан' : undefined,
      events: result.events,
      deferred: result.deferred,
      skipped: result.skipped.map((s) => ({ partner: s.partnerName, reason: s.reason })),
      notified: result.notified,
      reports: result.reports,
      // Задачи по партнёрам: их заводит в GitHub тот же скрипт, что по сайтам.
      issues: result.issues,
    });
  } catch (err) {
    const code = (err as { code?: string }).code;
    console.error('[partner-channel-watch] отказ:', code ?? (err instanceof Error ? err.message : err));
    void logAgentRun({
      agent_id: 'partner-channel-watch', status: 'failed', started_at,
      duration_ms: Date.now() - started_at.getTime(), errors_count: 1,
      error_msg: err instanceof Error ? err.message.slice(0, 200) : 'отказ',
    });
    return NextResponse.json({ error: 'Наблюдение за каналами партнёров не выполнено', sqlstate: code ?? null }, { status: 500 });
  }
}
