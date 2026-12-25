/**
 * GET /api/cron/partner-site-watch — наблюдение за сайтами партнёров.
 * Bearer CRON_SECRET. Раз в сутки, шагом в cron-operator-site-audit.yml.
 *
 * Слово владельца 22.10: «нам нужно проверять сайты партнеров на изменение»;
 * на вопросы — «сообщать мне», «всех с сайтом, сами». Туры партнёров у нас
 * собраны с их сайтов: партнёр поменял у себя цену или снял тур — наша
 * карточка стала неправдой (§0). Здесь читается главная каждого партнёра с
 * сайтом и страницы-источники его туров на витрине, видимый текст сверяется с
 * прошлым разом, и владелец получает в Telegram, что изменилось и какие наши
 * туры задеты. Правила — lib/partners/site-watch.ts, прогон — site-watch-run.ts.
 *
 * Тем же прогоном читаются публичные Telegram-каналы партнёров (слово
 * владельца 25.12, #4580): новый пост с ценой, датой или названием тура —
 * владельцу и в задачу партнёра. Правила — lib/partners/channel-watch.ts,
 * прогон — channel-watch-run.ts. Отказ чтения каналов сверку сайтов не
 * отменяет: он назван в ответе полем `channels.error`, и шаг задач в
 * workflow на нём краснеет.
 *
 * Три исхода, а не два (§4.0): «изменилось», «без перемен» и «не смог
 * прочитать» — последний не выдаётся за «без перемен», он пишется снимком и
 * после второго подряд отказа доходит до владельца.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getCronSecret } from '@/lib/auth/cron';
import { timingSafeCompare } from '@/lib/security/timing-safe';
import { logAgentRun } from '@/lib/agents/run-logger';
import { runSiteWatch } from '@/lib/partners/site-watch-run';
import { runChannelWatch, type ChannelWatchResult } from '@/lib/partners/channel-watch-run';
import { mergePartnerIssues } from '@/lib/partners/channel-watch';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || !timingSafeCompare(getCronSecret(request) ?? '', secret)) {
    if (!secret) console.error('[partner-site-watch] CRON_SECRET не настроен: наблюдение не выполнится');
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const started_at = new Date();
  try {
    const result = await runSiteWatch();
    const failed = result.reports.filter((r) => r.outcome === 'failed').length;
    // Каналы — своим исходом: их отказ не выдаётся ни за «постов нет», ни за отказ сайтов.
    let channels: ChannelWatchResult | null = null;
    let channelsError: string | null = null;
    try {
      channels = await runChannelWatch();
    } catch (err) {
      const code = (err as { code?: string }).code;
      channelsError = code ? `SQLSTATE ${code}` : (err instanceof Error ? err.message.slice(0, 200) : 'отказ');
      console.error('[partner-site-watch] каналы партнёров не прочитаны:', channelsError);
    }
    void logAgentRun({
      agent_id: 'partner-site-watch', status: 'success', started_at,
      duration_ms: Date.now() - started_at.getTime(),
      items_processed: result.pages,
      metadata: {
        events: result.events, failed, notified: result.notified?.ok ?? null,
        channels: channels ? { read: channels.read, events: channels.events } : { error: channelsError },
      },
    });
    return NextResponse.json({
      success: true,
      pages: result.pages,
      // Ноль страниц — не «всё спокойно»: значит, партнёров с сайтом и турами на
      // витрине в базе не нашлось, и наблюдать нечего (§4.0).
      note: result.pages === 0 ? 'ни одной страницы под наблюдением: партнёров с сайтом и турами на витрине не нашлось' : undefined,
      events: result.events,
      notified: result.notified,
      reports: result.reports,
      // Задачи по партнёрам: их заводит в GitHub workflow наблюдения (слово владельца 05.12).
      // Одна задача на партнёра: изменился и сайт, и канал — тексты сложены.
      issues: mergePartnerIssues(result.issues, channels?.issues ?? []),
      // Каналы партнёров: error не null — ленты не читались вовсе, это не «постов нет».
      channels: channels
        ? {
          read: channels.read, events: channels.events, reports: channels.reports,
          skipped: channels.skipped, notified: channels.notified, error: null,
        }
        : { read: 0, events: {}, reports: [], skipped: [], notified: null, error: channelsError },
    });
  } catch (err) {
    const code = (err as { code?: string }).code;
    console.error('[partner-site-watch] отказ:', code ?? (err instanceof Error ? err.message : err));
    void logAgentRun({
      agent_id: 'partner-site-watch', status: 'failed', started_at,
      duration_ms: Date.now() - started_at.getTime(), errors_count: 1,
      error_msg: err instanceof Error ? err.message.slice(0, 200) : 'отказ',
    });
    return NextResponse.json({ error: 'Наблюдение за сайтами партнёров не выполнено', sqlstate: code ?? null }, { status: 500 });
  }
}
