/**
 * «Ближайшая свободная дата тура» — ОДНО условие на все витрины (правило 1в,
 * слово владельца 29.10).
 *
 * До 29.10 условие жило тремя копиями, и они расходились: каталог Кузьмича и
 * MCP считали «сегодня» по Камчатке, с горизонтом в год и потолком
 * `max_participants`; каталог сайта, главная и посадочные страницы — по
 * `CURRENT_DATE` пояса сессии БД, без горизонта и без потолка. Один и тот же
 * тур мог быть «с датой» в одном списке и «без даты» в соседнем — а по этой
 * дате теперь строится порядок всех общих витрин (lib/tours/offer-order).
 *
 * Эталон — бывший LATERAL каталога Кузьмича:
 *   - дата не раньше первого дня, который ещё предлагаем (сегодня по
 *     Камчатке, с 18:00 — завтра: lib/dates/first-offer-day), и не позже чем
 *     через год;
 *   - строка календаря не отменена и не удалена;
 *   - свободных мест на дату больше нуля: вместимость — меньшее из слотов
 *     даты и `max_participants`, занятость — общее правило броней
 *     (lib/bookings/occupancy: многодневная бронь держит все свои дни).
 *
 * Тур без календаря («даты по заявке») свободной даты не имеет — null; сезон в
 * порядке не участвует, он нужен только фразе о датах.
 *
 * Календарь формы на карточке тура (`lib/tours/tour-slots`) с 30.12 считает
 * «сегодня» так же — по Камчатке (`lib/dates/kamchatka-today-sql`).
 *
 * Только сервер. Сторож: tests/integration/public-tour-gate.pg.test.ts.
 */

import { pool } from '@/lib/db-pool';
import { freeSlotsSql, occupiedOnDaySql } from '@/lib/bookings/occupancy';
import { FIRST_OFFER_DAY_SQL } from '@/lib/dates/first-offer-day';
import { KAMCHATKA_TODAY_SQL } from '@/lib/dates/kamchatka-today-sql';
import { logText } from '@/lib/log/log-text';
import { publicTourSql, tourOpenByLinkSql } from '@/lib/tours/public-visibility';

const ALIAS = /^[a-z_][a-z0-9_]*$/;

/**
 * Скалярный подзапрос «ближайшая дата со свободными местами» ('YYYY-MM-DD'
 * текстом или NULL) для тура с алиасом `tourAlias`. Ставится в SELECT-список
 * или в LATERAL. Алиас пишется в коде, а не приходит снаружи.
 */
export function nearestFreeDateSql(tourAlias: string): string {
  if (!ALIAS.test(tourAlias)) {
    throw new Error(`nearestFreeDateSql: недопустимый алиас «${tourAlias}»`);
  }
  const a = tourAlias;
  return `(SELECT ta_nf.date::text
     FROM tour_availability ta_nf
     CROSS JOIN LATERAL (${occupiedOnDaySql({ booking: 'ob_nf', day: 'ta_nf.date', tourId: 'ta_nf.operator_tour_id' })}) occ_nf
    WHERE ta_nf.operator_tour_id = ${a}.id
      AND ta_nf.date >= ${FIRST_OFFER_DAY_SQL}
      AND ta_nf.date <= (NOW() AT TIME ZONE 'Asia/Kamchatka')::date + INTERVAL '1 year'
      AND COALESCE(ta_nf.is_cancelled, false) = false
      AND ta_nf.deleted_at IS NULL
      AND ${freeSlotsSql('ta_nf', a, 'occ_nf.taken')} > 0
    ORDER BY ta_nf.date
    LIMIT 1)`;
}

/**
 * Наибольшее число свободных мест на будущих датах тура (то же окно и те же
 * условия «дата свободна», что у ближайшей свободной даты). Нужен блоку
 * «Кто и как едет»: бакеты числа участников считаются на сервере, сырые
 * места в браузер не уходят. NULL — свободных дат нет.
 *
 * Живёт рядом с ближайшей свободной датой, чтобы каталог (lib/search/tour-search)
 * не держал своей копии выборки по tour_availability (сторож home-plates-tours).
 */
export function maxFreeSpotsSql(tourAlias: string): string {
  if (!ALIAS.test(tourAlias)) {
    throw new Error(`maxFreeSpotsSql: недопустимый алиас «${tourAlias}»`);
  }
  const a = tourAlias;
  return `(SELECT MAX(${freeSlotsSql('ta_mf', a, 'occ_mf.taken')})
     FROM tour_availability ta_mf
     CROSS JOIN LATERAL (${occupiedOnDaySql({ booking: 'ob_mf', day: 'ta_mf.date', tourId: 'ta_mf.operator_tour_id' })}) occ_mf
    WHERE ta_mf.operator_tour_id = ${a}.id
      AND ta_mf.date >= ${FIRST_OFFER_DAY_SQL}
      AND ta_mf.date <= (NOW() AT TIME ZONE 'Asia/Kamchatka')::date + INTERVAL '1 year'
      AND COALESCE(ta_mf.is_cancelled, false) = false
      AND ta_mf.deleted_at IS NULL
      AND ${freeSlotsSql('ta_mf', a, 'occ_mf.taken')} > 0)`;
}

/**
 * То же условие в окне дат поездки: ближайшая дата со свободными местами не
 * раньше начала окна (и не раньше сегодняшнего дня по Камчатке) и не позже
 * его конца. Планировщик (аудит 07.11, E5) упорядочивает туры зоны по
 * выезду в дни поездки, а не по ближайшему выезду вообще: иначе срез по числу
 * дней блока отрезал туры с датами в поездке раньше, чем движок смотрел
 * окно, — их место занимали туры с выездами в другие месяцы.
 *
 * `fromParam`, `toParam` — номера параметров запроса (`$3`) с датами
 * 'YYYY-MM-DD'; значения — только параметрами, не строкой в SQL.
 */
export function nearestFreeDateInWindowSql(tourAlias: string, fromParam: string, toParam: string): string {
  if (!ALIAS.test(tourAlias) || !/^\$\d+$/.test(fromParam) || !/^\$\d+$/.test(toParam)) {
    throw new Error(`nearestFreeDateInWindowSql: недопустимый алиас или параметр (${tourAlias}, ${fromParam}, ${toParam})`);
  }
  const a = tourAlias;
  return `(SELECT ta_nw.date::text
     FROM tour_availability ta_nw
     CROSS JOIN LATERAL (${occupiedOnDaySql({ booking: 'ob_nw', day: 'ta_nw.date', tourId: 'ta_nw.operator_tour_id' })}) occ_nw
    WHERE ta_nw.operator_tour_id = ${a}.id
      AND ta_nw.date >= GREATEST(${fromParam}::date, ${FIRST_OFFER_DAY_SQL})
      AND ta_nw.date <= ${toParam}::date
      AND COALESCE(ta_nw.is_cancelled, false) = false
      AND ta_nw.deleted_at IS NULL
      AND ${freeSlotsSql('ta_nw', a, 'occ_nw.taken')} > 0
    ORDER BY ta_nw.date
    LIMIT 1)`;
}

export type NearestDates =
  | {
    state: 'ok';
    byId: Map<string, string | null>;
    /**
     * Свободных мест на эту же ближайшую дату (то же выражение мест, что у
     * самой даты); нет даты — null. Карточка маршрута показывает дату и места
     * из одного источника с порядком (ревью 29.10), а не из вьюхи, где
     * занятость растёт только при оплате.
     */
    seatsById: Map<string, number | null>;
    /**
     * Число мест на этой ближайшей дате назвал Ведар, а не оператор (метка
     * 1543, lib/tours/seats-origin). Тогда в браузер и агенту числа из
     * `seatsById` не отдают — только слова; само число остаётся серверу
     * (черновик оператору). Нет даты — false.
     */
    vedarById: Map<string, boolean>;
    /**
     * Всего мест на этой ближайшей дате (`available_slots`) — только серверу:
     * черновик оператору ставит пометку «число назвал Ведар» к общему числу,
     * а не к свободным. Нет даты — null.
     */
    slotsById: Map<string, number | null>;
  }
  | { state: 'failed' };

/**
 * Ближайшие свободные даты для уже прочитанных туров — одним запросом.
 * Каждому запрошенному id — дата или null. Отказ базы — `failed` и строка в
 * логе с SQLSTATE: «не смог» не выдаётся за «дат нет» (§4.0).
 */
export async function loadNearestFreeDates(tourIds: readonly (string | number)[]): Promise<NearestDates> {
  const ids = [...new Set(tourIds.map((x) => String(x)).filter((x) => /^\d+$/.test(x)))];
  const byId = new Map<string, string | null>(ids.map((id) => [id, null]));
  const seatsById = new Map<string, number | null>(ids.map((id) => [id, null]));
  const vedarById = new Map<string, boolean>(ids.map((id) => [id, false]));
  const slotsById = new Map<string, number | null>(ids.map((id) => [id, null]));
  if (ids.length === 0) return { state: 'ok', byId, seatsById, vedarById, slotsById };
  try {
    const { rows } = await pool.query<{
      id: string; nearest_free_date: string | null; nearest_free_seats: number | string | null;
      nearest_free_vedar: boolean | null; nearest_free_slots: number | string | null;
    }>(
      `SELECT ot.id::text AS id, nf.d AS nearest_free_date,
              (SELECT MAX(${freeSlotsSql('ta_fs', 'ot', 'occ_fs.taken')})::int
                 FROM tour_availability ta_fs
                 CROSS JOIN LATERAL (${occupiedOnDaySql({ booking: 'ob_fs', day: 'ta_fs.date', tourId: 'ta_fs.operator_tour_id' })}) occ_fs
                WHERE ta_fs.operator_tour_id = ot.id
                  AND ta_fs.date = nf.d::date
                  AND COALESCE(ta_fs.is_cancelled, false) = false
                  AND ta_fs.deleted_at IS NULL) AS nearest_free_seats,
              -- Метка «число мест назвал Ведар» у той же строки: (тур, дата)
              -- в календаре одна (UNIQUE operator_tour_id, date).
              (SELECT ta_fv.slots_origin IS NOT DISTINCT FROM 'platform_capacity'
                 FROM tour_availability ta_fv
                WHERE ta_fv.operator_tour_id = ot.id
                  AND ta_fv.date = nf.d::date
                  AND ta_fv.deleted_at IS NULL) AS nearest_free_vedar,
              (SELECT ta_fn.available_slots
                 FROM tour_availability ta_fn
                WHERE ta_fn.operator_tour_id = ot.id
                  AND ta_fn.date = nf.d::date
                  AND ta_fn.deleted_at IS NULL) AS nearest_free_slots
         FROM operator_tours ot
         CROSS JOIN LATERAL (SELECT ${nearestFreeDateSql('ot')} AS d) nf
        WHERE ot.id = ANY($1::bigint[])`,
      [ids],
    );
    for (const r of rows) {
      byId.set(String(r.id), r.nearest_free_date ?? null);
      const seats = r.nearest_free_seats == null ? null : Number(r.nearest_free_seats);
      seatsById.set(String(r.id), seats != null && Number.isFinite(seats) ? seats : null);
      vedarById.set(String(r.id), r.nearest_free_date != null && r.nearest_free_vedar === true);
      const total = r.nearest_free_date == null || r.nearest_free_slots == null ? null : Number(r.nearest_free_slots);
      slotsById.set(String(r.id), total != null && Number.isFinite(total) ? total : null);
    }
    return { state: 'ok', byId, seatsById, vedarById, slotsById };
  } catch (err) {
    const code = (err as { code?: unknown })?.code;
    console.error(
      '[nearest-free-date] ближайшие даты туров не прочитаны:',
      typeof code === 'string' ? `SQLSTATE=${logText(code, 10)}` : 'SQLSTATE=нет',
      logText(err instanceof Error ? err.message : err, 200),
    );
    return { state: 'failed' };
  }
}

export type FreeDatesInWindow =
  | { state: 'ok'; byId: Map<string, FreeDate[]> }
  | { state: 'failed' };

/** Дат одного тура в ответе `loadFreeDatesInWindow` — для строки, а не для календаря. */
export const FREE_DATES_PER_TOUR = 5;

/**
 * Свободные даты уже отобранных туров внутри окна — тем же условием, что
 * ближайшая свободная дата: «сегодня» по Камчатке, строка календаря жива,
 * места по общей занятости. Шлюз витрины спрашивается и здесь: id приходят из
 * каталога Кузьмича, а он живёт в памяти до трёх минут, и тур за это время
 * могли снять (ревью безопасности 23.12). Тур без дат в окне и снятый —
 * пустой список; отказ базы — `failed` и строка в логе (§4.0).
 */
export async function loadFreeDatesInWindow(
  tourIds: readonly (string | number)[],
  from: string,
  to: string,
): Promise<FreeDatesInWindow> {
  const ids = [...new Set(tourIds.map((x) => String(x)).filter((x) => /^\d+$/.test(x)))];
  const byId = new Map<string, FreeDate[]>(ids.map((id) => [id, []]));
  if (ids.length === 0) return { state: 'ok', byId };
  try {
    const { rows } = await pool.query<{ id: string; date: string; free: number | string; vedar: boolean | null }>(
      `SELECT ot.id::text AS id, d.date, d.free, d.vedar
         FROM operator_tours ot
         CROSS JOIN LATERAL (
           SELECT ta_w.date::text AS date, ${freeSlotsSql('ta_w', 'ot', 'occ_w.taken')}::int AS free,
                  (ta_w.slots_origin IS NOT DISTINCT FROM 'platform_capacity') AS vedar
             FROM tour_availability ta_w
             CROSS JOIN LATERAL (${occupiedOnDaySql({ booking: 'ob_w', day: 'ta_w.date', tourId: 'ta_w.operator_tour_id' })}) occ_w
            WHERE ta_w.operator_tour_id = ot.id
              AND ta_w.date >= GREATEST($2::date, ${FIRST_OFFER_DAY_SQL})
              AND ta_w.date <= $3::date
              AND COALESCE(ta_w.is_cancelled, false) = false
              AND ta_w.deleted_at IS NULL
              AND ${freeSlotsSql('ta_w', 'ot', 'occ_w.taken')} > 0
            ORDER BY ta_w.date
            LIMIT ${FREE_DATES_PER_TOUR}
         ) d
        WHERE ot.id = ANY($1::bigint[])
          AND ${publicTourSql('ot')}
        ORDER BY ot.id, d.date`,
      [ids, from, to],
    );
    for (const r of rows) byId.get(String(r.id))?.push(freeDateOf(r));
    return { state: 'ok', byId };
  } catch (err) {
    const code = (err as { code?: unknown })?.code;
    console.error(
      '[nearest-free-date] свободные даты в окне не прочитаны:',
      typeof code === 'string' ? `SQLSTATE=${logText(code, 10)}` : 'SQLSTATE=нет',
      logText(err instanceof Error ? err.message : err, 200),
    );
    return { state: 'failed' };
  }
}

/**
 * Годы, на которые у туров витрины есть свободная дата, — по тому же
 * условию, что ближайшая свободная дата: от сегодняшнего дня по Камчатке
 * на год вперёд, строка календаря жива, место есть. Окно в год накрывает
 * не больше двух календарных лет, и каждый проверяется одним EXISTS.
 *
 * Для заголовков витрин (владелец 11.11: «туры на Камчатку 2026? там же есть
 * и 2027»): год в заголовке стоял числом в коде и в ноябре звал в сезон,
 * который уже кончился. Тур без календаря («даты по заявке») года не даёт:
 * сезон оператора — не дата.
 *
 * `activityType` — только туры этого вида (посадочная «Рыбалка»); `tourIds` —
 * только эти туры (посадочные по теме, 19.11: годы — у её же списка туров).
 * Отказ базы — null и строка в логе с SQLSTATE: заголовок тогда без года,
 * а не с выдуманным (§4.0).
 */
export async function loadOpenDateYears(opts: { activityType?: string; tourIds?: readonly string[] } = {}): Promise<number[] | null> {
  try {
    const { rows } = await pool.query<{ y: number | string }>(
      `WITH today AS (SELECT (NOW() AT TIME ZONE 'Asia/Kamchatka')::date AS d)
       SELECT yr.y
         FROM today
         CROSS JOIN LATERAL (VALUES (EXTRACT(YEAR FROM today.d)::int), (EXTRACT(YEAR FROM today.d)::int + 1)) AS yr(y)
        WHERE EXISTS (
          SELECT 1
            FROM operator_tours ot
            JOIN tour_availability ta_y ON ta_y.operator_tour_id = ot.id
            CROSS JOIN LATERAL (${occupiedOnDaySql({ booking: 'ob_y', day: 'ta_y.date', tourId: 'ta_y.operator_tour_id' })}) occ_y
           WHERE ${publicTourSql('ot')}
             AND ($1::text IS NULL OR ot.activity_type::text = $1::text)
             AND ($2::text[] IS NULL OR ot.id::text = ANY($2::text[]))
             AND ta_y.date >= GREATEST(${FIRST_OFFER_DAY_SQL}, make_date(yr.y, 1, 1))
             AND ta_y.date <= LEAST((today.d + INTERVAL '1 year')::date, make_date(yr.y, 12, 31))
             AND COALESCE(ta_y.is_cancelled, false) = false
             AND ta_y.deleted_at IS NULL
             AND ${freeSlotsSql('ta_y', 'ot', 'occ_y.taken')} > 0)
        ORDER BY yr.y`,
      [opts.activityType ?? null, opts.tourIds ? [...opts.tourIds] : null],
    );
    return rows.map((r) => Number(r.y)).filter((y) => Number.isInteger(y));
  } catch (err) {
    const code = (err as { code?: unknown })?.code;
    console.error(
      '[nearest-free-date] годы свободных дат не прочитаны:',
      typeof code === 'string' ? `SQLSTATE=${logText(code, 10)}` : 'SQLSTATE=нет',
      logText(err instanceof Error ? err.message : err, 200),
    );
    return null;
  }
}

/**
 * Годы словами для заголовка: [] или null — пусто (года нет, а не выдуманный),
 * [2026] — «2026», [2026, 2027] — «2026–2027».
 */
export function openYearsLabel(years: readonly number[] | null): string {
  if (!years || years.length === 0) return '';
  const sorted = [...years].sort((a, b) => a - b);
  const first = sorted[0]!;
  const last = sorted[sorted.length - 1]!;
  return first === last ? String(first) : `${first}–${last}`;
}

/**
 * Свободные даты тура для выбора кнопками (#2970, «Изменить дату»): то же
 * условие, что у ближайшей свободной даты, плюс мест хватает на `people`.
 * `$1` — тур, `$2` — люди, `$3` — сколько дат, `$4` — одна дата или NULL
 * (проверка выбранной перед записью: названный человеком сегодняшний день
 * годится и вечером, список предлагает уже с завтрашнего).
 */
export const FREE_DATES_SQL = `
  SELECT ta_fd.date::text AS date, ${freeSlotsSql('ta_fd', 'ot_fd', 'occ_fd.taken')}::int AS free,
         (ta_fd.slots_origin IS NOT DISTINCT FROM 'platform_capacity') AS vedar, ta_fd.available_slots AS slots
    FROM tour_availability ta_fd
    JOIN operator_tours ot_fd ON ot_fd.id = ta_fd.operator_tour_id
    CROSS JOIN LATERAL (${occupiedOnDaySql({ booking: 'ob_fd', day: 'ta_fd.date', tourId: 'ta_fd.operator_tour_id' })}) occ_fd
   WHERE ta_fd.operator_tour_id = $1::bigint
     AND ta_fd.date >= CASE WHEN $4::date IS NULL THEN ${FIRST_OFFER_DAY_SQL} ELSE ${KAMCHATKA_TODAY_SQL} END
     AND ta_fd.date <= (NOW() AT TIME ZONE 'Asia/Kamchatka')::date + INTERVAL '1 year'
     AND COALESCE(ta_fd.is_cancelled, false) = false
     AND ta_fd.deleted_at IS NULL
     AND ($4::date IS NULL OR ta_fd.date = $4::date)
     AND ${freeSlotsSql('ta_fd', 'ot_fd', 'occ_fd.taken')} >= GREATEST($2::int, 1)
   ORDER BY ta_fd.date
   LIMIT $3::int`;

/** Есть ли у тура хоть одна будущая строка календаря: нет — «даты по заявке», а не «мест нет». */
export const TOUR_HAS_CALENDAR_SQL = `
  SELECT EXISTS (
    SELECT 1 FROM tour_availability ta_hc
     WHERE ta_hc.operator_tour_id = $1::bigint
       AND ta_hc.date >= (NOW() AT TIME ZONE 'Asia/Kamchatka')::date
       AND ta_hc.deleted_at IS NULL
  ) AS has`;

/**
 * Свободная дата: `free` — число мест для гейта и сообщения оператору;
 * `vedar` — число мест на дате назвал Ведар (метка 1543): туристу его не
 * показывают; `slots` — всего мест на дате (то самое число Ведара при
 * `vedar`), только оператору. Чтение базы ставит его всегда; нет его только
 * у подставных строк тестов.
 */
export type FreeDate = { date: string; free: number; vedar: boolean; slots?: number };

export type FreeDates =
  | { state: 'ok'; dates: FreeDate[]; hasCalendar: boolean }
  | { state: 'failed' };

const freeDateOf = (r: { date: string; free: number | string; vedar?: boolean | null; slots?: number | string | null }): FreeDate =>
  ({ date: r.date, free: Number(r.free), vedar: r.vedar === true, ...(r.slots != null ? { slots: Number(r.slots) } : {}) });

/** Свободные даты тура на `people` человек, по возрастанию; отказ базы — `failed` и SQLSTATE в лог. */
/**
 * Свободные даты тура РЯДОМ с датой заявки (план «после отказа», 2б): после
 * «Нет мест» на 15.01 человеку нужны соседние дни, а не ближайшие от сегодня
 * — январская заявка в ноябре получила бы ноябрьские даты. Те же условия
 * свободы, что FREE_DATES_SQL, плюс тур на витрине; `$4` — исключить (текущая
 * дата и даты прежних «Нет мест»), `$5` — дата, от которой мерить близость.
 */
export const NEAR_FREE_DATES_SQL = `
  SELECT ta_fd.date::text AS date, ${freeSlotsSql('ta_fd', 'ot_fd', 'occ_fd.taken')}::int AS free,
         (ta_fd.slots_origin IS NOT DISTINCT FROM 'platform_capacity') AS vedar, ta_fd.available_slots AS slots
    FROM tour_availability ta_fd
    JOIN operator_tours ot_fd ON ot_fd.id = ta_fd.operator_tour_id
    CROSS JOIN LATERAL (${occupiedOnDaySql({ booking: 'ob_fd', day: 'ta_fd.date', tourId: 'ta_fd.operator_tour_id' })}) occ_fd
   WHERE ta_fd.operator_tour_id = $1::bigint
     AND ${tourOpenByLinkSql('ot_fd')}
     AND ta_fd.date >= ${FIRST_OFFER_DAY_SQL}
     AND ta_fd.date <= (NOW() AT TIME ZONE 'Asia/Kamchatka')::date + INTERVAL '1 year'
     AND COALESCE(ta_fd.is_cancelled, false) = false
     AND ta_fd.deleted_at IS NULL
     AND NOT (ta_fd.date = ANY($4::date[]))
     AND ${freeSlotsSql('ta_fd', 'ot_fd', 'occ_fd.taken')} >= GREATEST($2::int, 1)
   ORDER BY abs(ta_fd.date - $5::date), ta_fd.date
   LIMIT $3::int`;

/**
 * Что календарь говорит об одной дате у набора туров (план «после отказа»,
 * этап 4а: «другие компании на вашу дату»). Строка есть только у тура, у
 * которого эта дата в календаре записана:
 *  - `closed` — дата закрыта (оператором или платформой, миграция 1421):
 *    на неё тур не зовём, даже если другого календаря у него нет;
 *  - `enough` — мест хватает на `people` человек, тем же условием свободы, что
 *    FREE_DATES_SQL.
 * Один запрос на набор, со шлюзом витрины. `$1` — туры, `$2` — дата, `$3` — люди.
 */
export const TOURS_ON_DATE_SQL = `
  SELECT ta_od.operator_tour_id::text AS tour_id,
         COALESCE(ta_od.is_cancelled, false) AS closed,
         (${freeSlotsSql('ta_od', 'ot_od', 'occ_od.taken')} >= GREATEST($3::int, 1)) AS enough,
         (ta_od.slots_origin IS NOT DISTINCT FROM 'platform_capacity') AS vedar
    FROM tour_availability ta_od
    JOIN operator_tours ot_od ON ot_od.id = ta_od.operator_tour_id
    CROSS JOIN LATERAL (${occupiedOnDaySql({ booking: 'ob_od', day: 'ta_od.date', tourId: 'ta_od.operator_tour_id' })}) occ_od
   WHERE ta_od.operator_tour_id = ANY($1::bigint[])
     AND ${publicTourSql('ot_od')}
     AND ta_od.date = $2::date
     AND ta_od.date >= ${FIRST_OFFER_DAY_SQL}
     AND ta_od.date <= (NOW() AT TIME ZONE 'Asia/Kamchatka')::date + INTERVAL '1 year'
     AND ta_od.deleted_at IS NULL`;

/**
 * `free` — на дату хватает мест; `closed` — дата в календаре тура закрыта. Тура нет ни там, ни там — даты в его календаре нет.
 * `vedar` — из `free`: число мест на этой дате назвал Ведар (метка 1543, lib/tours/seats-origin), оператор его не
 * подтверждал. Свободной дата считается как прежде (гейт и порядок метку не читают, план броней, вопросы 3 и 4) —
 * меняются только слова.
 */
export type ToursOnDate = { state: 'ok'; free: Set<string>; closed: Set<string>; vedar: Set<string> } | { state: 'failed' };

const ISO_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const TOUR_ID_ONLY = /^[0-9]{1,18}$/;

/** Что календарь говорит о дате у туров набора; отказ базы и кривая дата — `failed`, а не «ни у кого». */
export async function loadToursOnDate(tourIds: readonly string[], date: string, people: number): Promise<ToursOnDate> {
  if (!ISO_ONLY.test(date)) return { state: 'failed' };
  const ids = tourIds.filter((id) => TOUR_ID_ONLY.test(id));
  if (ids.length === 0) return { state: 'ok', free: new Set(), closed: new Set(), vedar: new Set() };
  try {
    const { rows } = await pool.query<{ tour_id: string; closed: boolean; enough: boolean; vedar: boolean | null }>(TOURS_ON_DATE_SQL, [ids, date, people]);
    const free = new Set<string>();
    const closed = new Set<string>();
    const vedar = new Set<string>();
    for (const r of rows) {
      if (r.closed === true) closed.add(String(r.tour_id));
      else if (r.enough === true) {
        free.add(String(r.tour_id));
        if (r.vedar === true) vedar.add(String(r.tour_id));
      }
    }
    return { state: 'ok', free, closed, vedar };
  } catch (err) {
    const code = (err as { code?: unknown })?.code;
    console.error('[nearest-free-date] календарь на дату у набора туров не прочитан:', typeof code === 'string' ? `SQLSTATE=${logText(code, 10)}` : 'SQLSTATE=нет');
    return { state: 'failed' };
  }
}

/** Даты рядом, по возрастанию. Кривые значения `exclude` отброшены: иначе приведение к date[] уронит запрос. */
export async function loadFreeDatesNear(
  tourId: number, people: number, around: string, exclude: readonly string[], limit: number,
): Promise<FreeDates> {
  if (!ISO_ONLY.test(around)) return { state: 'failed' };
  try {
    const [free, cal] = await Promise.all([
      pool.query<{ date: string; free: number; vedar: boolean | null; slots: number | null }>(NEAR_FREE_DATES_SQL, [tourId, people, limit, exclude.filter((d) => ISO_ONLY.test(d)), around]),
      pool.query<{ has: boolean }>(TOUR_HAS_CALENDAR_SQL, [tourId]),
    ]);
    const dates = free.rows.map(freeDateOf).sort((a, b) => a.date.localeCompare(b.date));
    return { state: 'ok', dates, hasCalendar: cal.rows[0]?.has === true };
  } catch (err) {
    const code = (err as { code?: unknown })?.code;
    console.error('[nearest-free-date] даты рядом не прочитаны:', typeof code === 'string' ? `SQLSTATE=${logText(code, 10)}` : 'SQLSTATE=нет');
    return { state: 'failed' };
  }
}

export async function loadFreeDates(tourId: number, people: number, limit: number, onlyDate: string | null = null): Promise<FreeDates> {
  try {
    const [free, cal] = await Promise.all([
      pool.query<{ date: string; free: number; vedar: boolean | null; slots: number | null }>(FREE_DATES_SQL, [tourId, people, limit, onlyDate]),
      pool.query<{ has: boolean }>(TOUR_HAS_CALENDAR_SQL, [tourId]),
    ]);
    return { state: 'ok', dates: free.rows.map(freeDateOf), hasCalendar: cal.rows[0]?.has === true };
  } catch (err) {
    const code = (err as { code?: unknown })?.code;
    console.error(
      '[nearest-free-date] свободные даты тура не прочитаны:',
      typeof code === 'string' ? `SQLSTATE=${logText(code, 10)}` : 'SQLSTATE=нет',
      logText(err instanceof Error ? err.message : err, 200),
    );
    return { state: 'failed' };
  }
}
