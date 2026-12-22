/**
 * GET /api/cron/followups?secret=<CRON_SECRET>
 *
 * Обрабатывает очередь follow-up напоминаний.
 * Отправляет администратору напоминание связаться с туристом.
 * Имя и телефон туриста — ПД, поэтому уведомление идёт в MAX через sendPdAlert;
 * в Telegram при недоступности MAX уходит заглушка без ПД.
 *
 * С 21:00 до 09:00 по Камчатке (тихие часы, lib/crm/reminder-schedule) прогон
 * ничего не шлёт и очередь не трогает — ночные напоминания уходят утром.
 *
 * Запускать каждые 30 минут (GitHub Actions: cron-safety-heartbeat.yml, шаг
 * «Trigger follow-up reminders» — до 20.09 был отдельным файлом cron-leads.yml).
 */
import { NextRequest, NextResponse } from 'next/server';
import { oneLine } from '@/lib/security/one-line';
import { pool } from '@/lib/db-pool';
import { LEAD_FOLLOWUP_CLOSED_STATUSES } from '@/lib/types/statuses';
import { legacyAtManagerSql } from '@/lib/leads/followup-scope';
import { timingSafeCompare } from '@/lib/security/timing-safe';
import { getCronSecret } from '@/lib/auth/cron';
import { sendPdAlert } from '@/lib/notifications/pd-alert';
import { AI_SCORE_LABEL } from '@/lib/leads/ai-notice';
import { followupDeliveryOutcome } from '@/lib/leads/followup-delivery';
import { getPublicBaseUrl } from '@/lib/config';
import { isQuietHour } from '@/lib/crm/reminders';
import { claimCronWindow, shouldRun, leaseSkipBody, windowStart } from '@/lib/agents/cron-lease';
import { QUIET_FROM_HOUR, QUIET_TO_HOUR, quietClock } from '@/lib/crm/reminder-schedule';

export const dynamic     = 'force-dynamic';

/** Ключ окна в cron_leases и его длина — период расписания (30 минут). */
const FOLLOWUPS_AGENT_ID = 'lead-followups';
const FOLLOWUPS_WINDOW_MIN = 30;
export const maxDuration = 60;

interface FollowupRow {
  id:            string;
  lead_id:       string;
  followup_type: string;
  message_text:  string | null;
  lead_name:     string;
  lead_phone:    string;
  ai_score:      number | null;
  lead_status:   string;
  /** Прежняя очередь передала заявку менеджеру и поставила «связались» (`legacyAtManagerSql`). */
  lead_legacy_at_manager?: boolean | null;
}

/** Подставленное значение — одна строка; текст напоминания тоже: в нём имя туриста. */
function escHtml(s: string) {
  return oneLine(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export async function GET(req: NextRequest) {
  const secret = getCronSecret(req);
  if (!timingSafeCompare(secret, process.env.CRON_SECRET ?? '')) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // Тихие часы (14.12, слово владельца 11.12: SLA-таймеры и напоминания —
  // пауза 21:00–09:00 по Камчатке, lib/crm/reminder-schedule). Ночью day1/day2/day5
  // никому не уходят и не помечаются: остаются pending, первый прогон после
  // 09:00 их доставит. Это пропуск, а не сбой — ok: true.
  if (isQuietHour(new Date())) {
    return NextResponse.json({
      ok: true, processed: 0, quiet_hours: true,
      message: `Тихие часы: с ${quietClock(QUIET_FROM_HOUR)} до ${quietClock(QUIET_TO_HOUR)} по Камчатке напоминания не уходят`,
    });
  }

  // Замок окна (14.12): второй вызов в том же получасе (повтор шага workflow,
  // ручной запуск, второй планировщик) напоминаний не дублирует — выборка и
  // отметка «sent» разнесены отправкой, и без замка два прогона слали бы одно
  // напоминание дважды. Отказ базы при захвате — работаем (lib/agents/cron-lease).
  const leaseAt = Date.now();
  const lease = await claimCronWindow(FOLLOWUPS_AGENT_ID, FOLLOWUPS_WINDOW_MIN, 'workflow', leaseAt);
  if (!shouldRun(lease)) return NextResponse.json(leaseSkipBody(FOLLOWUPS_AGENT_ID, FOLLOWUPS_WINDOW_MIN));

  // Берём до 10 followup-ов срок которых наступил
  const { rows } = await pool.query<FollowupRow>(`
    SELECT
      f.id, f.lead_id, f.followup_type, f.message_text,
      l.name  AS lead_name,
      l.phone AS lead_phone,
      l.ai_score,
      l.status AS lead_status,
      ${legacyAtManagerSql('l')} AS lead_legacy_at_manager
    FROM lead_followups f
    JOIN leads l ON l.id = f.lead_id
    WHERE f.status = 'pending'
      AND f.scheduled_at <= NOW()
      -- ai_processing — разбирает конвейер, секунды: напомним следующим прогоном.
      -- Закрытые и обработанные (LEAD_FOLLOWUP_CLOSED_STATUSES: связались, converted,
      -- lost, cancelled) выбираются, чтобы цикл ниже пометил напоминание skipped:
      -- иначе оно висело бы pending вечно и ожило бы, если заявку вернут в работу.
      -- До П1 (11.12) здесь стоял rejected — статус, которого нет в LEAD_STATUSES.
      AND l.status <> 'ai_processing'
      -- Свой лид (проверка владельца, 1145): напоминать некому — он сам его оставил.
      AND l.is_self = FALSE
    -- Живые напоминания — первыми. Напоминания закрытых заявок до П1 не
    -- выбирались и копились; теперь их закрывает этот же прогон, и по сроку
    -- они заняли бы все десять мест на несколько прогонов, а живое ждало бы
    -- (ревью 11.12). Закрытые идут на оставшиеся места.
    ORDER BY (l.status = ANY($1::text[]) AND NOT ${legacyAtManagerSql('l')}) ASC, f.scheduled_at ASC
    LIMIT 10
  `, [[...LEAD_FOLLOWUP_CLOSED_STATUSES]]);

  if (rows.length === 0) {
    return NextResponse.json({ ok: true, processed: 0 });
  }

  let sent = 0;
  let skipped = 0;
  let failed = 0;
  let stubbed = 0;

  for (const row of rows) {
    // Заявку уже обработали, закрыли или отменил клиент — пропускаем без
    // уведомления (cancelled, 1427: «позвоните сегодня» по ней не шлём).
    // Исключение — заявка, которую прежняя очередь отдала менеджеру и сама
    // пометила «связались»: с человеком никто не говорил (`legacyAtManagerSql`).
    if ((LEAD_FOLLOWUP_CLOSED_STATUSES as readonly string[]).includes(row.lead_status) && row.lead_legacy_at_manager !== true) {
      await pool.query(
        `UPDATE lead_followups SET status = 'skipped', sent_at = NOW() WHERE id = $1`,
        [row.id]
      );
      skipped++;
      continue;
    }

    const typeLabel: Record<string, string> = {
      day1: 'Первый follow-up (24ч)',
      day2: 'Второй follow-up',
      day5: 'Последний шанс',
    };
    const label = typeLabel[row.followup_type] ?? row.followup_type;

    const scoreBar = row.ai_score
      ? '█'.repeat(Math.round(row.ai_score / 10)) + '░'.repeat(10 - Math.round(row.ai_score / 10))
      : '??????????';

    const baseUrl = getPublicBaseUrl();

    const text = [
      `<b>${label}</b>`,
      ``,
      `Турист: <b>${escHtml(row.lead_name)}</b>`,
      `Телефон: <code>${escHtml(row.lead_phone)}</code>`,
      row.ai_score ? `${AI_SCORE_LABEL}: ${scoreBar} ${row.ai_score}/100` : '',
      ``,
      row.message_text ? `<i>${escHtml(row.message_text)}</i>` : '',
      ``,
      `<code>${escHtml(row.lead_id)}</code>`,
    ].filter(Boolean).join('\n');

    // Заглушка без ПД: message_text сюда не попадает — он собран с именем
    // туриста (scheduleFollowups в POST /api/leads).
    const stub = [
      `<b>${label}</b>`,
      ``,
      `Заявка <code>${escHtml(row.lead_id)}</code> без ответа.`,
      row.ai_score ? `${AI_SCORE_LABEL}: ${scoreBar} ${row.ai_score}/100` : '',
      'Имя и телефон — в MAX и в кабинете.',
    ].filter(Boolean).join('\n');

    const res = await sendPdAlert({
      text,
      stub,
      buttons: [
        { text: 'Связался', payload: `lead_contacted:${row.lead_id}` },
        { text: 'Конвертирован', payload: `lead_converted:${row.lead_id}` },
        { text: 'Отказ', payload: `lead_lost:${row.lead_id}` },
        { text: 'Открыть лид', url: `${baseUrl}/hub/operator/leads/${row.lead_id}` },
      ],
    });

    // Третье состояние: недоставленное напоминание не помечается отправленным,
    // иначе оно исчезнет из очереди, не дойдя ни до кого. Прежний код ставил
    // 'sent' даже когда токена не было и отправки не происходило вовсе.
    // Заглушка в Telegram (MAX недоступен) — доставка сигнала: без этого то
    // же напоминание уходило заглушкой каждые 30 минут (разбор 11.12).
    const outcome = followupDeliveryOutcome(res);
    if (outcome === 'stub') {
      console.warn(`[cron/followups] ${row.id}: MAX недоступен, ушла заглушка в Telegram — напоминание закрыто, ПД в кабинете (${res.reason})`);
      stubbed++;
    }
    if (outcome === 'failed') {
      console.error(`[cron/followups] ${row.id}: не доставлено (${res.channel}) — ${res.reason}`);
      failed++;
      continue;
    }

    await pool.query(
      `UPDATE lead_followups SET status = 'sent', sent_at = NOW() WHERE id = $1`,
      [row.id]
    );
    sent++;
  }

  // Прогон, который ничего не доставил при непустой очереди, — отказ, а не
  // успех (§4.0): ok отражает исход, а не факт того, что цикл дошёл до конца.
  // Код ответа — тот же исход (14.12): шаг workflow судит по HTTP, и «200 с
  // ok: false» выглядел в мониторинге успехом. Недоставка — 502.
  // Недоставка окно не держит (ревью Bugbot 14.12): иначе повтор в том же
  // получасе ответил бы 200 «окно занято», и мониторинг увидел бы успех там,
  // где напоминание не ушло. Отпускаем окно — повтор доставит и скажет честно.
  if (failed > 0 && lease === 'claimed') {
    await pool.query(
      `DELETE FROM cron_leases WHERE agent_id = $1 AND window_start = $2`,
      [FOLLOWUPS_AGENT_ID, windowStart(leaseAt, FOLLOWUPS_WINDOW_MIN)],
    ).catch((err: unknown) => console.error('[cron/followups] окно не отпущено:', err instanceof Error ? err.message : err));
  }
  return NextResponse.json({ ok: failed === 0, processed: rows.length, sent, skipped, failed, stubbed }, { status: failed === 0 ? 200 : 502 });
}
