/**
 * Карточка маршрута целиком — одна сборка на два потребителя (SEO, 10.10):
 *   - GET /api/routes/[id] (клиент, офлайн-кэш, «что это значит»);
 *   - серверный рендер /routes/[id]: поисковик получает всю карточку в
 *     первом HTML — статы, опасности, подготовку, точки, туры, — а не только
 *     заголовок со сводкой (аудит 29.09, Н1: остальное собиралось в браузере).
 *
 * Перенесено из app/api/routes/[id]/route.ts без изменения смысла: файл роута
 * не может экспортировать ничего, кроме обработчиков. Два отличия — флаги:
 * `explain` (объяснение вердикта моделью, только по просьбе человека) и
 * `countView` (счётчик просмотров — только запрос из браузера, не рендер для
 * поисковика). Отказ базы бросается: «не смог» решает вызывающий (§4.0).
 *
 * Предложения со свободными датами, оперативные ограничения точек и статус
 * утверждённого маршрута парка (открыт/закрыт) читаются на каждый запрос.
 * Точки пути, отзывы, условия пропуска (permit) и запасные снимки —
 * статичные дополнения, кэш 10 минут (см. loadRouteStaticExtras).
 */
import { cacheDateText, cacheStaticExtras } from '@/lib/cache/static-extras';
import { query } from '@/lib/database';
import { pool } from '@/lib/db-pool';
import { routeDurationDays } from '@/lib/routes/route-days';
import { extractTrackpoints, decimateTrackWithScale } from '@/lib/routes/track';
import { accumulateRelief } from '@/lib/routes/relief';
import { BORROWED_LINE_JOIN_SQL, OWN_ROUTE_JOIN_SQL } from '@/lib/routes/borrowed-line';
import { collapseOperationalAlerts } from '@/lib/routes/operational-alerts';
import { buildRoutePassport } from '@/lib/routes/passport';
import { MIN_ROUTE_WAYPOINTS } from '@/lib/routes/navigability';
import { routeInParkSql } from '@/lib/parks/route-in-park';
import { routePermitCaseFor } from '@/lib/parks/route-permit';
import { permitCardCase } from '@/lib/parks/route-permit-card';
import { approvedRouteCaseFor } from '@/lib/parks/approved-routes';
import { routeCardNavigability, hasCoords, type WaypointRow } from '@/lib/routes/card-navigability';
import { explainNavigability, type ExplainedDecision } from '@/lib/explain/navigability-explainer';
import { deriveStages, NEAR_LINE_KM, type DerivedStagesResult } from '@/lib/routes/derived-stages';
import { lineOwnership, APPROACH_TAIL_KM } from '@/lib/routes/line-ownership';
import { trailFacilitiesFor } from '@/lib/routes/trail-facilities';
import { trackEvidence } from '@/lib/routes/track-evidence';
import { asLinkKind, isPathPoint } from '@/lib/routes/link-kind';
import { goalPlaceText } from '@/lib/routes/goal-place';
import type { CoordSource } from '@/lib/places/coord-source';
import { detectTravelMode } from '@/lib/routes/travel-mode';
import { shownPhotoSql } from '@/lib/images/origin';
import { asProfileSource, honestSafetyFields } from '@/lib/safety/profile-source';
import { publicReviewerName } from '@/lib/reviews/public-name';
import { stripFillerLead } from '@/lib/text/filler-lead';
import { WAYPOINT_PHOTOS_SQL, toWaypointPhotos, type WaypointPhotos } from '@/lib/routes/waypoint-photos';
import { ROUTE_TOUR_PHOTOS_SQL, toRouteTourPhotos, type RouteTourPhoto, type TourPhotoRow } from '@/lib/routes/tour-photos';
import { loadFeedAuthorSlugs } from '@/lib/media/author-feed';
import { payloadText, payloadStrings } from '@/lib/routes/payload-text';
import { registryPassportPdf } from '@/lib/routes/distance-words';
import { parseRegistryPassports } from '@/lib/routes/registry-passport';
import { UTC_WALL_NOW_SQL } from '@/lib/db/timestamp-iso';
import { loadNearestFreeDates } from '@/lib/tours/nearest-free-date';
import { vedarFormSeats, vedarSeatsWords } from '@/lib/tours/seats-origin';
import { loadVedarOpenDates } from '@/lib/tours/tour-slots';
import { anyDayOpenSql } from '@/lib/tours/schedule-kind';
import { orderOffersBy, offerOrderDay } from '@/lib/tours/offer-order';
import { routeCardToursSql } from '@/lib/routes/route-tour-price-sql';
import { publicSourceUrl } from '@/lib/text/source-attribution';

/**
 * Сбой запроса — в лог, с тем, чем его чинят.
 *
 * До 16.08 три запроса карточки маршрута заканчивались
 * `.catch(() => ({ rows: [] }))`. Это превращало ЛЮБУЮ ошибку — упавший
 * JOIN, разъехавшуюся колонку, недоступную таблицу — в правдоподобную
 * пустоту: снаружи «у маршрута нет точек» и «запрос к точкам упал»
 * выглядели одинаково. Смоук 16.08 увидел «0 точек с координатами» у
 * настоящего маршрута и не мог сказать, дефект это данных или поломка.
 *
 * SQLSTATE называет род поломки однозначно (текст — нет), форма запроса
 * говорит, какая ветка сломалась, релиз привязывает к версии.
 */
export function logQueryFailure(part: string, err: unknown, routeId: string): void {
  const e = err as Error & { code?: string; detail?: string; hint?: string; position?: string };
  console.error('[/api/routes/[id]] запрос упал', {
    part,
    routeId,
    sqlstate: e?.code,
    message: e?.message,
    detail: e?.detail,
    hint: e?.hint,
    position: e?.position,
    release: process.env.RELEASE_SHA ?? null,
  });
}

export interface RouteDetailOptions {
  /** Объяснение вердикта моделью — стоит денег, только по явной просьбе. */
  explain: boolean;
  /** Засчитать просмотр. Серверный рендер его не засчитывает: туда ходят и поисковики. */
  countView: boolean;
}


/** Срок кэша статичных дополнений карточки маршрута, секунды. */
export const ROUTE_STATIC_EXTRAS_REVALIDATE_SECONDS = 600;

const ROUTE_WAYPOINTS_SQL = `
    SELECT rw.position, rw.is_start, rw.is_end, rw.notes,
            to_jsonb(rw)->>'link_kind' AS link_kind,
       p.ark_id AS place_id, p.slug AS place_slug, p.name AS place_name, p.location_type,
       p.lat AS place_lat, p.lng AS place_lng, p.coord_source,
       -- Перевод ГВП живёт только с подписью источника, она — на карточке места.
       CASE WHEN NOT EXISTS (SELECT 1 FROM place_description_drafts gvp
                              WHERE gvp.place_id = p.id AND gvp.source = 'gvp' AND gvp.status = 'approved'
                                AND gvp.translated_text = p.description)
            THEN p.description END AS place_description,
       sp.altitude_m, sp.hazard_types, sp.profile_source
     FROM route_waypoints rw
     JOIN places p ON p.id = rw.place_id
     LEFT JOIN location_safety_profile sp ON sp.agent_route_id = p.ark_id
     WHERE rw.route_id = $1
       AND p.is_visible = TRUE
       AND p.merged_into_id IS NULL
     ORDER BY rw.position`;

const ROUTE_REVIEWS_SQL = `
    SELECT rv.id, rv.rating, rv.comment, rv.created_at,
       u.name AS author_full_name, rv.author_name AS author_own_name
     FROM reviews rv
     LEFT JOIN users u ON u.id = rv.user_id
     WHERE rv.tour_id::text = $1
     ORDER BY rv.created_at DESC
     LIMIT 5`;

/** Туры маршрута и ближайшие свободные даты — без кэша. */
async function loadRouteOffers(id: string): Promise<unknown[]> {
    const offersResult = await query(
      `SELECT
         ot.id AS tour_id,
         ot.title AS tour_name,
         COALESCE(ot.short_description, ot.description) AS tour_short_desc,
         ot.base_price AS tour_price_base,
         ot.price_old,
         COALESCE(ot.price_unit, 'per_person') AS price_unit,
         ot.duration_hours AS tour_duration_hours,
         ot.duration_type,
         ot.multi_day_count,
         ot.difficulty AS tour_difficulty,
         ot.max_participants AS max_group_size,
         ot.min_participants AS min_group_size,
         ot.group_size_unlimited,
         ot.rating AS tour_rating,
         ot.review_count AS tour_review_count,
         ot.included,
         ot.season_start,
         ot.season_end,
         ot.tour_image,
         -- Адрес тура в разметке цены маршрута (lib/seo/route-offers):
         -- по номеру карточка тура переадресует на slug.
         ot.slug AS tour_slug,
         p.id AS operator_id,
         COALESCE(p.company_name, p.name) AS operator_name,
         p.slug AS operator_slug,
         p.rating AS operator_rating,
         p.review_count AS operator_review_count,
         p.is_verified AS operator_verified,
         p.hero_image AS operator_hero_image,
         p.is_public AS operator_public,
         rt.via_place,
         -- «В любой день сезона» — вторая ступень правила 1в.
         ${anyDayOpenSql('ot')} AS any_day_open
       -- Набор туров — тот же, что считает список маршрутов («от N ₽»):
       -- витрина, пауза и тестовый профиль отсечены там.
       FROM ${routeCardToursSql('$1')} rt
       JOIN operator_tours ot ON ot.id::text = rt.tour_id
       JOIN partners p ON p.id = ot.operator_id`,
      [id]
    );

    const tourIds = offersResult.rows.map(o => String(o.tour_id));
    const [nearest, vedarDates] = await Promise.all([loadNearestFreeDates(tourIds), loadVedarOpenDates(tourIds)]);
    const nearestOf = (offerId: unknown): string | null =>
      nearest.state === 'ok' ? nearest.byId.get(String(offerId)) ?? null : null;
    // Число мест на дате, которую открыл Ведар (метка 1543), в браузер не
    // уходит — ни в RSC страницы, ни в JSON /api/routes/[id]: вместо него
    // слова (lib/tours/seats-origin). Порядок карточек от этого не меняется.
    const vedarOf = (offerId: unknown): boolean =>
      nearest.state === 'ok' && nearest.vedarById.get(String(offerId)) === true;
    const seatsOf = (offerId: unknown): number | null =>
      nearest.state === 'ok' && !vedarOf(offerId) ? nearest.seatsById.get(String(offerId)) ?? null : null;
    // Форма заявки: все даты Ведара, которые можно выбрать в календаре тура,
    // и ближайшая, если она с меткой. Даты Ведара не прочитались — хотя бы
    // ближайшая: слова у неё есть из того же чтения, что дата карточки.
    const formSeatsOf = (offerId: unknown) => {
      const nearestMarked = vedarOf(offerId) ? [nearestOf(offerId)].filter((d): d is string => d != null) : [];
      const all = vedarDates.state === 'ok' ? vedarDates.byId.get(String(offerId)) ?? [] : [];
      return vedarFormSeats([...all, ...nearestMarked.map((d) => d.slice(0, 10))]);
    };
    const ordered = orderOffersBy(
      offersResult.rows,
      o => ({
        id: String(o.tour_id),
        nearestFreeDate: nearestOf(o.tour_id),
        anyDayOpen: typeof o.any_day_open === 'boolean' ? o.any_day_open : null,
      }),
      { day: offerOrderDay() },
    );

    return ordered.map(o => ({
      tourId:           Number(o.tour_id),
      tourSlug:         (o.tour_slug as string | null) ?? null,
      tourName:         o.tour_name as string,
      /** Место на пути маршрута, к которому идёт тур; null — тур записан на сам маршрут. */
      viaPlace:         (o.via_place as string | null) ?? null,
      shortDesc:        (o.tour_short_desc as string | null) ?? null,
      priceBase:        o.tour_price_base != null ? Number(o.tour_price_base) : null,
      priceOld:         o.price_old != null ? Number(o.price_old) : null,
      priceUnit:        (o.price_unit as string | null) ?? null,
      // Цена тура — base_price, как на его карточке (§11). effective_price
      // вьюхи — COALESCE(price_old, base_price), а price_old — зачёркнутая
      // старая цена: показывать её действующей нельзя (18.11).
      durationHours:    o.tour_duration_hours != null ? Number(o.tour_duration_hours) : null,
      durationType:     (o.duration_type as string | null) ?? null,
      multiDayCount:    o.multi_day_count != null ? Number(o.multi_day_count) : null,
      difficulty:       (o.tour_difficulty as string | null) ?? null,
      maxGroupSize:     o.max_group_size != null ? Number(o.max_group_size) : null,
      minGroupSize:     o.min_group_size != null ? Number(o.min_group_size) : null,
      groupSizeUnlimited: o.group_size_unlimited === true,
      rating:           o.tour_rating != null ? Number(o.tour_rating) : null,
      reviewCount:      o.tour_review_count != null ? Number(o.tour_review_count) : null,
      included:         (o.included as unknown[]) ?? [],
      seasonStart:      (o.season_start as string | null) ?? null,
      seasonEnd:        (o.season_end as string | null) ?? null,
      operator: {
        id:           o.operator_id as string,
        name:         o.operator_name as string,
        slug:         (o.operator_slug as string | null) ?? null,
        isPublic:     (o.operator_public as boolean | null) ?? null,
        rating:       o.operator_rating != null ? Number(o.operator_rating) : null,
        reviewCount:  o.operator_review_count != null ? Number(o.operator_review_count) : null,
        verified:     o.operator_verified as boolean,
      },
      tourImage:        (o.tour_image as string | null) ?? null,
      operatorHeroImage: (o.operator_hero_image as string | null) ?? null,
      nextDeparture:    nearestOf(o.tour_id),
      nextSlots:        seatsOf(o.tour_id),
      nextVedarSeats:   vedarSeatsWords(vedarOf(o.tour_id)),
      bookingVedarSeats: formSeatsOf(o.tour_id),
      datesState:       nearest.state,
    }));
}

type RouteOperationalRow = {
  place_id: unknown;
  place_name: unknown;
  is_open: unknown;
  alert_message: unknown;
  active_alerts: unknown;
  alert_severity: unknown;
};

/** Живой статус точек — без кэша: устаревшая тревога хуже лишнего запроса. */
async function loadRouteOperational(routeDbId: string, id: string): Promise<{
  operationalResult: { rows: RouteOperationalRow[] };
  operationalUnavailable: boolean;
}> {
  let operationalUnavailable = false;
  const operationalResult = await query<RouteOperationalRow>(
    `SELECT p.name AS place_name, p.ark_id AS place_id,
            rs.is_open, rs.alert_message, rs.active_alerts, rs.alert_severity
     FROM route_waypoints rw
     JOIN places p ON p.id = rw.place_id
     JOIN location_real_time_status rs ON rs.agent_route_id = p.ark_id
     WHERE rw.route_id = $1
       AND p.is_visible = TRUE
       AND p.merged_into_id IS NULL
       AND (
         (rs.alert_message IS NOT NULL AND (rs.alert_expires_at IS NULL OR rs.alert_expires_at > ${UTC_WALL_NOW_SQL}))
         OR rs.is_open = FALSE
         OR COALESCE(array_length(rs.active_alerts, 1), 0) > 0
       )
     ORDER BY rw.position`,
    [routeDbId]
  ).catch((err: unknown) => {
    logQueryFailure('operational_alerts', err, id);
    operationalUnavailable = true;
    return { rows: [] as RouteOperationalRow[] };
  });
  return { operationalResult, operationalUnavailable };
}

export async function loadRouteStaticExtrasUncached(
  routeDbId: string,
  id: string,
  ownPhotos: boolean,
  title: string | null,
  parkName: string | null,
  reviewKey: string,
) {
  const [permitRaw, waypointsResult, reviewsResult] = await Promise.all([
    routePermitCaseFor({ title, park_name: parkName }),
    query(ROUTE_WAYPOINTS_SQL, [routeDbId]).catch((err: unknown) => {
      logQueryFailure('waypoints_failure', err, id);
      throw err;
    }),
    query(ROUTE_REVIEWS_SQL, [reviewKey]).catch((err: unknown) => {
      logQueryFailure('reviews', err, id);
      return { rows: [] };
    }),
  ]);
  const permitCase = permitCardCase(permitRaw);
  const feedSlugList = ownPhotos ? [] : [...await loadFeedAuthorSlugs()];
  const waypointPhotos: WaypointPhotos | null = ownPhotos ? null : await query(WAYPOINT_PHOTOS_SQL, [routeDbId])
    .then(res => toWaypointPhotos(res.rows as Array<{ url: unknown; author: unknown; place_name: unknown }>, { feedSlugs: feedSlugList }))
    .catch((err: unknown) => { logQueryFailure('waypoint_photos', err, id); return null; });
  const tourPhotos: RouteTourPhoto[] = ownPhotos || (waypointPhotos?.urls.length ?? 0) > 0 ? [] : await query(ROUTE_TOUR_PHOTOS_SQL, [routeDbId])
    .then(res => toRouteTourPhotos(res.rows as unknown as TourPhotoRow[], { feedSlugs: feedSlugList }))
    .catch((err: unknown) => { logQueryFailure('route_tour_photos', err, id); return []; });
  // В кэш — только rows и уже сокращённое публичное имя автора. Полное
  // users.name и Set слагов ленты сюда не попадают.
  return {
    permitCase,
    waypoints: waypointsResult.rows,
    waypointPhotos,
    tourPhotos,
    reviews: reviewsResult.rows.map((rv) => ({
      id: String(rv.id),
      rating: rv.rating != null ? Number(rv.rating) : null,
      comment: (rv.comment as string | null) ?? null,
      authorName: publicReviewerName(
        (rv.author_own_name as string | null) ?? (rv.author_full_name as string | null),
      ),
      createdAt: cacheDateText(rv.created_at),
    })),
  };
}

export function loadRouteStaticExtras(
  routeDbId: string,
  id: string,
  ownPhotos: boolean,
  title: string | null,
  parkName: string | null,
  reviewKey: string,
) {
  return cacheStaticExtras(
    loadRouteStaticExtrasUncached,
    ['route-static-extras-v3'],
    ROUTE_STATIC_EXTRAS_REVALIDATE_SECONDS,
  )(routeDbId, id, ownPhotos, title, parkName, reviewKey);
}

export async function loadRouteDetail(id: string, opts: RouteDetailOptions) {
  const result = await query(
    `SELECT
       ark.id, ark.route_dedupe_key, ark.route_id, ark.category, ark.location_type, ark.activity_type,
       -- ЧПУ маршрута: во VIEW его нет, читается из kamchatka_routes (для обустройства тропы).
       kr.slug AS route_slug,
       ark.title, ark.description, ark.lat, ark.lng, ark.source_url, ark.source_name, ark.payload, ark.created_at,
       COALESCE(kr.kuzmich_review, ark.kuzmich_review) AS kuzmich_review,
       -- Только реальные фото (wikimedia / ручная загрузка): AI-генерации не
       -- показываются, вместо них честный градиент (решение владельца 2026-07-17)
       (ari.route_id IS NOT NULL AND ${shownPhotoSql('ari.model')}) AS has_real_image,
       kr.mchs_registration_required,
       kr.mchs_phone,
       kr.park_name,
       kr.park_approval_url,
       kr.hazards,
       kr.equipment     AS kr_equipment,
       kr.distance_km,
       kr.distance_note,
       kr.registry_passports,
       kr.season AS kr_season,
       kr.elevation_gain_m,
       kr.elevation_loss_m,
       kr.elevation_min_m,
       kr.elevation_max_m,
       kr.surface_types,
       kr.duration_hours AS kr_duration_hours,
       kr.duration_days AS kr_duration_days,
       kr.pdf_url,
       kr.official_passport_url,
       kr.passport_agency,
       kr.ark_id AS kr_ark_id,
       kr.id AS kr_id,
       kr.route_version,
       kr.passport_verified_at,
       kr.updated_at AS kr_updated_at,
       -- Описание снято до переписи по источникам (1261): карточка говорит
       -- это словами, а не молчит пустым местом.
       (kr.description_withdrawn IS NOT NULL) AS description_withdrawn,
       pk.slug AS park_slug,
       pk.display_name AS park_display_name,
       COALESCE(kr.geometry, krs.geometry) AS geometry
     FROM agent_route_knowledge ark
     LEFT JOIN ai_route_images ari ON ari.route_id = ark.id
     -- id VIEW для маршрутов — COALESCE(ark_id, id): строка kamchatka_routes
     -- ищется по обоим, иначе маршрут с заполненным ark_id терял трек,
     -- МЧС-поля и waypoints (id-пространства расходились молча).
     ${OWN_ROUTE_JOIN_SQL}
     ${BORROWED_LINE_JOIN_SQL}
     LEFT JOIN LATERAL (
       SELECT slug, display_name FROM parks
       WHERE kr.park_name IS NOT NULL
         AND ${routeInParkSql('kr.park_name', 'search_term', 'display_name')}
         AND is_active
       LIMIT 1
     ) pk ON TRUE
     WHERE ark.id = $1 AND ark.is_visible = TRUE`,
    [id]
  );

  if (!result.rows[0]) {
    return { kind: 'not_found' as const };
  }

  const r = result.rows[0];
  const payload = (r.payload as Record<string, unknown>) ?? {};

  // Канонический id строки kamchatka_routes: id VIEW может быть ark_id,
  // а route_waypoints / operator_tours / view_count живут на kr.id.
  const routeDbId = (r.kr_id as string | null) ?? id;

  // Счётчик — не в кэше. Дальше живые ветки параллельно со статикой:
  // туры со свободными датами, живой статус точек, статус утверждённого
  // маршрута парка (открыт/закрыт) — каждый запрос; точки пути, отзывы,
  // условия пропуска и снимки — кэш 10 минут.
  if (opts.countView) {
    pool.query('UPDATE kamchatka_routes SET view_count = view_count + 1 WHERE id = $1', [routeDbId]).catch(() => {});
  }

  const ownPhotos = (Array.isArray(payload.photos) && payload.photos.length > 0) || Boolean(r.has_real_image);
  const [offers, operational, extras, approvedRoute] = await Promise.all([
    loadRouteOffers(id),
    loadRouteOperational(routeDbId, id),
    loadRouteStaticExtras(
      routeDbId,
      id,
      ownPhotos,
      (r.title as string | null) ?? null,
      (r.park_name as string | null) ?? null,
      (r.kr_ark_id as string | null) ?? id,
    ),
    approvedRouteCaseFor(
      routeDbId,
      (r.park_slug as string | null) ?? null,
      (r.park_display_name as string | null) ?? null,
    ),
  ]);
  const { operationalResult, operationalUnavailable } = operational;
  const { permitCase, waypoints: waypointRows, waypointPhotos, tourPhotos, reviews } = extras;

  /**
   * Линия маршрута — считается ОДИН раз: её просят и черта, и вычисленные
   * этапы. Два разбора одной геометрии рядом — это две линии, которые рано
   * или поздно разойдутся.
   */
  /**
   * Строки путевых точек с координатами — их просят и черта, и этапы.
   *
   * Фильтр спрашивал `w.lat`/`w.lng`, а запрос отдаёт `place_lat`/
   * `place_lng`: `undefined != null` — ложь, и с 01.09 до черты не доходило
   * НИ ОДНОЙ точки. Каждый маршрут, сколько бы точек ему ни разметили,
   * получал «линию не с чем сверить», а вычисленные этапы строились всегда,
   * подменяя собой настоящую разметку.
   *
   * Тип на строке стоит затем, чтобы третьего раза не было: теперь чужое
   * имя колонки не компилируется.
   */
  const wpRowsWithCoords = (waypointRows as unknown as WaypointRow[]).filter(hasCoords);
  const wpLinkKinds = wpRowsWithCoords.map(w => asLinkKind(w.link_kind ?? null));

  /**
   * Линия и черта — одним вызовом, потому что читателей у вердикта стало
   * двое: этот ответ и объяснение решения (`/explain`). Считай второй свой
   * вердикт — разошлись бы молча (§12, lib/routes/card-navigability).
   */
  const { navigability: cardNavigability, track: routeTrack } = routeCardNavigability({
    geometry: r.geometry,
    payload,
    waypointRows: wpRowsWithCoords,
    title: (r.title as string | null) ?? null,
    activityType: (r.activity_type as string | null) ?? null,
  });

  /**
   * Пересказ вердикта человеческим языком — по запросу и поверх решения.
   *
   * Решает код, пересказывает модель, проверяет снова код
   * (`lib/explain/no-invention`). Вердикт от этого не меняется: объяснение
   * едет ОТДЕЛЬНЫМ полем, а `navigability` остаётся ровно тем, что вынесла
   * черта. Модель молчит или противоречит фактам — поля просто нет, и
   * человек видит сухие причины, как раньше.
   */
  let explanation: ExplainedDecision | null = null;
  if (opts.explain) {
    explanation = await explainNavigability(
      cardNavigability,
      wpRowsWithCoords.map(w => w.place_name ?? null),
    );
  }

  /**
   * Вычисленные этапы (Ф3 плана).
   *
   * Считаются ТОЛЬКО когда путь не описан: у маршрута есть линия и меньше
   * двух установленных путевых точек. Там, где связи есть, вычислять нечего —
   * платформа уже знает путь, и находка добавила бы к знанию догадку.
   *
   * Результат уходит СВОИМ полем и не смешивается с `waypoints`. Он не
   * участвует в суждении черты и не пишется в базу: точки, полученные из
   * линии, не могут поверять эту же линию — поверка доказала бы сама себя
   * (см. lib/routes/derived-stages).
   */
  let derivedStages: DerivedStagesResult | null = null;
  if (routeTrack && wpLinkKinds.filter(isPathPoint).length < MIN_ROUTE_WAYPOINTS) {
    const track = routeTrack.map(([lat, lng]) => ({ lat, lng }));
    let latMin = Infinity, latMax = -Infinity, lngMin = Infinity, lngMax = -Infinity;
    for (const t of track) {
      if (t.lat < latMin) latMin = t.lat;
      if (t.lat > latMax) latMax = t.lat;
      if (t.lng < lngMin) lngMin = t.lng;
      if (t.lng > lngMax) lngMax = t.lng;
    }
    // Рамка с запасом на порог: сузить её значит потерять кандидата,
    // расширить — только посчитать лишнее.
    const padLat = (NEAR_LINE_KM + 0.5) / 111.32;
    const padLng = padLat / Math.max(0.2, Math.cos((Math.max(Math.abs(latMin), Math.abs(latMax)) * Math.PI) / 180));
    const nearby = await query(
      `SELECT p.id, p.slug, p.name, p.lat::float8 AS lat, p.lng::float8 AS lng,
              p.location_type AS "locationType"
         FROM places p
        WHERE p.lat BETWEEN $1 AND $2
          AND p.lng BETWEEN $3 AND $4
          AND p.is_visible = TRUE
          AND p.merged_into_id IS NULL`,
      [latMin - padLat, latMax + padLat, lngMin - padLng, lngMax + padLng],
    ).catch((err: unknown) => {
      // Ориентиры — украшение поверх честного «путь не описан». Их отказ не
      // повод не открыть карточку: без них она такая же, какой была вчера.
      logQueryFailure('derived_stages', err, id);
      return { rows: [] };
    });
    // Подъезд, влитый в линию: места у дороги — не этапы тропы (13.12,
    // «Голубые озёра»: первым «ориентиром» стоял музей в Елизове). Тот же
    // судья, что подписывает подъезд под картой (lib/routes/line-ownership).
    const routeLat = r.lat != null ? Number(r.lat) : NaN;
    const routeLng = r.lng != null ? Number(r.lng) : NaN;
    const ownership = Number.isFinite(routeLat) && Number.isFinite(routeLng)
      ? lineOwnership({ routePoint: { lat: routeLat, lng: routeLng }, coords: track.map(t => [t.lng, t.lat]) })
      : null;
    derivedStages = deriveStages({
      track,
      places: (nearby.rows as Array<{ id: string; slug: string | null; name: string; lat: number; lng: number; locationType: string | null }>),
      establishedPlaceIds: waypointRows.map(w => String(w.place_id)),
      approachFrom: ownership?.verdict === 'own_with_approach'
        ? { lat: routeLat, lng: routeLng, beyondKm: APPROACH_TAIL_KM }
        : null,
    });
  }

  return {
    kind: 'found' as const,
    data: {
      id:           r.id as string,
      slug:         r.route_dedupe_key as string,
      routeId:      (r.route_id as string | null) ?? null,
      category:     r.category as string,
      locationType: (r.location_type as string | null) ?? null,
      activityType: (r.activity_type as string | null) ?? null,
      title:        r.title as string,
      // Заглушка в начале скачанного описания не показывается (lib/text/filler-lead).
      description: stripFillerLead(r.description as string | null),
      // Снято (1261) и не переписано: переписанное ложится в description, и
      // тогда объяснять нечего.
      descriptionWithdrawn: r.description_withdrawn === true && !stripFillerLead(r.description as string | null).trim(),
      /** Описания маршрута нет — текст о месте из его имени (lib/routes/goal-place). */
      goalPlace: stripFillerLead(r.description as string | null).trim() ? null : goalPlaceText(
        r.title as string,
        waypointRows.map((w) => ({
          name: w.place_name as string,
          slug: (w.place_slug as string | null) ?? null,
          linkKind: asLinkKind(w.link_kind as string | null),
          locationType: (w.location_type as string | null) ?? null,
          description: w.place_description as string | null | undefined,
        })),
      ),
      lat:         r.lat != null ? parseFloat(r.lat as string) : null,
      lng:         r.lng != null ? parseFloat(r.lng as string) : null,
      sourceUrl:   publicSourceUrl(r.source_url as string | null, r.source_name as string | null),
      sourceName:  (r.source_name as string | null) ?? null,
      // payload — JSONB: season бывает массивом (перепись 13.10) — тип проверяется.
      season:      payloadText(payload.season) ?? payloadText(r.kr_season),
      difficulty:  payloadText(payload.difficulty),
      durationDays: routeDurationDays(payload.duration_days, r.kr_duration_days, r.kr_duration_hours),
      bestMonths:  payloadStrings(payload.best_months),
      altitude:    payload.altitude != null ? Number(payload.altitude) : null,
      groupSizeMax: payload.group_size_max != null ? Number(payload.group_size_max) : null,
      dangerLevel: (payload.danger_level as string | null) ?? null,
      equipment:   (r.kr_equipment as string[] | null) ?? (payload.required_equipment as string[] | null) ?? null,
      photos:      payloadStrings(payload.photos),
      kuzmichReview: (r.kuzmich_review as string | null) ?? null,
      hasRealImage: Boolean(r.has_real_image),
      waypointPhotos: waypointPhotos && waypointPhotos.urls.length > 0 ? waypointPhotos : null,
      tourPhotos:  tourPhotos.length > 0 ? tourPhotos : null,
      mchsRequired:    (r.mchs_registration_required as boolean | null) ?? false,
      mchsPhone:       (r.mchs_phone as string | null) ?? null,
      parkName:        (r.park_name as string | null) ?? null,
      parkApprovalUrl: (r.park_approval_url as string | null) ?? null,
      parkSlug:        (r.park_slug as string | null) ?? null,
      /**
       * Условия посещения территории — то же правило, что в ответе Кузьмича и
       * MCP (lib/parks/route-permit). Карточка по нему решает, утверждать ли
       * «нужно разрешение парка» или сказать, что территория не записана.
       */
      permit: permitCase,
      /** Утверждённый маршрут парка; null — вне трёх парков или не прочиталось. */
      approvedRoute,
      hazards:         (r.hazards as string[] | null) ?? null,
      distanceKm:      r.distance_km != null ? Number(r.distance_km) : null,
      distanceNote:    (r.distance_note as string | null) ?? null,
      /** Паспорт реестра, к карточке не привязанный (1478, #3568): «может отличаться». */
      registryPassports: parseRegistryPassports(r.registry_passports),
      elevationGainM:  r.elevation_gain_m != null ? Number(r.elevation_gain_m) : null,
      elevationLossM:  r.elevation_loss_m != null ? Number(r.elevation_loss_m) : null,
      elevationMinM:   r.elevation_min_m != null ? Number(r.elevation_min_m) : null,
      elevationMaxM:   r.elevation_max_m != null ? Number(r.elevation_max_m) : null,
      surfaceTypes:    (r.surface_types as string[] | null) ?? null,
      durationHours:   r.kr_duration_hours != null ? Number(r.kr_duration_hours) : null,
      // Нет ссылки на паспорт, а источником маршрута записан PDF реестра —
      // это и есть паспорт (импорт клал его только в source_url, #3568).
      pdfUrl:          (r.pdf_url as string | null) ?? registryPassportPdf(r.source_url as string | null),
      officialPassportUrl: (r.official_passport_url as string | null) ?? null,
      passportAgency:      (r.passport_agency as string | null) ?? null,
      /**
       * Полевой паспорт — граница доверия к данным маршрута, собранная
       * одним правилом (lib/routes/passport): род линии, версия редакции,
       * число точек, требования доступа. Показывается ДО фиксации маршрута:
       * различение трека и наброска — главная защита, и она не должна
       * открываться человеку только в поле.
       */
      passport: (() => {
        const { points } = decimateTrackWithScale(extractTrackpoints(
          r.geometry as { type?: string; coordinates?: number[][] } | null,
          payload,
        ));
        return buildRoutePassport({
          track: points.length >= 2 ? points.map(p => [p.lat, p.lng] as [number, number]) : null,
          geometrySource: ((r.geometry as { source?: string } | null)?.source ?? null),
          // Точки ПУТИ, а не все связи: паспорт говорит о линии и о том,
          // чем её поверяют, а «рядом» её не поверяет ничем (миграция 874).
          waypointsCount: waypointRows.filter(
            w => isPathPoint(asLinkKind(w.link_kind as string | null)),
          ).length,
          routeVersion: r.route_version != null ? Number(r.route_version) : null,
          verifiedAt: (r.passport_verified_at as string | null) ?? null,
          updatedAt: (r.kr_updated_at as string | null) ?? null,
          mchsRequired: (r.mchs_registration_required as boolean | null) ?? false,
          mchsPhone: (r.mchs_phone as string | null) ?? null,
          parkName: (r.park_name as string | null) ?? null,
          parkApprovalUrl: (r.park_approval_url as string | null) ?? null,
          officialPassportUrl: (r.official_passport_url as string | null) ?? null,
        });
      })(),
      /**
       * Черта: можно ли обещать ведение по этой записи.
       *
       * Считается ЗДЕСЬ, а не на экране, потому что здесь есть и линия, и
       * точки. Экран выбора линию не грузит — он видел бы только род данных
       * и не заметил бы расхождения точек с линией; ровно такой маршрут
       * («Вулкан Козельский», точка в 14 км от трека) и выглядел пригодным
       * до самого поля.
       *
       * Правило одно на всю платформу — lib/routes/navigability.
       */
      navigability: cardNavigability,
      /** Пересказ вердикта. `null` — не просили либо объяснения нет. */
      navigabilityExplanation: explanation,
      /**
       * Происхождение линии — как ЗАПИСАНО в геометрии, без догадок.
       *
       * Перепись 11.08 (проба 55): источник записан у 295 линий из 301
       * (idilesom 257, waypoints_synthetic 19, osm 13, visitkamchatka 6),
       * а вид линии на экранах выбирала эвристика плотности точек — и на
       * «Вулкане Жупановском» выдала синтетику за снятый трек. Сплошная
       * зелёная означает «здесь идут»; по ней идут.
       *
       * null — источника в данных нет (шесть записей). Это ЧЕСТНЫЙ null:
       * экран говорит про него словами, а не рисует одно из известных
       * состояний. Не путать с отсутствием поля — отсутствие значило бы,
       * что API не спрашивали.
       */
      geometrySource: ((r.geometry as { source?: string } | null)?.source ?? null),
      // GPS-трек для карты: [lat, lng][], прорежен до ~600 точек.
      // null = трека нет нигде (geometry, payload.geometry, payload.track)
      track: (() => {
        const { points } = decimateTrackWithScale(extractTrackpoints(
          r.geometry as { type?: string; coordinates?: number[][] } | null,
          payload,
        ));
        return points.length >= 2 ? points.map(p => [p.lat, p.lng] as [number, number]) : null;
      })(),
      /**
       * Шкала трека: сколько метров ПОЛНОГО трека приходится на каждую
       * оставленную после прореживания точку.
       *
       * Прореживание берёт каждую N-ю точку, поэтому ломаная короче
       * исходной — тем сильнее, чем извилистее путь. Профиль высот при этом
       * считается по полному треку. Без этой шкалы клиент мерил положение
       * одной меркой, а резал профиль другой, и срез уезжал к началу на
       * сотни метров. Две мерки для одного расстояния — тот же дефект, что
       * мы чиним на этом экране, только в контракте API.
       */
      track_dm: (() => {
        const { points, dm } = decimateTrackWithScale(extractTrackpoints(
          r.geometry as { type?: string; coordinates?: number[][] } | null,
          payload,
        ));
        return points.length >= 2 ? dm : null;
      })(),
      /**
       * Профиль высот считается на сервере по ПОЛНОМУ треку (прореживание
       * для карты сюда не годится: оно выбрасывает как раз перегибы) и
       * приходит готовым — клиент только режет его от текущей позиции.
       * `reliable: false` означает «высот в данных нет»; экран обязан
       * сказать это словами, а не рисовать линию из ничего.
       */
      relief: (() => {
        const pts = extractTrackpoints(
          r.geometry as { type?: string; coordinates?: number[][] } | null,
          payload,
        );
        if (pts.length < 2) return null;
        const relief = accumulateRelief(pts);
        // Откуда взялись высоты. Трек с высотами из GPS и трек, которому
        // высоты дозаполнены моделью рельефа, — разные по достоверности
        // данные, и экран обязан их различать: у модели нет ям, троп и
        // свежих осыпей, она знает только форму земли.
        const elevationSource =
          (r.geometry as { elevation_source?: unknown } | null)?.elevation_source;
        return {
          elevationSource: typeof elevationSource === 'string' ? elevationSource : null,
          distanceM: relief.distanceM,
          ascentM: relief.ascentM,
          descentM: relief.descentM,
          minM: relief.minM,
          maxM: relief.maxM,
          reliable: relief.reliable,
          points: relief.points,
        };
      })(),
      reviews,
      createdAt:   r.created_at as string,
      waypoints: waypointRows.map(w => ({
        position:     Number(w.position),
        isStart:      w.is_start as boolean,
        isEnd:        w.is_end as boolean,
        notes:        w.notes as string | null,
        placeId:      w.place_id as string,
        // ЧПУ для ссылки на карточку: ссылка по id уходила редиректом 308
        // (аудит 01.10 — 501 такая ссылка с карточек маршрутов).
        placeSlug:    (w.place_slug as string | null) ?? null,
        placeName:    w.place_name as string,
        locationType: w.location_type as string | null,
        lat:          w.place_lat != null ? parseFloat(w.place_lat as string) : null,
        lng:          w.place_lng != null ? parseFloat(w.place_lng as string) : null,
        // Откуда взята координата (миграция 873) — экран поля решает по
        // ней, показывать ли уверенный азимут или предупреждение
        // «координата не подтверждена» (lib/places/coord-source.ts).
        coordSource:  ((w.coord_source as string | null) ?? 'unknown') as CoordSource,
        altitudeM:    w.altitude_m != null ? Number(w.altitude_m) : null,
        // Опасности точки, выведенные шаблоном 070 из location_type, не
        // уходят на карточку маршрута: иначе маршрут через любой вулкан
        // обещает лавины (lib/safety/profile-source.ts, миграция 1100).
        hazardTypes:  honestSafetyFields(
          {
            hazardTypes: Array.isArray(w.hazard_types) ? (w.hazard_types as string[]) : [],
            capacityPerDay: null, optimalGroupSize: null, difficultyLevel: null, terrainType: null,
          },
          asProfileSource(w.profile_source),
        ).hazardTypes,
        // Чем связь является: точка пути или «это рядом» (миграция 874).
        // Без этого карточка показывала краевой музей как этап похода.
        linkKind:     asLinkKind(w.link_kind as string | null),
      })),
      /**
       * Ориентиры, вычисленные по линии, — отдельным полем и с указанием
       * происхождения у каждого. `null` — путь описан связями, вычислять
       * было нечего.
       */
      derivedStages,
      /** Обустройство тропы — факты из источника с датой проверки (lib/routes/trail-facilities). */
      // Сначала slug (как в MCP), потом route_dedupe_key — он бывает вида 'external:...'.
      trailFacilities: trailFacilitiesFor(r.route_slug as string | null)
        ?? trailFacilitiesFor(r.route_dedupe_key as string | null),
      offers,
      // Зонные алерты (общие для >=2 точек) схлопываются в один блок на
      // маршрут, у точек остаётся только своё — см. lib/routes/operational-alerts
      ...collapseOperationalAlerts(
        operationalResult.rows.map(a => ({
          place_id:       a.place_id as string,
          place_name:     a.place_name as string,
          is_open:        a.is_open as boolean | null,
          alert_message:  a.alert_message as string | null,
          active_alerts:  a.active_alerts as string[] | null,
          alert_severity: a.alert_severity as number | null,
        })),
      ),
      // Живой статус не прочитался: пустой список ограничений выше не
      // означает «ограничений нет». Карточка обязана сказать это словами,
      // а не показать спокойствие, которого никто не подтверждал.
      operationalStatusUnavailable: operationalUnavailable,
    },
  };
}

export type RouteDetailData = Extract<Awaited<ReturnType<typeof loadRouteDetail>>, { kind: 'found' }>['data'];
