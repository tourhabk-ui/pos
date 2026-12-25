/**
 * «Куда водит» на странице компании /operators/[slug] — часть 3 шаблона
 * лендинга (задание Фло 05.12, слово владельца 04.12 «Да, передавай Фло»).
 *
 * Места — из туров этой компании, по трём записанным связям, тем же, что у
 * блока «Туры к этому месту» на карточке места (`placeTourLinksSql`,
 * lib/places/place-tours): главное место тура (`operator_tours.main_place_id`,
 * 1286, 1344), точка пути маршрута тура с родом связи `waypoint` и место из
 * программы тура (`operator_tour_places`, 1578). Связь
 * «рядом» и неразмеченная сюда не идут: место в 15 км от маршрута — не то,
 * куда компания водит. Места — только живые (видимые, не слитые), как в
 * каталоге. Туры — те же, что в блоке «Туры» этой страницы
 * (`tourOpenByLinkSql`): своя страница компании открывается по ссылке.
 *
 * Статус места на сегодня — правило карточки места (`placeDayStatus`) и её
 * слова (`placeDayAnswer`, lib/safety/place-day-words), без своих формулировок.
 * Страница собирается на каждый запрос (`dynamic = 'force-dynamic'`), статусы
 * не кэшируются. Это сегодняшняя обстановка, а не прогноз на даты туров, — так
 * и подписано на странице.
 *
 * Тур, у которого ни одно живое место не записано, карточку места не
 * получает: одна строка без статуса называет такие туры. Чего не знаем — так
 * и говорим (§4.0); отказ базы — третий исход, а не «мест нет».
 */
import { pool } from '@/lib/db-pool';
import { isoUtcSql } from '@/lib/db/timestamp-iso';
import { tourOpenByLinkSql } from '@/lib/tours/public-visibility';
import { isOutsideKraiSources } from '@/lib/safety/kuril-north';
import { decodeAlertText } from '@/lib/safety/alert-text';
import { placeDayStatus, type PlaceDayLevel } from '@/lib/safety/place-day-status';
import { placeDayAnswer } from '@/lib/safety/place-day-words';
import { REGIONAL_MCHS_RED_TITLE, REGIONAL_MCHS_YELLOW_TITLE } from '@/lib/places/place-status-view';
import type { PlaceStatusReason } from '@/lib/safety/place-day-status';
import { locationTypeLabelLower } from '@/lib/places/location-types';
import { ruPlacePath } from '@/lib/zh/pages';
import { logText } from '@/lib/log/log-text';

/** Туры страницы в её порядке: закреплённые вперёд, дальше по сезону (как getOperatorTours). */
const WITH_PAGE_TOURS = `
  WITH page_tours AS (
    SELECT ot.id, ot.title, ot.main_place_id, ot.route_id,
           row_number() OVER (ORDER BY (ot.pinned_at IS NULL), ot.pinned_at, ot.season_start NULLS LAST, ot.id) AS pos
      FROM operator_tours ot
     WHERE ot.operator_id::text = $1::text AND ${tourOpenByLinkSql('ot')}
  ),
  links AS (
    SELECT t.id AS tour_id, t.pos, t.main_place_id AS place_id
      FROM page_tours t
     WHERE t.main_place_id IS NOT NULL
    UNION ALL
    SELECT t.id, t.pos, rw.place_id
      FROM page_tours t
      JOIN kamchatka_routes kr ON kr.id = t.route_id AND kr.merged_into_id IS NULL
      JOIN route_waypoints rw ON rw.route_id = kr.id
     WHERE to_jsonb(rw)->>'link_kind' = 'waypoint'
    UNION ALL
    SELECT t.id, t.pos, otp.place_id
      FROM page_tours t
      JOIN operator_tour_places otp ON otp.tour_id = t.id
  ),
  live AS (
    SELECT l.tour_id, l.pos, p.id AS place_id
      FROM links l
      JOIN places p ON p.id = l.place_id AND p.is_visible = TRUE AND p.merged_into_id IS NULL
  )`;

/** Места туров компании со статусом на сегодня; порядок — по первому туру страницы, где место встречается. */
export const LANDING_PLACES_SQL = `
  ${WITH_PAGE_TOURS}
  SELECT p.id::text AS place_id, p.name AS place_name, p.slug AS place_slug, p.ark_id::text AS place_ark_id,
         p.location_type, p.zone,
         lrs.is_open, lrs.recommender_status AS status, ${isoUtcSql('lrs.updated_at')} AS status_at,
         lrs.status_reason, lrs.active_alerts, lrs.alert_message,
         MIN(live.pos) AS first_pos
    FROM live
    JOIN places p ON p.id = live.place_id
    LEFT JOIN location_real_time_status lrs ON lrs.agent_route_id = p.ark_id
   GROUP BY p.id, lrs.id
   ORDER BY MIN(live.pos), p.name`;

/** Туры страницы без единого живого места — названия, в порядке страницы. */
export const LANDING_TOURS_WITHOUT_PLACE_SQL = `
  ${WITH_PAGE_TOURS}
  SELECT t.title
    FROM page_tours t
   WHERE NOT EXISTS (SELECT 1 FROM live WHERE live.tour_id = t.id)
   ORDER BY t.pos`;

/**
 * Живые отзывы о компании на Ведаре — подзапрос к её строке partners (часть 4
 * шаблона): видимые отзывы о её турах (operator_tour_reviews, скрытые
 * модерацией не в счёт, как на карточке тура) и публичные отзывы о самом гиде
 * (guide_reviews, ревью Bugbot #4194). Счёт partners.review_count с миграции
 * 1101 никто не пересчитывает, и «отзывов нет» по нему было бы неправдой.
 * `partnerRef` — таблица или алиас partners в запросе.
 */
export function operatorReviewCountSql(partnerRef: string): string {
  if (!/^[a-z_][a-z0-9_]*$/i.test(partnerRef)) throw new Error('operatorReviewCountSql: недопустимое имя');
  return `((SELECT COUNT(*) FROM operator_tour_reviews r JOIN operator_tours ot ON ot.id = r.tour_id
             WHERE ot.operator_id = ${partnerRef}.id AND r.is_hidden = FALSE)
         + (SELECT COUNT(*) FROM guide_reviews gr
             WHERE gr.guide_id = ${partnerRef}.id AND gr.is_public = TRUE))::text`;
}

export interface LandingPlaceRow {
  place_id: string;
  place_name: string;
  place_slug: string | null;
  place_ark_id: string | null;
  location_type: string | null;
  zone: string | null;
  is_open: boolean | null;
  status: string | null;
  status_at: string | null;
  status_reason: string | null;
  active_alerts: string[] | null;
  alert_message: string | null;
}

export interface LandingPlace {
  id: string;
  name: string;
  href: string;
  /** «вулкан», «озеро» — тип места строчными; не записан — null. */
  type: string | null;
  level: PlaceDayLevel;
  /** Ответ словами карточки места: «Сегодня там опасно», «Серьёзных предупреждений нет». */
  answer: string;
  /**
   * Цвет дало краевое предупреждение МЧС (regional_mchs, regional_ban,
   * regional_critical), а не своя опасность места. Тогда answer — заголовок
   * плашки карточки места («По краю действует предупреждение МЧС»), а блок
   * говорит об этом одной спокойной строкой над списком (20.12).
   */
  regional: boolean;
  /** Причина цвета, записанная пересчётом, — чтобы блок знал, краевая ли она. */
  statusReason: PlaceStatusReason | null;
  /**
   * Первое записанное предупреждение или причина закрытия; у «не знаем» —
   * предупреждение последнего пересчёта с рамкой «В последнем пересчёте:», как на
   * карточке места. Нет — null, своего не придумываем.
   */
  reason: string | null;
  /** Время пересчёта сводок по месту (ISO), если оно было. */
  statusAt: string | null;
  /** Жёлтый от межсезонного закрытия троп парка (#3487): под списком — пояснение про выезды операторов. */
  parkSeason: boolean;
}

/** Сколько мест показывается; остальные названы числом, а не отрезаны молча. */
export const LANDING_PLACES_SHOWN = 12;

export type LandingPlacesResult =
  | {
    state: 'ok'; places: LandingPlace[]; hidden: number; toursWithoutPlace: string[];
    /**
     * Хоть одна показанная строка говорит, что сегодня: цвет пересчёта или
     * закрытие. Только тогда подпись — «Это сегодняшняя обстановка».
     */
    known: boolean;
    /** Время пересчёта, давшего цвет; цвета нет ни у одной строки — null. */
    checkedAt: string | null;
  }
  | { state: 'failed' };

function alertsOf(r: LandingPlaceRow): string[] {
  return [...new Set((r.active_alerts ?? []).map((a) => decodeAlertText(String(a)).trim()).filter(Boolean))];
}

export function landingPlace(r: LandingPlaceRow, now: number): LandingPlace {
  const day = placeDayStatus({
    isOpen: r.is_open,
    status: r.status,
    updatedAt: r.status_at,
    outsideKraiSources: isOutsideKraiSources(r.zone),
    reason: r.status_reason,
  }, now);
  const alerts = alertsOf(r);
  // Краевое предупреждение МЧС — словами плашки самой карточки места
  // (разделение 19.12, #4399): «По краю действует предупреждение МЧС» или
  // «Экстренное предупреждение МЧС по краю», а не «Сегодня там опасно».
  const regional = (day.level === 'yellow' && day.reason === 'regional_mchs')
    || (day.level === 'red' && (day.reason === 'regional_ban' || day.reason === 'regional_critical'));
  const answer = regional
    ? (day.level === 'red' ? REGIONAL_MCHS_RED_TITLE : REGIONAL_MCHS_YELLOW_TITLE)
    : placeDayAnswer(day, alerts.length);
  const note = r.alert_message?.trim() || null;
  // У «не знаем» прошлое предупреждение не роняется (тихо уронить ещё
  // действующее опаснее, чем показать его с рамкой давности — карточка места),
  // но и сегодняшним не выдаётся: рамка «В последнем пересчёте:».
  const last = note ?? alerts[0] ?? null;
  const reason = day.parkSeason ? null
    : day.level === 'unknown' ? (last ? `В последнем пересчёте: ${last}` : null)
    : day.level === 'closed' ? note
    : last;
  return {
    id: r.place_id,
    name: r.place_name,
    href: ruPlacePath({ id: r.place_id, slug: r.place_slug, ark_id: r.place_ark_id }),
    type: r.location_type ? locationTypeLabelLower(r.location_type) : null,
    level: day.level,
    answer,
    regional,
    statusReason: day.reason ?? null,
    reason,
    statusAt: r.status_at,
    parkSeason: day.parkSeason === true,
  };
}

const COLOUR: ReadonlySet<PlaceDayLevel> = new Set(['red', 'yellow', 'green']);

/**
 * Время пересчёта для подписи «сводки пересчитаны …» — самое позднее среди
 * строк, которые показывают цвет. Решают строки, а не свежесть сама по себе
 * (Bugbot #4186): свежий зелёный вне сводок края — «не знаем», и его время
 * подпись не называет; устаревший пересчёт цвета не даёт вовсе.
 */
function latestAt(places: LandingPlace[]): string | null {
  let best: string | null = null;
  let bestMs = -Infinity;
  for (const p of places) {
    if (!COLOUR.has(p.level)) continue;
    const ms = p.statusAt ? Date.parse(p.statusAt) : NaN;
    if (Number.isFinite(ms) && ms > bestMs) { bestMs = ms; best = p.statusAt; }
  }
  return best;
}

export function landingPlacesFromRows(
  placeRows: readonly LandingPlaceRow[],
  tourTitles: readonly string[],
  now: number,
): Extract<LandingPlacesResult, { state: 'ok' }> {
  const all = placeRows.map((r) => landingPlace(r, now));
  const places = all.slice(0, LANDING_PLACES_SHOWN);
  return {
    state: 'ok',
    places,
    hidden: all.length - places.length,
    toursWithoutPlace: tourTitles.filter((t) => t.trim() !== ''),
    // Закрытие человеком — тоже сегодняшнее знание, даже при устаревшем пересчёте.
    known: places.some((p) => p.level !== 'unknown'),
    checkedAt: latestAt(places),
  };
}

export async function loadLandingPlaces(operatorId: string, now: number = Date.now()): Promise<LandingPlacesResult> {
  try {
    // Два запроса на пуле, не на клиенте транзакции: параллельно можно.
    const [placesRes, toursRes] = await Promise.all([
      pool.query<LandingPlaceRow>(LANDING_PLACES_SQL, [operatorId]),
      pool.query<{ title: string }>(LANDING_TOURS_WITHOUT_PLACE_SQL, [operatorId]),
    ]);
    return landingPlacesFromRows(placesRes.rows, toursRes.rows.map((r) => r.title), now);
  } catch (err) {
    const code = (err as { code?: unknown })?.code;
    console.error('[landing-places] места туров компании не прочитаны', {
      operatorId: logText(operatorId, 80),
      sqlstate: typeof code === 'string' ? logText(code, 10) : null,
      message: logText(err instanceof Error ? err.message : err, 200),
    });
    return { state: 'failed' };
  }
}
