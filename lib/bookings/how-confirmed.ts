/**
 * lib/bookings/how-confirmed.ts — как подтвердится заявка на тур, отправленная
 * через ассистента (#4478): одна функция на MCP, A2A и Кузьмича, слова
 * собирает она, а не каждый канал.
 *
 * ИИ-агент, выбирающий тур, слышал «подтвердит оператор» только ПОСЛЕ заявки и
 * не знал заранее ни дойдёт ли она до оператора напрямую, ни насколько свежи
 * даты в календаре. Теперь это сказано до заявки.
 *
 * ── Исхода «сразу» нет, и это не пропуск ───────────────────────────────────
 *
 * Автоподтверждение (lib/bookings/auto-confirm) зовёт одна дверь — форма брони
 * на сайте. Заявка ассистента (create_booking_request, бронь из чата) его не
 * проходит никогда. Поэтому «подтвердится сразу» агенту не обещается ни при
 * какой настройке оператора: объявить исход, которого никто не производит,
 * запрещает правило 10.09.
 *
 * ── Свежесть дат ───────────────────────────────────────────────────────────
 *
 * Дата — последняя запись о том, что даты тура открыл или подтвердил сам
 * оператор: его слово в чате (`operator_chat_date_proposals`) или слово,
 * записанное за него администратором (`admin_chat_actions`, `open_dates`).
 * `tour_availability.updated_at` не годится: его двигают миграции и парсеры.
 * Кабинет на сайте журнала не ведёт, поэтому «записи нет» не значит «оператор
 * не обновлял» — и говорится именно «не записано».
 */
import { pool } from '@/lib/db-pool';
import { reachFrom, type PartnerReachRow } from '@/lib/partners/reach';
import type { OperatorReach } from '@/lib/mcp/request-confirm-note';
import { publicTourSql } from '@/lib/tours/public-visibility';
import { keepsScheduleSql } from '@/lib/tours/schedule';

/** Исходы даты в итоге открытия, при которых дата названа открытой. */
const HAS_OPEN_RESULT = (outcome: string) => `EXISTS (
  SELECT 1 FROM jsonb_array_elements(
    CASE WHEN jsonb_typeof(${outcome}->'perDate') = 'array' THEN ${outcome}->'perDate' ELSE '[]'::jsonb END) r
   WHERE r->>'result' IN ('opened', 'reopened', 'updated', 'already_open'))`;

/** $1 — номер тура. Адреса оператора из строки наружу не выходят: только «есть» или «нет». */
export const HOW_CONFIRMED_SQL = `
  SELECT p.telegram_chat_id, u_reach.telegram_id AS user_telegram_id, p.max_chat_id,
         ${keepsScheduleSql('ot.id')} AS has_calendar,
         to_char(GREATEST(
           (SELECT MAX(pr.used_at) FROM operator_chat_date_proposals pr
             WHERE pr.tour_id = ot.id AND pr.partner_id = ot.operator_id AND pr.status = 'done'
               AND ${HAS_OPEN_RESULT('pr.outcome')}),
           (SELECT MAX(a.used_at) FROM admin_chat_actions a
             WHERE a.subject_kind = 'tour' AND a.action = 'open_dates' AND a.status = 'done'
               AND a.subject_id = ot.id::text
               AND ${HAS_OPEN_RESULT('a.outcome')})
         ) AT TIME ZONE 'Asia/Kamchatka', 'DD.MM.YYYY') AS dates_confirmed_on
    FROM operator_tours ot
    JOIN partners p ON p.id = ot.operator_id
    LEFT JOIN users u_reach ON u_reach.id = p.user_id
   WHERE ot.id = $1::bigint AND ${publicTourSql('ot')}`;

export type HowConfirmed =
  | {
      kind: 'operator';
      reach: Exclude<OperatorReach, 'unknown'>;
      /**
       * Ведёт ли тур расписание — то же правило, каким create_booking_request
       * выбирает путь: без расписания уходит запрос мест, а не заявка.
       */
      hasCalendar: boolean;
      /** ДД.ММ.ГГГГ по Камчатке; null — записи нет (не «никогда»). */
      datesConfirmedOn: string | null;
    }
  /** Не смог проверить — не равно «оператор недоступен» (§4.0). */
  | { kind: 'unknown' };

/** Никогда не бросает: ответ о датах и деталях тура важнее этой строки. */
export async function readHowConfirmed(tourId: number | string): Promise<HowConfirmed> {
  try {
    const { rows } = await pool.query<PartnerReachRow & { has_calendar: boolean; dates_confirmed_on: string | null }>(
      HOW_CONFIRMED_SQL, [tourId],
    );
    const row = rows[0];
    if (!row) return { kind: 'unknown' };
    return {
      kind: 'operator',
      reach: reachFrom(row).reachable ? 'channel' : 'none',
      hasCalendar: row.has_calendar === true,
      datesConfirmedOn: row.dates_confirmed_on ?? null,
    };
  } catch (err) {
    const code = (err as { code?: unknown } | null)?.code;
    console.error('[how-confirmed] порядок подтверждения не прочитан, SQLSTATE', typeof code === 'string' ? code : 'нет');
    return { kind: 'unknown' };
  }
}

const HEAD = 'Как подтвердится: заявку, отправленную через ассистента, подтверждает сам оператор — сразу и автоматически она не подтверждается.';

/** Одна строка для агента. */
export function howConfirmedLine(h: HowConfirmed): string {
  if (h.kind === 'unknown') {
    return `${HEAD} Дойдёт ли она до него напрямую, проверить не удалось.`;
  }
  // Заявка MCP, A2A и чата на сайте ждёт, пока человек подтвердит контакт
  // (lib/leads/contact-verify); запрос мест и чат в мессенджере — нет.
  // Без расписания и без мессенджера запрос мест не создаётся вовсе
  // (`operator_unreachable`), и команде его никто не передаёт (ревью #4498).
  // Но дата с открытой строкой у тура «в любой день сезона» и большая группа
  // идут обычной заявкой — поэтому отказ не предсказывается, а назван условием.
  const way = h.reach === 'channel'
    ? 'Заявка приходит ему в мессенджер; если Ведар попросит человека подтвердить контакт в боте — только после этого.'
    : h.hasCalendar
      ? 'Мессенджер он пока не подключил: заявку ему передаст команда Ведара, поэтому ответ может занять больше времени.'
      : 'Мессенджер он пока не подключил, а расписания у тура нет: если create_trip_request ответит, что запрос мест не отправлен, оставь заявку через create_trip_request с selection — с оператором свяжется команда Ведара.';
  const fresh = !h.hasCalendar ? ''
    : h.datesConfirmedOn
      ? ` Даты этого тура оператор последний раз подтверждал ${h.datesConfirmedOn}.`
      : ' Когда оператор последний раз подтверждал даты этого тура, не записано.';
  return `${HEAD} ${way}${fresh}`;
}

/** Прочитать и сказать — вход для инструментов. */
export async function howConfirmedFor(tourId: number | string): Promise<string> {
  return howConfirmedLine(await readHowConfirmed(tourId));
}
