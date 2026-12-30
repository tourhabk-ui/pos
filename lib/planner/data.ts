/**
 * Planner Data Layer — all DB queries for real operator data.
 * Request-scoped cache (Map per recommendTrip call) prevents duplicate queries.
 */

import { occupiedOnDaySql } from '@/lib/bookings/occupancy';
import { pool } from '@/lib/db-pool';
import { KAMCHATKA_TODAY_SQL } from '@/lib/dates/kamchatka-today-sql';
import { isoUtcSql } from '@/lib/db/timestamp-iso';
import { placeDayStatus } from '@/lib/safety/place-day-status';
import { isOutsideKraiSources } from '@/lib/safety/kuril-north';
import type { ZoneId } from '@/lib/planner/engine';
import { rawTypesFor, normalizeActivity, ACTIVITY_CONSTRAINTS } from '@/lib/planner/constants';
import { seasonCoversMonth } from '@/lib/tours/season-month';
import { keepsScheduleSql } from '@/lib/tours/schedule';
import { publicTourSql } from '@/lib/tours/public-visibility';
import { nearestFreeDateSql, nearestFreeDateInWindowSql } from '@/lib/tours/nearest-free-date';
import { anyDayOpenSql } from '@/lib/tours/schedule-kind';
import { orderOffersBy } from '@/lib/tours/offer-order';
import { zoneMatchSql } from '@/lib/planner/zone-match';
import type { SelfSafetyRow } from '@/lib/planner/travel-style';
import { publicPartnerSql } from '@/lib/partners/test-profile';

// ── Cache ────────────────────────────────────────────────────────────────────

export type PlannerCache = Map<string, unknown>;

export function createPlannerCache(): PlannerCache {
  return new Map();
}

function cached<T>(cache: PlannerCache, key: string, fn: () => Promise<T>): Promise<T> {
  const hit = cache.get(key) as T | undefined;
  if (hit !== undefined) return Promise.resolve(hit);
  return fn().then(result => {
    cache.set(key, result);
    return result;
  });
}

// ── Types ────────────────────────────────────────────────────────────────────

export interface RealTour {
  tourId: string;
  title: string;
  shortDescription: string | null;
  operatorName: string;
  operatorSlug: string;
  operatorRating: number;
  operatorReviewCount: number;
  operatorVerified: boolean;
  tourRating: number | null;
  tourReviewCount: number;
  basePrice: number;
  priceUnit: string;
  /**
   * Потолок группы тура; `null` — группа без ограничения
   * (`group_size_unlimited`, аудит 07.11, E3). Своего потолка план не
   * выдумывает: до 07.11 пустое поле становилось 20.
   */
  maxParticipants: number | null;
  /** Нижняя граница группы; `null` — не записана. */
  minParticipants: number | null;
  durationHours: number | null;
  /**
   * Дни тура словами оператора (`multi_day_count`). Бронь считает длительность
   * сначала по ним (lib/bookings/duration), и план обязан считать так же.
   */
  multiDayCount: number | null;
  difficulty: string | null;
  weatherDependent: boolean;
  seasonStart: string | null;
  seasonEnd: string | null;
  /** Состав тура. `null` — оператор не заполнял; см. lodging-included. */
  included: string[] | null;
  lat: number;
  lng: number;
  /**
   * Точка места записана у тура (`operator_tours.latitude/longitude`).
   * `false` — точки нет, и `lat/lng` — центр Петропавловска для карты, а не
   * место тура: расстояние до него не проверяется (аудит дорог 22.11).
   * Нет поля — старый вызов, считать как `true`.
   */
  coordsKnown?: boolean;
  zone: string;
  activityType: string;
  /** Адрес карточки (`operator_tours.slug`). Нет — ссылка по числу, если id число; UUID без адреса не публикуется. */
  slug?: string | null;
  /**
   * Главное место тура (`operator_tours.main_place_id` → `places`), как
   * записано: имя, зона и точка места (PDF владельца 23.11: вертолёт на
   * Толбачик без маршрута считался «городским» и показывался Авачинской
   * зоной с авачинской погодой). Нет поля или `null` — место не записано.
   * `openFrom` / `openTo` — окно карточки места (`location_safety_profile`),
   * живое, без кэша. Окна нет — место этим полем не закрыто.
   */
  place?: {
    name: string;
    zone: string | null;
    lat: number | null;
    lng: number | null;
    slug?: string | null;
    openFrom?: string | null;
    openTo?: string | null;
    /**
     * Уровень карточки места на сегодня (`placeDayStatus`). Нет пересчёта
     * или он старше трёх часов — `unknown`, не красный. Это не статус на
     * дату тура.
     */
    level?: 'closed' | 'red' | 'yellow' | 'green' | 'unknown' | null;
    /** Место отмечено закрытым. `false` красный park_closure не отменяет. */
    closed?: boolean;
    /** Текст сводки места (`alert_message`). Пусто — сводки в строке нет. */
    parkSummary?: string | null;
  } | null;
}

export interface SlotInfo {
  date: string;
  availableSlots: number;
  bookedSlots: number;
  remaining: number;
  priceOverride: number | null;
  /**
   * Число мест на дате назвал Ведар, а не оператор (метка 1543,
   * `slots_origin = 'platform_capacity'`). ИИ-агенту такая дата идёт без числа
   * (`seatsForAgent`, lib/tours/seats-origin); гейт заявки считает места как
   * прежде. Необязательно только для подставных данных тестов: чтение базы
   * ставит его всегда.
   */
  vedarSeats?: boolean;
}

export interface ZoneCapacityInfo {
  tourCount: number;
  totalSlots: number;
  totalBooked: number;
  /**
   * Занятость зоны в процентах, или `null` — НЕ ИЗМЕРЕНА.
   *
   * `null` в двух случаях, и оба не равны нулю: слотов на эти даты нет вовсе
   * (делить не на что) и запрос не выполнился. До 27.09 оба отдавали 0, то
   * есть «не знаем» было неотличимо от «свободно» (§4.0). Разница стала
   * видимой, когда это число пошло НА ЭКРАН меткой загрузки зоны: «свободно»
   * там — обещание, а «слотов нет» — совсем другая новость.
   */
  utilizationPercent: number | null;
}

export interface AlternativeTour {
  tourId: string;
  /** Адрес карточки (ЧПУ, миграция 1114); нет — ссылка по числу. */
  slug?: string | null;
  title: string;
  basePrice: number;
  discountPercent: number;
  priority: number;
}

export interface ReviewSignal {
  avgRating: number;
  totalReviews: number;
  verifiedReviews: number;
  recentPositivePercent: number;
}

// ── Queries ──────────────────────────────────────────────────────────────────

/**
 * Туры зоны и вида — порядком правила 1в (слово владельца 29.10, lib/tours/
 * offer-order): сначала со свободной датой по ближайшему выезду, остальные —
 * жребием дня. До 29.10 здесь стояли рейтинги и `RANDOM()`: план на одних и
 * тех же данных менялся от запроса к запросу, а рейтинг поднимал туры по
 * оценкам, которых у большинства нет. Порядок считается в TypeScript после
 * SQL, потолок `limit` отрезается после порядка.
 *
 * ── `null` — это «не смогли спросить», и оно НЕ равно пустому списку ─────
 *
 * До 19.09 отказ запроса возвращал `[]`, то есть ровно то же, что «туров в
 * этой зоне нет». Движок читал это как факт о каталоге и собирал общий день,
 * а перепись того дня объяснила пустой план сезоном — при том что с тем же
 * исходом запрос мог просто упасть. Доказать было нечем: два разных мира
 * выглядели одинаково (§4.0).
 *
 * Теперь: `[]` — спросили, туров нет; `null` — спросить не вышло, и
 * вызывающий обязан сказать об этом словами, а не выдать за знание.
 *
 * Отказ кэшируется наравне с ответом — намеренно. Кэш живёт один вызов
 * `recommendTrip`, и долбиться в упавшую базу по разу на зону незачем.
 *
 * `window` — окно дат поездки (YYYY-MM-DD). Есть — «ближайший выезд» правила
 * 1в считается в днях поездки, и срез `limit` отрезает уже после этого (аудит
 * 07.11, E5): иначе тур с выездами в дни поездки уступал место туру с выездом
 * завтра. Нет — ближайший выезд вообще, как у витрин.
 */
const validTourCoord = (v: unknown): number | null => {
  const n = parseFloat(String(v));
  return Number.isFinite(n) && n !== 0 ? n : null;
};

/**
 * Координаты тура: сначала свои (`ot.latitude/longitude`), если пустые —
 * точка связанного места (`places.lat/lng` по `main_place_id`). Без обеих
 * точек — фолбэк в центр Петропавловска с честным `coordsKnown: false`.
 */
export function resolveTourCoords(r: {
  lat: unknown;
  lng: unknown;
  place_lat?: unknown;
  place_lng?: unknown;
}): { lat: number; lng: number; coordsKnown: boolean } {
  const tLat = validTourCoord(r.lat);
  const tLng = validTourCoord(r.lng);
  if (tLat !== null && tLng !== null) return { lat: tLat, lng: tLng, coordsKnown: true };
  const pLat = validTourCoord(r.place_lat);
  const pLng = validTourCoord(r.place_lng);
  if (pLat !== null && pLng !== null) return { lat: pLat, lng: pLng, coordsKnown: true };
  return { lat: 53.01, lng: 158.65, coordsKnown: false };
}

export async function fetchRealToursForZone(
  zone: ZoneId,
  activityType: string,
  limit: number,
  cache: PlannerCache,
  window?: { from: string; to: string } | null,
): Promise<RealTour[] | null> {
  // Лимит — в ключе (независимая проверка 07.11): без него первый вызов,
  // оценка зоны с лимитом 3, оставлял в кэше три тура, и блок зоны видел их
  // же, сколько бы дней в нём ни было.
  const inWindow = window && /^\d{4}-\d{2}-\d{2}$/.test(window.from) && /^\d{4}-\d{2}-\d{2}$/.test(window.to) ? window : null;
  return cached(cache, `tours:${zone}:${activityType}:${limit}:${inWindow ? `${inWindow.from}:${inWindow.to}` : '-'}`, async () => {
    try {
      const { rows } = await pool.query<{
        tour_id: string;
        title: string;
        short_description: string | null;
        nearest_free_date: string | null;
        any_day_open: boolean | null;
        base_price: string;
        price_unit: string;
        max_participants: number | null;
        min_participants: number | null;
        group_size_unlimited: boolean;
        duration_hours: number | null;
        multi_day_count: number | null;
        difficulty: string | null;
        weather_dependent: boolean;
        season_start: string | null;
        season_end: string | null;
        lat: number;
        lng: number;
        zone: string | null;
        activity_type: string;
        included: string[] | null;
        tour_rating: string | null;
        tour_review_count: string;
        operator_name: string;
        operator_slug: string;
        operator_rating: string;
        operator_review_count: string;
        operator_verified: boolean;
        place_name: string | null;
        place_zone: string | null;
        place_lat: number | string | null;
        place_lng: number | string | null;
        tour_slug: string | null;
        place_slug: string | null;
        place_open_from: string | null;
        place_open_to: string | null;
        place_is_open: boolean | null;
        place_status: string | null;
        place_status_reason: string | null;
        place_alert_message: string | null;
        place_status_at: string | null;
      }>(
        `SELECT
          ot.id AS tour_id, ot.title, ot.short_description,
          ot.base_price, ot.price_unit,
          ot.max_participants, ot.min_participants, ot.duration_hours, ot.multi_day_count,
          COALESCE(ot.group_size_unlimited, FALSE) AS group_size_unlimited,
          ot.difficulty, ot.weather_dependent,
          ot.season_start::text, ot.season_end::text,
          ot.latitude AS lat, ot.longitude AS lng,
          ot.activity_type,
          ot.included,
          ot.slug AS tour_slug,
          ark.zone,
          ot.rating AS tour_rating,
          COALESCE(ot.review_count, 0) AS tour_review_count,
          p.name AS operator_name, p.slug AS operator_slug,
          COALESCE(p.rating, 0) AS operator_rating,
          COALESCE(p.review_count, 0) AS operator_review_count,
          COALESCE(p.is_verified, false) AS operator_verified,
          mp.name AS place_name, mp.zone AS place_zone, mp.lat AS place_lat, mp.lng AS place_lng,
          mp.slug AS place_slug,
          sp.place_open_from, sp.place_open_to,
          lrs.is_open AS place_is_open, lrs.recommender_status AS place_status,
          lrs.status_reason AS place_status_reason, lrs.alert_message AS place_alert_message,
          ${isoUtcSql('lrs.updated_at')} AS place_status_at,
          ${inWindow ? nearestFreeDateInWindowSql('ot', '$3', '$4') : nearestFreeDateSql('ot')} AS nearest_free_date,
          ${anyDayOpenSql('ot')} AS any_day_open
        FROM operator_tours ot
        JOIN partners p ON p.id = ot.operator_id
        LEFT JOIN agent_route_knowledge ark ON ark.id = ot.agent_route_id
        LEFT JOIN places mp ON mp.id = ot.main_place_id AND mp.is_visible = TRUE AND mp.merged_into_id IS NULL
        LEFT JOIN LATERAL (
          SELECT open_from_date::text AS place_open_from, open_to_date::text AS place_open_to
            FROM location_safety_profile
           WHERE agent_route_id = mp.ark_id
           ORDER BY open_to_date DESC NULLS LAST
           LIMIT 1
        ) sp ON TRUE
        LEFT JOIN location_real_time_status lrs ON lrs.agent_route_id = mp.ark_id
        WHERE ${zoneMatchSql('ark', '$1')}
          AND ot.activity_type = ANY($2)
          AND ${publicTourSql('ot')}
          AND ${publicPartnerSql('p')}`,
        inWindow ? [zone, rawTypesFor(activityType), inWindow.from, inWindow.to] : [zone, rawTypesFor(activityType)]
      );

      const ordered = orderOffersBy(rows, r => ({ id: String(r.tour_id), nearestFreeDate: r.nearest_free_date ?? null, anyDayOpen: r.any_day_open ?? null }))
        .slice(0, Math.max(0, limit));

      return ordered.map(r => ({
        tourId: r.tour_id,
        title: r.title,
        shortDescription: r.short_description,
        operatorName: r.operator_name,
        operatorSlug: r.operator_slug,
        operatorRating: parseFloat(String(r.operator_rating)) || 0,
        operatorReviewCount: parseInt(String(r.operator_review_count), 10) || 0,
        operatorVerified: r.operator_verified,
        tourRating: r.tour_rating ? parseFloat(String(r.tour_rating)) : null,
        tourReviewCount: parseInt(String(r.tour_review_count), 10) || 0,
        basePrice: parseFloat(String(r.base_price)) || 0,
        priceUnit: r.price_unit ?? 'per_person',
        maxParticipants: r.group_size_unlimited ? null : (r.max_participants ?? null),
        minParticipants: r.min_participants ?? null,
        durationHours: r.duration_hours,
        multiDayCount: r.multi_day_count ?? null,
        difficulty: r.difficulty,
        weatherDependent: r.weather_dependent ?? false,
        seasonStart: r.season_start,
        seasonEnd: r.season_end,
        included: Array.isArray(r.included) ? r.included : null,
        ...resolveTourCoords(r),
        zone: r.zone ?? zone,
        activityType: r.activity_type ?? activityType,
        slug: r.tour_slug ?? null,
        place: r.place_name ? (() => {
          const day = placeDayStatus({
            isOpen: r.place_is_open ?? null,
            status: r.place_status ?? null,
            updatedAt: r.place_status_at ?? null,
            outsideKraiSources: isOutsideKraiSources(r.place_zone ?? null),
            reason: r.place_status_reason ?? null,
          });
          const summary = (r.place_alert_message ?? '').trim();
          return {
            name: r.place_name,
            zone: r.place_zone ?? null,
            lat: Number.isFinite(parseFloat(String(r.place_lat))) ? parseFloat(String(r.place_lat)) : null,
            lng: Number.isFinite(parseFloat(String(r.place_lng))) ? parseFloat(String(r.place_lng)) : null,
            slug: r.place_slug ?? null,
            openFrom: r.place_open_from ?? null,
            openTo: r.place_open_to ?? null,
            level: day.level,
            closed: r.place_is_open === false,
            parkSummary: summary || null,
          };
        })() : null,
      }));
    } catch (err) {
      // Молчать нельзя: имя проверки и причина — в лог (§4.0). Пустой catch
      // превращал поломку в «данных нет».
      const message = err instanceof Error ? err.message : String(err);
      console.error(`[planner] туры зоны не прочитались (${zone}/${activityType}):`, message);
      return null;
    }
  });
}

/**
 * Check slot availability for a specific tour in a date range.
 */
export async function fetchAvailabilityForTour(
  tourId: string,
  dateFrom: string,
  dateTo: string,
  cache: PlannerCache
): Promise<SlotInfo[]> {
  return cached(cache, `avail:${tourId}:${dateFrom}:${dateTo}`, async () => {
    try {
      // Занятость — из реальных броней, не из счётчика booked_slots:
      // счётчик пишет только payment-webhook («оплаченные участники»),
      // неоплаченные брони для него невидимы, и remaining завышался бы —
      // планировщик показывал бы места, по которым гейт бронь отклонит.
      // Статусы и кламп по max_participants — как в /api/tours/[id]/slots.
      const { rows } = await pool.query<{
        date: string;
        available_slots: number;
        booked_slots: number;
        remaining: number;
        price_override: number | null;
        vedar_seats: boolean;
      }>(
        `SELECT
          ta.date::text,
          ta.available_slots,
          occ.taken AS booked_slots,
          GREATEST(0, LEAST(ta.available_slots, COALESCE(ot.max_participants, ta.available_slots)) - occ.taken) AS remaining,
          ta.base_price_override AS price_override,
          (ta.slots_origin IS NOT DISTINCT FROM 'platform_capacity') AS vedar_seats
        FROM tour_availability ta
        JOIN operator_tours ot ON ot.id = ta.operator_tour_id
        CROSS JOIN LATERAL (
          ${occupiedOnDaySql({ booking: 'ob', day: 'ta.date', tourId: 'ta.operator_tour_id' })}
        ) occ
        WHERE ta.operator_tour_id = $1
          AND ta.date BETWEEN $2::date AND $3::date
          AND ta.is_cancelled = FALSE
          AND ta.deleted_at IS NULL
          AND GREATEST(0, LEAST(ta.available_slots, COALESCE(ot.max_participants, ta.available_slots)) - occ.taken) > 0
        ORDER BY ta.date ASC`,
        [tourId, dateFrom, dateTo]
      );

      return rows.map(r => ({
        date: r.date,
        availableSlots: r.available_slots,
        bookedSlots: r.booked_slots,
        remaining: r.remaining,
        priceOverride: r.price_override,
        vedarSeats: r.vedar_seats === true,
      }));
    } catch (err) {
      // Пустой список здесь значил «мест нет», хотя это «проверить не смог»
      // (§4.0, аудит MCP 29.09): при отказе БД агент честно отвечал «свободных
      // дат нет». Отказ летит наверх — у вызывающих своя ветка «не смог».
      const e = err as { code?: string; message?: string };
      console.error(`[planner] занятость тура ${tourId} не прочиталась:`, { sqlstate: e?.code, message: e?.message });
      throw new Error('Не удалось проверить занятость тура — попробуйте позже.');
    }
  });
}

/**
 * Aggregate capacity utilization for a zone in a date range.
 */
export async function fetchZoneCapacity(
  zone: ZoneId,
  dateFrom: string,
  dateTo: string,
  cache: PlannerCache
): Promise<ZoneCapacityInfo> {
  return cached(cache, `cap:${zone}:${dateFrom}:${dateTo}`, async () => {
    try {
      const { rows } = await pool.query<{
        tour_count: string;
        total_slots: string;
        total_booked: string;
      }>(
        // Занятость зоны — из v_tour_daily_occupancy (реальные брони с
        // разворотом многодневных диапазонов, migration 140), не из
        // счётчика booked_slots (пишется только при оплате). VIEW считает
        // статусы 'new'/'confirmed' — уже гейткиперского NOT IN, но для
        // мягкого штрафа зоны (-10 при >80%) это допустимо, а multi-day
        // разворот тут важнее.
        `SELECT
          COUNT(DISTINCT ot.id) AS tour_count,
          COALESCE(SUM(ta.available_slots), 0) AS total_slots,
          COALESCE(SUM(COALESCE(occ.occupied, 0)), 0) AS total_booked
        FROM operator_tours ot
        LEFT JOIN agent_route_knowledge ark ON ark.id = ot.agent_route_id
        LEFT JOIN tour_availability ta ON ta.operator_tour_id = ot.id
          AND ta.date BETWEEN $2::date AND $3::date
          AND ta.is_cancelled = FALSE
        LEFT JOIN v_tour_daily_occupancy occ
          ON occ.operator_tour_id = ta.operator_tour_id
          AND occ.date = ta.date
        -- Предикат зоны — ТОТ ЖЕ, что у отбора туров на день: одна функция
        -- zoneMatchSql (lib/planner/zone-match). Тур без зоны — городской.
        -- До 27.09 здесь был строгий предикат, и заполненность туров, которые
        -- движок ставит в Авачинскую зону, не считалась никогда; до 07.11
        -- (E4) оба запроса брали в Авачинскую зону туры любой зоны.
        WHERE ${zoneMatchSql('ark', '$1')}
          AND ${publicTourSql('ot')}`,
        [zone, dateFrom, dateTo]
      );

      const r = rows[0];
      const totalSlots = parseInt(String(r?.total_slots ?? '0'), 10);
      const totalBooked = parseInt(String(r?.total_booked ?? '0'), 10);
      return {
        tourCount: parseInt(String(r?.tour_count ?? '0'), 10),
        totalSlots,
        totalBooked,
        utilizationPercent: totalSlots > 0 ? Math.round((totalBooked / totalSlots) * 100) : null,
      };
    } catch (err) {
      // Отказ не глушится: имя и SQLSTATE в лог, наружу — «не измерено».
      const code = err && typeof err === 'object' && 'code' in err ? String((err as { code: unknown }).code) : '?';
      console.error(`[planner] занятость зоны ${zone} не посчитана (SQLSTATE ${code}): ${err instanceof Error ? err.message : String(err)}`);
      return { tourCount: 0, totalSlots: 0, totalBooked: 0, utilizationPercent: null };
    }
  });
}

/**
 * Get contingency alternatives for a tour.
 */
export async function fetchContingencyAlternatives(
  tourId: string,
  cache: PlannerCache
): Promise<AlternativeTour[]> {
  return cached(cache, `alt:${tourId}`, async () => {
    try {
      const { rows } = await pool.query<{
        tour_id: string;
        slug: string | null;
        title: string;
        base_price: string;
        discount_percent: number;
        priority: number;
      }>(
        `SELECT
          cr.alternative_tour_id AS tour_id,
          ot.slug, ot.title, ot.base_price,
          cr.discount_percent, cr.priority
        FROM contingency_rules cr
        JOIN operator_tours ot ON ot.id = cr.alternative_tour_id
        WHERE cr.primary_tour_id = $1
          AND cr.is_active = TRUE
          -- Запасной тур предлагается туристу в плане — значит, это тур
          -- витрины (находка аудита 15.10 P1-04): копия флагов здесь не
          -- смотрела is_published, и снятый с витрины тур вставал в план
          -- запасным вариантом со ссылкой на карточку, отвечающую 404.
          AND ${publicTourSql('ot')}
        ORDER BY cr.priority ASC
        LIMIT 3`,
        [tourId]
      );

      return rows.map(r => ({
        tourId: r.tour_id,
        slug: r.slug,
        title: r.title,
        basePrice: parseFloat(String(r.base_price)) || 0,
        discountPercent: r.discount_percent ?? 0,
        priority: r.priority,
      }));
    } catch {
      return [];
    }
  });
}

/**
 * Get review quality signals for a tour or operator.
 */
export async function fetchReviewSignals(
  tourId: string,
  cache: PlannerCache
): Promise<ReviewSignal | null> {
  return cached(cache, `rev:${tourId}`, async () => {
    try {
      const { rows } = await pool.query<{
        avg_rating: string;
        total_reviews: string;
        verified_reviews: string;
        recent_positive_percent: string;
      }>(
        `SELECT
          COALESCE(AVG(rating), 0) AS avg_rating,
          COUNT(*) AS total_reviews,
          COUNT(*) FILTER (WHERE is_verified = TRUE) AS verified_reviews,
          COALESCE(
            COUNT(*) FILTER (WHERE rating >= 4 AND created_at > NOW() - INTERVAL '6 months') * 100.0 /
            NULLIF(COUNT(*) FILTER (WHERE created_at > NOW() - INTERVAL '6 months'), 0),
            0
          ) AS recent_positive_percent
        FROM reviews
        WHERE tour_id = $1`,
        [tourId]
      );

      const r = rows[0];
      if (!r) return null;
      const total = parseInt(String(r.total_reviews), 10);
      if (total === 0) return null;

      return {
        avgRating: parseFloat(String(r.avg_rating)) || 0,
        totalReviews: total,
        verifiedReviews: parseInt(String(r.verified_reviews), 10) || 0,
        recentPositivePercent: parseFloat(String(r.recent_positive_percent)) || 0,
      };
    } catch {
      return null;
    }
  });
}

/**
 * Активности, на которые в этом месяце РЕАЛЬНО есть на что записаться.
 *
 * ── Зачем (замер с прода 20.09, MCP `get_tours`) ─────────────────────────
 *
 * Семь живых туров из восьми — рыболовные, и один из них называется
 * «Осенняя рыбалка (октябрь-ноябрь)» с ближайшей датой 1 октября. А
 * `ACTIVITY_CONSTRAINTS.fishing.months` — `[6,7,8,9]`. То есть зашитая
 * таблица отвечала туристу «в октябре рыбалка не сезон» ровно тогда, когда
 * оператор её продаёт. Мы отказывались продавать единственное, что у нас
 * есть.
 *
 * Свидетель здесь — СЛОТ, а не объявленный `season_start`/`season_end`.
 * Слот значит «оператор открыл запись на этот день»: это его действие, а не
 * его описание, и устареть незаметно оно не может. Объявленный сезон мог бы
 * остаться с прошлого года.
 *
 * Таблица движка при этом НЕ отменяется: она остаётся полом (см.
 * `inSeason` в engine), а каталог может окно только расширить. Так сделано
 * потому, что таблица несёт не только коммерцию, но и безопасность — «снег
 * на тропах тает к середине июня». Расхождение между полом и каталогом
 * турист видит словами, а не разрешается молча в чью-то пользу (§4.0).
 *
 * `null` — спросить не вышло. Тогда действует один пол, и вызывающий
 * говорит об этом вслух: «не знаем» не равно «каталог пуст».
 */
export async function fetchActivitiesBookableInMonth(
  month: number,
  cache: PlannerCache,
): Promise<Set<string> | null> {
  return cached(cache, `bookable-month:${month}`, async () => {
    try {
      const { rows } = await pool.query<{ activity_type: string }>(
        `SELECT DISTINCT ot.activity_type
           FROM operator_tours ot
           JOIN partners p ON p.id = ot.operator_id
           JOIN tour_availability ta ON ta.operator_tour_id = ot.id
          WHERE ${publicTourSql('ot')}
            AND ${publicPartnerSql('p')}
            AND ta.available_slots > COALESCE(ta.booked_slots, 0)
            AND ta.date >= ${KAMCHATKA_TODAY_SQL}
            AND EXTRACT(MONTH FROM ta.date) = $1`,
        [month],
      );
      // Слово оператора переводится в ключ движка здесь же: сравнивать их
      // будут с интересами туриста, а те — всегда ключи.
      return new Set(rows.map((r) => normalizeActivity(r.activity_type)));
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`[planner] каталог за месяц ${month} не прочитался:`, message);
      return null;
    }
  });
}

/**
 * Активности туров БЕЗ календаря: их даты свободны для заявки в любом месяце
 * (решение владельца 08.10: «сделай все даты свободными, можно только
 * отправить заявку оператору»).
 *
 * `fetchActivitiesBookableInMonth` видит месяц только через строки
 * расписания, а у тура без календаря их нет вовсе. Поэтому 08.10 план «вулканы
 * в октябре, с оператором» отвечал «не сезон» при одиннадцати турах «Края
 * Вулканов» в каталоге: ни у одного нет расписания, и ни один не открывал
 * месяц. Здесь — отдельным списком, а не подмешано в тот: месяц, открытый
 * записью оператора, и месяц, открытый тем, что календаря нет вовсе, — разные
 * основания, и человеку о них говорится разными словами.
 *
 * Правило «ведёт расписание» — общее (`keepsScheduleSql`): то же, что у
 * get_tour_availability и каталога. `null` — спросить не вышло.
 */
export async function fetchActivitiesOnRequest(cache: PlannerCache, month?: number): Promise<Set<string> | null> {
  // Месяц (21.11): тур без календаря открывает своё занятие только в месяцы
  // своего сезона (season_start/season_end, lib/tours/season-month). Сезона
  // в данных нет — только месяцы нашего ориентира: иначе тур медведей без
  // дат открывал медведей в январе. Без месяца — прежний ответ (все занятия).
  return cached(cache, `on-request-activities:${month ?? '-'}`, async () => {
    try {
      const { rows } = await pool.query<{ activity_type: string; season_start: string | null; season_end: string | null }>(
        `SELECT DISTINCT ot.activity_type, ot.season_start::text AS season_start, ot.season_end::text AS season_end
           FROM operator_tours ot
           JOIN partners p ON p.id = ot.operator_id
          WHERE ${publicTourSql('ot')}
            AND ${publicPartnerSql('p')}
            AND ot.activity_type IS NOT NULL
            AND NOT ${keepsScheduleSql('ot.id')}`,
      );
      const out = new Set<string>();
      for (const r of rows) {
        const activity = normalizeActivity(r.activity_type);
        if (month === undefined) { out.add(activity); continue; }
        const covers = seasonCoversMonth(r.season_start, r.season_end, month);
        const floor = ACTIVITY_CONSTRAINTS[activity]?.months.includes(month) ?? false;
        if (covers === true || (covers === null && floor)) out.add(activity);
      }
      return out;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('[planner] туры без календаря не прочитались:', message);
      return null;
    }
  });
}

/**
 * Ведёт ли тур расписание — для стиля «С оператором», где тур без свободных
 * дат в окне поездки снимается с плана. Тур без календаря свободных дат не
 * имеет никогда, и снимался всегда — хотя заявку на любую его дату оператор
 * принимает. Три исхода: true / false / null — «не смог проверить».
 */
export async function fetchTourKeepsSchedule(tourId: string, cache: PlannerCache): Promise<boolean | null> {
  return cached(cache, `keeps-schedule:${tourId}`, async () => {
    try {
      const { rows } = await pool.query<{ has: boolean }>(
        `SELECT ${keepsScheduleSql('$1')} AS has`,
        [tourId],
      );
      return rows[0]?.has === true;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`[planner] расписание тура ${tourId} не прочиталось:`, message);
      return null;
    }
  });
}

/**
 * Данные безопасности кандидатов в самостоятельный день (стиль «Сам» и
 * подмена тура в стиле «С оператором»; правила — `lib/planner/travel-style`).
 *
 * Кандидаты приходят из `agent_route_knowledge`, где id маршрута — это
 * `COALESCE(ark_id, id)`, а id места — `places.ark_id`. Поэтому ищем по
 * обеим таблицам сразу: маршрут — в `kamchatka_routes`, место — его
 * профиль в `location_safety_profile` (`agent_route_id = places.ark_id`).
 *
 * `null` — спросить не вышло. Вызывающий обязан считать это «не знаем» и
 * НЕ ставить самостоятельный день (§4.0): отказ запроса здесь — не повод
 * разрешить человеку идти одному. Id без строки в ответе — тоже «не знаем».
 */
export async function fetchSelfSafety(
  ids: string[],
  cache: PlannerCache,
): Promise<Map<string, SelfSafetyRow> | null> {
  if (ids.length === 0) return new Map();
  const key = `self-safety:${[...ids].sort().join(',')}`;
  return cached(cache, key, async () => {
    try {
      const { rows } = await pool.query<{
        id: string;
        is_route: boolean;
        route_difficulty: string | null;
        mchs_registration_required: boolean | null;
        route_registration_required: boolean | null;
        has_profile: boolean;
        sat_communicator_required: boolean | null;
        place_registration_required: boolean | null;
      }>(
        `SELECT ids.id::text                         AS id,
                (r.id IS NOT NULL)                   AS is_route,
                r.difficulty                         AS route_difficulty,
                r.mchs_registration_required,
                r.registration_required              AS route_registration_required,
                (lsp.id IS NOT NULL)                 AS has_profile,
                lsp.sat_communicator_required,
                lsp.registration_required            AS place_registration_required
           FROM unnest($1::uuid[]) AS ids(id)
           LEFT JOIN kamchatka_routes r
             ON COALESCE(r.ark_id, r.id) = ids.id AND r.merged_into_id IS NULL
           LEFT JOIN location_safety_profile lsp
             ON lsp.agent_route_id = ids.id`,
        [ids],
      );
      const out = new Map<string, SelfSafetyRow>();
      for (const r of rows) {
        const prev = out.get(r.id);
        // Две строки маршрута на один id (дубль ark_id) сводятся строже:
        // запрет любой из них — запрет.
        out.set(r.id, {
          isRoute: (prev?.isRoute ?? false) || r.is_route,
          routeDifficulty: r.route_difficulty ?? prev?.routeDifficulty ?? null,
          mchsRegistrationRequired: prev?.mchsRegistrationRequired === true ? true : r.mchs_registration_required,
          routeRegistrationRequired: prev?.routeRegistrationRequired === true ? true : r.route_registration_required,
          hasProfile: (prev?.hasProfile ?? false) || r.has_profile,
          satCommunicatorRequired: prev?.satCommunicatorRequired === true ? true : r.sat_communicator_required,
          placeRegistrationRequired: prev?.placeRegistrationRequired === true ? true : r.place_registration_required,
        });
      }
      return out;
    } catch (err) {
      const code = (err as { code?: string } | null)?.code ?? 'unknown';
      console.error(`[planner] данные безопасности мест не прочитаны, SQLSTATE ${code} — самостоятельные дни не ставим`);
      return null;
    }
  });
}
