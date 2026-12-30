/**
 * Первый день, который витрина предлагает для выезда: сегодня по Камчатке, а с
 * 18:00 — завтра.
 *
 * Вечером 30.12 тур на семь часов стоял с ближайшей датой «30 дек», и эта дата
 * была уже выбрана в заявке. Время выезда у дат не записано, поэтому час один
 * на все туры.
 *
 * Правило — о том, что предлагаем: ближайшая дата, свободные дни, порядок
 * списков, ответы ИИ-агентам. Приём заявки, кабинеты и «ведёт ли тур
 * расписание» считают день прежним «сегодня» (`kamchatka-today-sql`): дату,
 * которую человек назвал сам, подтверждает оператор.
 *
 * Сторож: tests/unit/first-offer-day.test.tsx; настоящая база —
 * tests/integration/live-seats-kamchatka-today.pg.test.ts.
 */

/** С этого часа по Камчатке сегодняшний выезд не предлагается. */
export const LAST_OFFER_HOUR = 18;

const SHIFT_HOURS = 24 - LAST_OFFER_HOUR;

/** Выражением SQL: 6 часов — это SHIFT_HOURS, их равенство держит сторож. `now` — для проверки на заданном моменте; снаружи не приходит. */
export function firstOfferDaySql(now = 'NOW()'): string {
  return `(${now} AT TIME ZONE 'Asia/Kamchatka' + INTERVAL '6 hours')::date`;
}

export const FIRST_OFFER_DAY_SQL = firstOfferDaySql();

/** То же днём 'YYYY-MM-DD' (Камчатка — UTC+12, без перевода часов). */
export function firstOfferDay(now: number = Date.now()): string {
  return new Date(now + (12 + SHIFT_HOURS) * 3_600_000).toISOString().slice(0, 10);
}
