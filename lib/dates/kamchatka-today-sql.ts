/**
 * «Сегодня» для календаря туров и поездок — день по Камчатке, выражением SQL.
 *
 * `CURRENT_DATE` берёт пояс сессии базы, а он не камчатский: до полудня на
 * Камчатке база ещё живёт вчерашним днём. Календарь тура, «ближайший выезд» и
 * разметка карточки предлагали поэтому вчерашнюю дату.
 *
 * Читатель `tour_availability` с `CURRENT_DATE` — красный:
 * `tests/unit/tour-calendar-kamchatka-day.test.ts`. Поведение — на настоящей базе:
 * `tests/integration/live-seats-kamchatka-today.pg.test.ts`.
 */
export const KAMCHATKA_TODAY_SQL = `(NOW() AT TIME ZONE 'Asia/Kamchatka')::date`;
