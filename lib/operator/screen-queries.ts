/**
 * SQL экранов кабинета оператора — в одном месте, чтобы его
 * можно было ПРОГНАТЬ на настоящем PostgreSQL.
 *
 * Прогулка оператором 10.09 (#1794): «Полнота туров», «Клиенты»,
 * «Аналитика» и «Гиды» отвечали 500 на любой запрос — колонки
 * `ot.transportation`, `tp.amount`, `g.specializations` не существуют,
 * а алиас CTE `cs` использовался внутри собственного определения. Юнит-моки
 * отвечают `{rowCount: 0}` на любой текст и такого не видят; форму SQL
 * доказывает только сервер (§4.0 «судить статикой запрещено»). Отсюда
 * правило файла: запрос живёт здесь, роут его импортирует, а
 * `tests/integration/operator-screens.pg.test.ts` исполняет каждый на
 * базе из baseline + миграций.
 */

import { publicTourSql } from '@/lib/tours/public-visibility';
import {
  geometryHasLine,
  logTourMapReadinessFailure,
  TOUR_MAP_READINESS_CHECK,
  type OperatorTourMapFact,
} from '@/lib/routes/route-card-status';

// ─── Полнота туров ────────────────────────────────────────────────────────────

/** $1 — partners.id оператора. Без `transportation`: такой колонки в operator_tours нет. */
export const COMPLETENESS_TOURS_SQL = `
  SELECT
    ot.id, ot.title, ot.description, ot.short_description,
    ot.base_price, ot.max_participants, ot.min_participants,
    ot.location_type, ot.activity_type, ot.location_name,
    ot.latitude, ot.longitude, ot.duration_hours, ot.difficulty,
    ot.season_start, ot.season_end, ot.duration_type,
    ot.included, ot.not_included, ot.what_to_bring,
    ot.tour_image, ot.photos, ot.price_old, ot.price_unit,
    ot.is_active, ot.is_published,
    -- Видит ли тур турист в каталоге Ведара — тот же шлюз, что у каталога
    -- (#2642). Ленты Авито и Яндекса берут только такие туры, и уже из них —
    -- по правилу missingFields (lib/channels/ready-tours.ts).
    ${publicTourSql('ot')} AS on_storefront,
    -- Готовность к лентам: те же поля, по которым судят ленты каналов.
    ot.pickup_type,
    COALESCE(LENGTH(TRIM(ot.pickup_details)), 0) AS pickup_details_chars,
    (ot.meeting_point IS NOT NULL AND LENGTH(TRIM(ot.meeting_point)) > 0) AS has_meeting_point,
    (ot.cancellation_policy IS NOT NULL AND LENGTH(TRIM(ot.cancellation_policy)) > 0) AS has_cancellation_policy,
    (p.contacts IS NOT NULL AND p.contacts::text <> '{}') AS has_operator_contact
  FROM operator_tours ot
  LEFT JOIN partners p ON p.id = ot.operator_id
  WHERE ot.operator_id = $1 AND ot.deleted_at IS NULL
  ORDER BY ot.created_at DESC`;

// ─── Аналитика ────────────────────────────────────────────────────────────────

/**
 * Все пять запросов: $1 — partners.id, $2 — начало периода (timestamptz).
 *
 * Выручка — `tour_payments.retail_amount`: то, что заплатил турист. Колонки
 * `amount` в таблице нет (есть retail / net / commission); `net_amount` —
 * это к выплате оператору, и он живёт на экране «Финансы», а не здесь.
 */
export const ANALYTICS_SQL = {
  revenueByMonth: `
    SELECT
      DATE_TRUNC('month', tp.paid_at)::date AS month,
      SUM(tp.retail_amount) AS total_revenue,
      COUNT(DISTINCT ob.id) AS booking_count
    FROM tour_payments tp
    JOIN operator_bookings ob ON ob.id = tp.booking_id
    JOIN operator_tours ot ON ot.id = ob.operator_tour_id
    WHERE ot.operator_id = $1 AND tp.paid_at >= $2 AND tp.status = 'RELEASED'
      AND ob.deleted_at IS NULL
    GROUP BY DATE_TRUNC('month', tp.paid_at)
    ORDER BY month DESC`,
  topTours: `
    SELECT
      ot.id AS tour_id,
      ot.title AS tour_title,
      COUNT(ob.id) AS booking_count,
      COALESCE(SUM(tp.retail_amount), 0) AS total_revenue,
      COALESCE(AVG(ob.final_price), 0) AS avg_price
    FROM operator_tours ot
    LEFT JOIN operator_bookings ob ON ob.operator_tour_id = ot.id
      AND ob.created_at >= $2 AND ob.deleted_at IS NULL
    LEFT JOIN tour_payments tp ON tp.booking_id = ob.id
      AND tp.status = 'RELEASED'
    WHERE ot.operator_id = $1 AND ot.deleted_at IS NULL
    GROUP BY ot.id, ot.title
    ORDER BY booking_count DESC
    LIMIT 10`,
  conversion: `
    WITH views AS (
      SELECT COUNT(*)::int AS n FROM page_views pv
      JOIN operator_tours ot ON pv.path LIKE '%/routes/' || ot.agent_route_id || '%'
      WHERE ot.operator_id = $1 AND pv.created_at >= $2
    ),
    bookings AS (
      SELECT COUNT(*)::int AS n FROM operator_bookings ob
      JOIN operator_tours ot ON ot.id = ob.operator_tour_id
      WHERE ot.operator_id = $1 AND ob.created_at >= $2 AND ob.deleted_at IS NULL
    )
    SELECT
      views.n AS total_page_views,
      bookings.n AS total_bookings,
      CASE WHEN views.n > 0 THEN ROUND(bookings.n::numeric / views.n::numeric * 100, 2) ELSE 0 END AS conversion_rate
    FROM views, bookings`,
  statusBreakdown: `
    SELECT ob.booking_status AS status, COUNT(*) AS count
    FROM operator_bookings ob
    JOIN operator_tours ot ON ot.id = ob.operator_tour_id
    WHERE ot.operator_id = $1 AND ob.created_at >= $2 AND ob.deleted_at IS NULL
    GROUP BY ob.booking_status`,
  summary: `
    SELECT
      COALESCE(SUM(tp.retail_amount), 0) AS total_revenue,
      COUNT(DISTINCT ob.id) AS total_bookings,
      COALESCE(AVG(ob.final_price), 0) AS avg_booking_value,
      (SELECT COUNT(*) FROM operator_bookings ob2
       JOIN operator_tours ot2 ON ot2.id = ob2.operator_tour_id
       WHERE ot2.operator_id = $1 AND ob2.booking_status = 'completed'
         AND ob2.created_at >= $2 AND ob2.deleted_at IS NULL) AS completed_bookings
    FROM operator_bookings ob
    JOIN operator_tours ot ON ot.id = ob.operator_tour_id
    LEFT JOIN tour_payments tp ON tp.booking_id = ob.id AND tp.status = 'RELEASED'
    WHERE ot.operator_id = $1 AND ob.created_at >= $2 AND ob.deleted_at IS NULL`,
} as const;

// ─── Гиды ─────────────────────────────────────────────────────────────────────

/**
 * $1 — partners.id оператора. Колонки `specializations` у partners нет и не
 * было; вместо неё — подтверждённые аттестации из `guide_certifications`
 * (у них есть производитель: кабинет гида).
 *
 * `tours_count` — назначения гида на живые брони ЭТОГО оператора
 * (operator_bookings.guide_partner_id, миграция 1018). До 25.09 здесь
 * считались записи личного календаря гида (guide_schedule) — у любых
 * операторов и вперемешку с личными делами, а подписывались «выходами».
 * Членство — partners.guide_operator_id; пишет его только принятие
 * приглашения (/api/guide/team).
 */
export const GUIDES_SQL = `
  SELECT
    g.id,
    g.name,
    g.rating,
    g.is_available,
    (SELECT COUNT(*)
       FROM operator_bookings ob
       JOIN operator_tours ot ON ot.id = ob.operator_tour_id
      WHERE ob.guide_partner_id = g.id
        AND ot.operator_id = $1
        AND ob.deleted_at IS NULL
        AND ob.booking_status NOT IN ('cancelled', 'rejected', 'no_show'))::text AS tours_count,
    (SELECT COUNT(*) FROM guide_certifications gc
      WHERE gc.guide_id = g.id AND gc.is_verified)::text AS verified_certifications
  FROM partners g
  WHERE g.category = 'guide' AND g.guide_operator_id = $1
  ORDER BY g.name NULLS LAST`;

/** Отказ запроса пишется с именем экрана и SQLSTATE — «не смог» не выдаётся за «пусто» (§4.0). */
export function logScreenQueryFailure(screen: string, error: unknown): void {
  const e = error as { code?: string; message?: string } | null;
  console.error(`[operator/${screen}] запрос не выполнен:`, `sqlstate=${e?.code ?? 'нет'}`, e?.message ?? String(error));
}

// ─── Попадёт ли тур на карту (#4678) ─────────────────────────────────────────

/**
 * Все неудалённые туры оператора: id, название, привязка маршрута.
 * `$1` — partners.id. Геометрию сюда не тащим: линия живёт во вьюхе карты.
 */
export const OPERATOR_TOUR_MAP_FACTS_SQL = `
  SELECT ot.id::text AS tour_id, ot.title, ot.route_id::text AS route_id
  FROM operator_tours ot
  WHERE ot.operator_id = $1 AND ot.deleted_at IS NULL
  ORDER BY ot.created_at DESC`;

/**
 * Линия маршрутов, которые оператор уже привязал.
 * `$1` — uuid[]. Колонки — те, что есть у v_kamchatka_routes_api (миграция 787).
 * Скрытый маршрут во вьюху не входит: для карты его нет.
 */
export const ROUTE_GEOMETRY_BY_IDS_SQL = `
  SELECT id, geometry
  FROM v_kamchatka_routes_api
  WHERE id = ANY($1::uuid[])`;

/**
 * Тот же вопрос к мастер-таблице, если вьюха на проде другой формы
 * (аудит 28.07: в живом представлении не было id и geometry; сторож
 * route-view-shape). Фильтр видимости — тот же, что у вьюхи: скрытый
 * маршрут наружу не выходит. Читается только после отказа вьюхи, и отказ
 * вьюхи пишется в лог — запасной путь его не глушит.
 */
export const ROUTE_GEOMETRY_FALLBACK_SQL = `
  SELECT id, geometry
  FROM kamchatka_routes
  WHERE id = ANY($1::uuid[])
    AND (is_visible = TRUE OR is_visible IS NULL)`;

/** `$1` — id маршрута. Есть ли он среди видимых: привязка пишет только такой. */
export const VISIBLE_ROUTE_EXISTS_SQL = `
  SELECT id
  FROM kamchatka_routes
  WHERE id = $1
    AND (is_visible = TRUE OR is_visible IS NULL)`;

export type SqlRows = (sql: string, params: unknown[]) => Promise<{ rows: unknown[] }>;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function asTourFact(row: unknown): OperatorTourMapFact | null {
  if (!row || typeof row !== 'object') return null;
  const r = row as { tour_id?: unknown; title?: unknown; route_id?: unknown };
  const tourId = typeof r.tour_id === 'string' || typeof r.tour_id === 'number' ? String(r.tour_id) : '';
  if (tourId.length === 0) return null;
  const routeId = typeof r.route_id === 'string' && r.route_id.length > 0 ? r.route_id : null;
  return {
    tour_id: tourId,
    title: typeof r.title === 'string' ? r.title : null,
    route_id: routeId,
  };
}

function lineMapFrom(rows: unknown[]): Map<string, boolean> {
  const lines = new Map<string, boolean>();
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const r = row as { id?: unknown; geometry?: unknown };
    if (typeof r.id !== 'string' || r.id.length === 0) continue;
    lines.set(r.id, geometryHasLine(r.geometry));
  }
  return lines;
}

export type TourMapLoad =
  /** Список туров не прочитался: ни одного «нет маршрута» из этого ответа. */
  | { ok: false }
  /**
   * Туры прочитаны. `lines === null` — геометрию не прочитали: у тура с
   * route_id исход `unknown`, а не «без линии».
   */
  | { ok: true; facts: OperatorTourMapFact[]; lines: Map<string, boolean> | null };

/**
 * Факты для сводки «какие туры не попадут на карту».
 * Не бросает: отказ — `ok: false` или `lines: null`, и в лог имя проверки
 * с SQLSTATE. Два запроса идут по одному, не параллельно на одном соединении.
 */
export async function loadOperatorTourMapReadiness(operatorId: string, query: SqlRows): Promise<TourMapLoad> {
  let facts: OperatorTourMapFact[];
  try {
    const result = await query(OPERATOR_TOUR_MAP_FACTS_SQL, [operatorId]);
    facts = [];
    for (const row of result.rows) {
      const fact = asTourFact(row);
      if (fact) facts.push(fact);
    }
  } catch (error) {
    logScreenQueryFailure(TOUR_MAP_READINESS_CHECK, error);
    logTourMapReadinessFailure(error);
    return { ok: false };
  }

  const routeIds = [...new Set(
    facts
      .map((f) => f.route_id)
      .filter((id): id is string => id != null && UUID_RE.test(id)),
  )];
  if (routeIds.length === 0) return { ok: true, facts, lines: new Map() };

  try {
    const result = await query(ROUTE_GEOMETRY_BY_IDS_SQL, [routeIds]);
    return { ok: true, facts, lines: lineMapFrom(result.rows) };
  } catch (error) {
    logScreenQueryFailure(TOUR_MAP_READINESS_CHECK, error);
    logTourMapReadinessFailure(error);
  }

  try {
    const result = await query(ROUTE_GEOMETRY_FALLBACK_SQL, [routeIds]);
    return { ok: true, facts, lines: lineMapFrom(result.rows) };
  } catch (error) {
    logScreenQueryFailure(TOUR_MAP_READINESS_CHECK, error);
    logTourMapReadinessFailure(error);
    return { ok: true, facts, lines: null };
  }
}

/** Маршрут можно привязать: он есть и не скрыт. Отказ запроса — не «такого нет». */
export async function visibleRouteExists(
  routeId: string,
  query: SqlRows,
): Promise<'yes' | 'no' | 'unknown'> {
  try {
    const result = await query(VISIBLE_ROUTE_EXISTS_SQL, [routeId]);
    return result.rows.length > 0 ? 'yes' : 'no';
  } catch (error) {
    logScreenQueryFailure('tour-route-bind', error);
    return 'unknown';
  }
}
