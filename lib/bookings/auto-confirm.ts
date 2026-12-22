/**
 * lib/bookings/auto-confirm.ts — автоподтверждение брони по выбору оператора.
 *
 * ── Решение владельца 04.10 ────────────────────────────────────────────────
 *
 * «Мгновенная оплата — да, по желанию оператора». Правило 24.09 не ломается, а
 * расширяется: оплата открывается после подтверждения; подтверждение бывает
 * ручным или автоматическим — по выбору оператора. Оператор, включивший
 * настройку, берёт на себя ответственность за то, что его расписание и места
 * актуальны.
 *
 * ── Когда бронь подтверждается сама ────────────────────────────────────────
 *
 * Все условия сразу:
 *   0. бронь прислала форма Ведара, а не прямой вызов (канал согласия не
 *      `BOOKING_DIRECT_CALL_SOURCE`). Прямой вызов адреса брони — данные и
 *      согласие прислала программа, а не человек на странице; такую бронь
 *      подтверждает сам оператор (пункт 0.1 плана броней,
 *      docs/BOOKING_SYSTEM_PLAN.md; ответ владельца 06.12 на вопрос 5:
 *      дверь остаётся, автоподтверждения нет). Канал — заявление клиента
 *      (заголовок `X-Vedar-Client`), а не доказательство: программа, которая
 *      подставит заголовок формы, этим правилом не остановлена. Закрыть
 *      дверь по-настоящему — вариант 2 вопроса 5, не выбран;
 *   1. оператор включил `operator_settings.auto_confirm_bookings` (строка
 *      настроек привязана к аккаунту оператора, partners.user_id);
 *   2. на дату брони у тура есть строка расписания (`tour_availability`,
 *      не отменена, не удалена) — дата, которую оператор сам выложил.
 *      Дата, введённая туристом руками мимо календаря, автоматом не
 *      подтверждается никогда;
 *   3. места на неё есть — это проверил `reserveBooking` в транзакции брони,
 *      иначе брони бы не было;
 *   4. ни на один день тура (у многодневного — от выезда до последнего)
 *      число мест не назвал Ведар (`slots_origin`, 1543). Такую дату открыл
 *      не оператор, и мест на ней он не подтверждал — подтвердить бронь за
 *      него значило бы сказать «он сам выложил» о том, чего он не выкладывал
 *      (пункт 2.2 плана броней);
 *   5. оператор достижим — есть MAX или Telegram (`reachFrom`). Иначе бронь
 *      подтвердилась бы от имени оператора, который о ней не узнает.
 *
 * «Не смог проверить» (база не ответила) — НЕ подтверждение: бронь остаётся
 * `new`, оператор подтвердит руками, отказ — в лог (§4.0).
 */
import { query } from '@/lib/database';
import { confirmBooking } from '@/lib/bookings/booking.service';
import { tourDurationDays, tourEndDate } from '@/lib/bookings/duration';
import { NO_CHANNEL_SQL } from '@/lib/partners/reach';
import { SLOTS_ORIGIN_PLATFORM } from '@/lib/tours/seats-origin';
import { BOOKING_DIRECT_CALL_SOURCE } from '@/lib/legal/pd-consent';

export const AUTO_CONFIRM_COMMENT =
  'Подтверждено автоматически: оператор включил автоподтверждение, дата есть в его расписании, места есть';

/** true — подтверждать; false — нет; null — не смог проверить (значит, нет). */
export async function autoConfirmAllowed(tourId: number, date: string): Promise<boolean | null> {
  try {
    const { rows } = await query<{ allowed: boolean; multi_day_count: unknown; duration_hours: unknown }>(
      `SELECT (COALESCE(os.auto_confirm_bookings, false) AND NOT ${NO_CHANNEL_SQL}) AS allowed,
              ot.multi_day_count, ot.duration_hours
         FROM operator_tours ot
         JOIN partners p ON p.id = ot.operator_id
         LEFT JOIN users u_reach ON u_reach.id = p.user_id
         LEFT JOIN operator_settings os ON os.user_id = p.user_id
        WHERE ot.id = $1`,
      [tourId],
    );
    const tour = rows[0];
    if (tour?.allowed !== true) return false;

    // Последний день — тем же правилом длительности, что у самой брони.
    const num = (v: unknown): number | null => (v == null || v === '' ? null : Number(v));
    const endDate = tourEndDate(date, tourDurationDays({
      multi_day_count: num(tour.multi_day_count), duration_hours: num(tour.duration_hours),
    }));
    // День выезда — в расписании; остальные дни строки могут не иметь (их
    // держит предел тура), но метки Ведара нет ни на одном.
    const days = await query<{ allowed: boolean }>(
      `SELECT (COALESCE(bool_or(ta.date = $2::date), false)
               AND NOT COALESCE(bool_or(ta.slots_origin IS NOT DISTINCT FROM $4::text), false)) AS allowed
         FROM tour_availability ta
        WHERE ta.operator_tour_id = $1
          AND ta.date BETWEEN $2::date AND $3::date
          AND ta.is_cancelled = false
          AND ta.deleted_at IS NULL`,
      [tourId, date, endDate, SLOTS_ORIGIN_PLATFORM],
    );
    return days.rows[0]?.allowed === true;
  } catch (err) {
    const e = err as { code?: string; message?: string };
    console.error('[auto-confirm] условия автоподтверждения не прочитаны — бронь остаётся на ручном подтверждении:',
      `tour=${tourId}`, `sqlstate=${e?.code ?? 'нет'}`, e?.message ?? String(err));
    return null;
  }
}

/**
 * Подтвердить свежую бронь, если оператор так решил. Возвращает статус, в
 * котором бронь осталась: 'confirmed' — подтверждена сейчас, 'new' — ждёт
 * оператора (прямой вызов, настройка выключена, даты нет в расписании, число
 * мест на ней назвал Ведар, оператору некуда написать или не смогли).
 *
 * `channel` — канал брони (`bookingConsentSource`). Параметр обязателен:
 * каждая дверь, которая зовёт автоподтверждение, называет свой канал сама
 * (пункт 4.11 плана — Кузьмич и роль агента).
 */
export async function autoConfirmIfAllowed(
  bookingId: number | string,
  tourId: number,
  date: string,
  channel: string,
): Promise<'confirmed' | 'new'> {
  if (channel === BOOKING_DIRECT_CALL_SOURCE) return 'new';
  const allowed = await autoConfirmAllowed(tourId, date);
  if (allowed !== true) return 'new';
  try {
    await confirmBooking(String(bookingId), null, AUTO_CONFIRM_COMMENT);
    return 'confirmed';
  } catch (err) {
    console.error('[auto-confirm] автоподтверждение не прошло — бронь ждёт оператора:',
      `booking=${bookingId}`, err instanceof Error ? err.message : String(err));
    return 'new';
  }
}
