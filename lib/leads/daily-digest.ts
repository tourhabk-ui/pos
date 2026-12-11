/**
 * lib/leads/daily-digest.ts — окно и отметка «отправлено» суточного дайджеста
 * (`/api/cron/digest`).
 *
 * Дайджест уходит раз в камчатские сутки, в окне 09:00–12:00 по Камчатке.
 * Ног две: cron-job.org (по шапке роута — 09:00 КМЧ, 21:00 UTC) и супервизор
 * контейнера (start.js, каждые 30 минут — П1 «Ни одна заявка не лежит молча»,
 * 11.12): до этого дня дайджест зависел от одной чужой панели, и её молчание
 * выглядело как «лидов нет». Супервизор стучится круглые сутки, поэтому роут
 * сам пускает работу только в окно и только если за камчатскую дату ещё не
 * уходило (метка в журнале прогонов, как у утренней сводки ядра).
 *
 * Окно 09:00–12:00 КМЧ целиком лежит в одних UTC-сутках (21:00–24:00 UTC), а
 * повтор после сбоя Telegram возможен в каждом получасе окна.
 */
import { pool } from '@/lib/db-pool';
import { KAMCHATKA_UTC_OFFSET_HOURS, kamchatkaDate } from '@/lib/analytics/kamchatka-day';

/** agent_id в agent_run_history, в аренде окна и в панели «AI и автоматизации». */
export const DAILY_DIGEST_AGENT_ID = 'digest';

const HOUR_MS = 3_600_000;
export const DAILY_DIGEST_FROM_HOUR = 9;
export const DAILY_DIGEST_TO_HOUR = 12;

/** Камчатское «сейчас» внутри окна дайджеста. */
export function isDailyDigestWindow(now: Date): boolean {
  const hour = new Date(now.getTime() + KAMCHATKA_UTC_OFFSET_HOURS * HOUR_MS).getUTCHours();
  return hour >= DAILY_DIGEST_FROM_HOUR && hour < DAILY_DIGEST_TO_HOUR;
}

/** Камчатская дата — ключ «сегодня уже отправлено». */
export function dailyDigestDate(now: Date): string {
  return kamchatkaDate(now);
}

/** Уходил ли дайджест за эту камчатскую дату (отметка пишется после ответа Telegram). */
export async function dailyDigestAlreadySent(digestDate: string): Promise<boolean> {
  const { rows } = await pool.query(
    `SELECT 1 FROM agent_run_history
      WHERE agent_id = $2 AND metadata->>'digest_date' = $1 AND metadata->>'delivered' = 'true'
      LIMIT 1`,
    [digestDate, DAILY_DIGEST_AGENT_ID],
  );
  return rows.length > 0;
}
