/**
 * lib/stay/owner-silence-notice.ts — сказать гостю, что ответа хозяина в срок
 * нет, и назвать другое жильё на те же ночи (#4479). Срок и слова —
 * lib/stay/owner-silence; список — тот же загрузчик и те же строки, что после
 * «Занято» (lib/stay/other-stays).
 *
 * Зовёт крон seat-requests-expire (каждые 30 минут). Вид заявки считает срок
 * сам, поэтому опоздание крона гостя на странице не обманывает.
 *
 * Правила:
 *  - одна заявка — одно сообщение: строка захватывается условием записи;
 *    оборванная отправка берётся снова через час;
 *  - ответом считается и кнопка, и сообщение хозяина в переписке; перед самой
 *    отправкой это проверяется ещё раз — ответивший хозяин не «молчит»;
 *  - заявка, не дошедшая никому, сюда не входит: гостю об этом сказано сразу;
 *  - заезд прошёл или заявка старше недели — писать поздно;
 *  - ночью (по Камчатке) не пишем, утром догоняется;
 *  - имени и телефона гостя чтение не выбирает; менеджеру — факт без них.
 */
import { pool } from '@/lib/db-pool';
import { getPublicBaseUrl } from '@/lib/config';
import { isQuietHour } from '@/lib/crm/reminders';
import { tgSend } from '@/lib/notifications/tg-send';
import { inTime, otherStaysLines, sendGuestMax } from '@/lib/stay/other-stays-notice';
import { loadOtherStays } from '@/lib/stay/other-stays';
import { SILENCE_CALL_RU, silenceHuman, stayAnswerDeadlineSql, type SilenceDelivery } from '@/lib/stay/owner-silence';
import { ruDate } from '@/lib/stay/stay-request';
import { escapeHtml } from '@/lib/text/escape-html';

const LOG = '[stay-owner-silence]';

export const SILENCE_PER_RUN = 10;
/** Новая заявка не начинается позже: вызов крона ждёт 60 секунд. */
export const SILENCE_START_BUDGET_MS = 25_000;
const STEP_TIMEOUT_MS = 8_000;

/** Захватить одну заявку без ответа. */
export const CLAIM_SILENT_STAY_SQL = `
  WITH due AS (
    SELECT s.id
      FROM stay_requests s
     WHERE s.owner_answer IS NULL
       AND s.delivery_recorded_at IS NOT NULL
       AND (s.owner_channel = 'max' OR s.platform_channel = 'max')
       AND s.no_answer_told IS NULL
       AND (s.no_answer_at IS NULL OR s.no_answer_at < NOW() - INTERVAL '1 hour')
       AND s.created_at > NOW() - INTERVAL '7 days'
       AND s.check_in_date >= (NOW() AT TIME ZONE 'Asia/Kamchatka')::date
       AND ${stayAnswerDeadlineSql('s')} <= NOW()
       AND NOT EXISTS (SELECT 1 FROM request_messages m WHERE m.stay_request_id = s.id AND m.author = 'owner')
     ORDER BY s.created_at
     LIMIT 1
     FOR UPDATE OF s SKIP LOCKED
  )
  UPDATE stay_requests s
     SET no_answer_at = NOW()
    FROM due, accommodations a
   WHERE s.id = due.id AND a.id = s.accommodation_id
  RETURNING s.id::text AS id, s.accommodation_id::text AS accommodation_id, a.name AS accommodation_name,
            s.check_in_date::text AS check_in, s.check_out_date::text AS check_out, s.guests::int AS guests,
            s.guest_max_chat_id::text AS guest_chat, (s.owner_channel = 'max') AS owner_got_it`;

/** Перед самой отправкой: не ответил ли хозяин, пока читалось другое жильё. */
export const STILL_SILENT_STAY_SQL = `
  SELECT 1 FROM stay_requests s
   WHERE s.id = $1::uuid AND s.owner_answer IS NULL
     AND NOT EXISTS (SELECT 1 FROM request_messages m WHERE m.stay_request_id = s.id AND m.author = 'owner')`;

export const MARK_SILENT_STAY_SQL = `UPDATE stay_requests SET no_answer_told = $2 WHERE id = $1::uuid`;

interface SilentRow {
  id: string; accommodation_id: string; accommodation_name: string;
  check_in: string; check_out: string; guests: number; guest_chat: string | null; owner_got_it: boolean | null;
}

export interface SilenceDeps {
  query?: (sql: string, params?: unknown[]) => Promise<{ rows: unknown[] }>;
  load?: typeof loadOtherStays;
  sendMax?: (chatId: string, text: string) => Promise<{ ok: boolean }>;
  notifyManager?: (text: string) => Promise<{ ok: boolean }>;
  now?: () => number;
}

export interface SilenceReport {
  quiet: boolean; picked: number; answered: number; told_max: number; told_page: number; manager_failed: number;
}

type Stays = Awaited<ReturnType<typeof loadOtherStays>> | null;

/** Сообщение гостю, HTML для MAX. Другого жилья не нашлось или оно не прочиталось — блока нет. */
export function guestSilenceText(r: SilentRow, stays: Stays): string {
  const delivery: SilenceDelivery = r.owner_got_it ? 'owner' : 'platform';
  const lines = [
    `<b>Ответа по заявке пока нет — «${escapeHtml(r.accommodation_name)}»</b>`,
    `С ${ruDate(r.check_in)} по ${ruDate(r.check_out)}, гостей: ${r.guests}. Это сообщение Ведара. ${silenceHuman(delivery)}`,
    SILENCE_CALL_RU,
    `Спросить самому можно по телефону на карточке: ${escapeHtml(`${getPublicBaseUrl()}/accommodations/${r.accommodation_id}`)}`,
  ];
  if (stays?.state === 'ok') {
    lines.push('', `<b>Другое жильё на ваши даты — ${escapeHtml(stays.zoneName)}</b>`, ...otherStaysLines(stays.items, r.guests));
  }
  return lines.join('\n');
}

/** Менеджеру, без имени и телефона гостя. */
export function managerSilenceText(r: SilentRow, told: 'max' | 'page'): string {
  return [
    `Нет ответа хозяина жилья на заявку <code>${escapeHtml(r.id)}</code>: срок вышел.`,
    `Объект: ${escapeHtml(r.accommodation_name)} · с ${ruDate(r.check_in)} по ${ruDate(r.check_out)} · гостей: ${r.guests}`,
    r.owner_got_it ? 'Заявка хозяину доставлена. Мог ответить гостю звонком — этого Ведар не видит.' : 'Хозяину заявка в MAX не дошла — передайте её ему.',
    told === 'max' ? 'Гостю сообщено в MAX.' : 'В MAX гостю сообщение не ушло: он увидит это, только если откроет страницу заявки. Позвоните ему.',
  ].join('\n');
}

export async function runStayOwnerSilence(deps: SilenceDeps = {}): Promise<SilenceReport> {
  const now = deps.now ?? Date.now;
  const q = deps.query ?? ((sql: string, params?: unknown[]) => pool.query(sql, params));
  const report: SilenceReport = { quiet: false, picked: 0, answered: 0, told_max: 0, told_page: 0, manager_failed: 0 };
  if (isQuietHour(new Date(now()))) return { ...report, quiet: true };

  const started = now();
  while (report.picked < SILENCE_PER_RUN && now() - started < SILENCE_START_BUDGET_MS) {
    const row = (await q(CLAIM_SILENT_STAY_SQL)).rows[0] as SilentRow | undefined;
    if (!row) break;
    report.picked++;

    const stays = row.guest_chat
      ? await inTime((deps.load ?? loadOtherStays)({
        accommodationId: row.accommodation_id, checkIn: row.check_in, checkOut: row.check_out, guests: row.guests,
      }), STEP_TIMEOUT_MS)
      : null;
    if (row.guest_chat && (!stays || stays.state === 'failed')) {
      console.warn(`${LOG} другое жильё по заявке ${row.id} не прочиталось — сообщение уходит без него`);
    }
    if ((await q(STILL_SILENT_STAY_SQL, [row.id])).rows.length === 0) {
      report.answered++;
      continue;
    }
    const sent = row.guest_chat
      ? await inTime((deps.sendMax ?? sendGuestMax)(row.guest_chat, guestSilenceText(row, stays)), STEP_TIMEOUT_MS)
      : null;
    const told = sent?.ok ? 'max' : 'page';
    if (row.guest_chat && told === 'page') console.warn(`${LOG} MAX гостя по заявке ${row.id} сообщение не принял`);
    await q(MARK_SILENT_STAY_SQL, [row.id, told]);
    if (told === 'max') report.told_max++; else report.told_page++;

    const manager = await inTime((deps.notifyManager ?? ((t: string) => tgSend('stay-request-answer', t)))(managerSilenceText(row, told)), STEP_TIMEOUT_MS);
    if (!manager?.ok) {
      report.manager_failed++;
      console.error(`${LOG} менеджеру о заявке ${row.id} не доставлено`);
    }
  }
  return report;
}
