/**
 * Дыры каталога: каких туров, районов и услуг на витрине нет или где компания
 * одна (#4476, слово владельца 23.12). Только чтение, модель не зовётся,
 * наружу ничего не уходит.
 *
 * Предложение читается теми же шлюзами, что видит турист. Спрос — вызовы
 * инструментов MCP внешними клиентами: других записей о том, ЧТО именно
 * искали, у платформы нет. Поиск жилья пишет исход, но не район, поэтому
 * спрос по районам жилья не измерен — и так и называется.
 *
 * Спрос отвечает тремя словами (§4.0): число, «не измерен» (записей о таких
 * запросах нет вовсе) и «не прочитан» (запрос к журналу не удался). Ноль —
 * только когда журнал пишет, а этот вид в нём не назван.
 */
import { pool } from '@/lib/db-pool';
import { publicTourSql } from '@/lib/tours/public-visibility';
import { nearestFreeDateSql } from '@/lib/tours/nearest-free-date';
import { anyDayOpenSql } from '@/lib/tours/schedule-kind';
import { publicAccommodationSql } from '@/lib/stay/moderation';
import { publicGearSql } from '@/lib/gear/moderation';
import { publicPartnerSql } from '@/lib/partners/test-profile';
import { HAS_ACTIVE_RENTAL_OFFERS_SQL } from '@/lib/rental/rental';
import { ACTIVITY_LABELS, activityLabel, canonicalActivity } from '@/lib/tours/labels';
import { activityTypesForQuery } from '@/lib/search/tour-query-match';
import { PLACE_ZONE_OPTIONS, placeZoneLabel } from '@/lib/search/places-facets';
import { ZONE_IDS, ZONE_NAMES } from '@/lib/planner/constants';

export const GAP_DAYS = 30;

/** Подписи занятий у маршрутов, а не виды туров: «туров такого вида нет» по ним — не дыра. */
const NOT_A_TOUR_KIND: ReadonlySet<string> = new Set(['geyser', 'wildlife', 'hiking', 'ski', 'sightseeing', 'other']);

export type Demand =
  | { state: 'measured'; calls: number }
  | { state: 'not_measured' }
  | { state: 'failed' };

export type GapReason = 'none' | 'one_company' | 'season_over';

export interface GapRow {
  shelf: 'tour_type' | 'tour_zone' | 'stay_zone' | 'service';
  key: string;
  label: string;
  /** Туров, объектов жилья; у услуг — компаний. */
  offers: number;
  companies: number;
  reason: GapReason;
  demand: Demand;
}

export interface TourSupplyRow {
  company: string;
  activity_type: string | null;
  zone: string | null;
  /** Есть свободная дата либо сезон идёт или впереди; null — сезон не записан. */
  live: boolean | null;
}

export interface CatalogGaps {
  days: number;
  tours: number | null;
  /** Туров без записанного района места: в разбивку по районам они не входят. */
  toursWithoutZone: number | null;
  staysWithoutZone: number | null;
  gaps: GapRow[];
  /** Что не прочиталось — словами. Полка из этого списка в `gaps` не попадает. */
  failures: string[];
}

export const TOUR_SUPPLY_SQL = `
  SELECT ot.operator_id::text AS company, ot.activity_type, NULLIF(TRIM(pl.zone), '') AS zone,
         CASE WHEN ${nearestFreeDateSql('ot')} IS NOT NULL OR ${anyDayOpenSql('ot')} THEN TRUE
              WHEN ot.season_end IS NULL THEN NULL
              ELSE ot.season_end >= (NOW() AT TIME ZONE 'Asia/Kamchatka')::date END AS live
    FROM operator_tours ot
    LEFT JOIN places pl ON pl.id = ot.main_place_id
   WHERE ${publicTourSql('ot')}`;

export const STAY_SUPPLY_SQL = `
  SELECT a.planner_zone AS zone, COUNT(*)::int AS offers, COUNT(DISTINCT a.partner_id)::int AS companies
    FROM accommodations a
   WHERE ${publicAccommodationSql('a')}
   GROUP BY a.planner_zone`;

export const SERVICE_SUPPLY_SQL = `
  SELECT (SELECT COUNT(*)::int FROM partners p
           WHERE ${publicPartnerSql('p')} AND p.slug IS NOT NULL
             AND EXISTS (SELECT 1 FROM transfer_charter_prices c WHERE c.partner_id = p.id AND c.is_active)) AS transfers,
         (SELECT COUNT(*)::int FROM partners p
           WHERE ${publicPartnerSql('p')} AND p.slug IS NOT NULL AND ${HAS_ACTIVE_RENTAL_OFFERS_SQL('p')}) AS car_rental,
         (SELECT COUNT(DISTINCT gi.partner_id)::int FROM gear_items gi WHERE ${publicGearSql('gi')} AND gi.available_quantity > 0) AS gear`;

export const DEMAND_SQL = `
  SELECT tool, CASE WHEN tool = 'get_tours' AND arg_key = 'activity_type' THEN arg_value END AS want, COUNT(*)::int AS calls
    FROM mcp_tool_calls
   WHERE created_at > NOW() - make_interval(days => $1::int) AND is_self = FALSE
     AND tool IN ('get_tours', 'search_transfers', 'search_car_rental', 'search_gear')
   GROUP BY 1, 2`;

export interface DemandRow { tool: string; want: string | null; calls: number }

const SERVICES = [
  { key: 'transfers', label: 'Трансферы под заказ', tool: 'search_transfers' },
  { key: 'car_rental', label: 'Прокат машин без водителя', tool: 'search_car_rental' },
  { key: 'gear', label: 'Прокат снаряжения', tool: 'search_gear' },
] as const;

const NOT_MEASURED: Demand = { state: 'not_measured' };

/** Вызовы по видам туров: слово клиента переводится в вид тем же словарём, что поиск каталога. */
function demandByType(rows: readonly DemandRow[] | null): (type: string) => Demand {
  if (!rows) return () => ({ state: 'failed' });
  const asked = rows.filter((r) => r.want);
  if (asked.length === 0) return () => NOT_MEASURED;
  const calls = new Map<string, number>();
  for (const r of asked) {
    const want = r.want as string;
    const exact = canonicalActivity(want.trim().toLowerCase());
    const types = exact in ACTIVITY_LABELS ? [exact] : [...new Set(activityTypesForQuery(want).map(canonicalActivity))];
    for (const t of types) calls.set(t, (calls.get(t) ?? 0) + r.calls);
  }
  return (type) => ({ state: 'measured', calls: calls.get(type) ?? 0 });
}

function demandByTool(rows: readonly DemandRow[] | null, tool: string): Demand {
  if (!rows) return { state: 'failed' };
  if (rows.length === 0) return NOT_MEASURED;
  return { state: 'measured', calls: rows.filter((r) => r.tool === tool).reduce((n, r) => n + r.calls, 0) };
}

/** Причина дыры; null — дыры нет. «Сезон кончился» — только когда он записан у каждого тура. */
function gapReason(companies: number, offers: number, live: readonly (boolean | null)[] = []): GapReason | null {
  if (offers === 0) return 'none';
  if (live.length > 0 && live.every((l) => l === false)) return 'season_over';
  return companies <= 1 ? 'one_company' : null;
}

function tourGaps(
  shelf: 'tour_type' | 'tour_zone',
  universe: Iterable<string>,
  rows: readonly TourSupplyRow[],
  keyOf: (r: TourSupplyRow) => string | null,
  label: (key: string) => string,
  demand: (key: string) => Demand,
): GapRow[] {
  const out: GapRow[] = [];
  for (const key of new Set(universe)) {
    const own = rows.filter((r) => keyOf(r) === key);
    const companies = new Set(own.map((r) => r.company)).size;
    const reason = gapReason(companies, own.length, own.map((r) => r.live));
    if (reason) out.push({ shelf, key, label: label(key), offers: own.length, companies, reason, demand: demand(key) });
  }
  return out;
}

const callsOf = (d: Demand): number => (d.state === 'measured' ? d.calls : -1);
const REASON_ORDER: Record<GapReason, number> = { none: 0, season_over: 1, one_company: 2 };

/** Сначала то, что спрашивали чаще; без спроса — где пусто, затем по алфавиту. */
export function orderGaps(rows: readonly GapRow[]): GapRow[] {
  return [...rows].sort((a, b) => callsOf(b.demand) - callsOf(a.demand)
    || REASON_ORDER[a.reason] - REASON_ORDER[b.reason] || a.label.localeCompare(b.label, 'ru'));
}

export function buildGaps(input: {
  tours: readonly TourSupplyRow[] | null;
  stays: readonly { zone: string | null; offers: number; companies: number }[] | null;
  services: { transfers: number; car_rental: number; gear: number } | null;
  demand: readonly DemandRow[] | null;
}): GapRow[] {
  const { tours, stays, services, demand } = input;
  const gaps: GapRow[] = [];
  if (tours) {
    const typeOf = (r: TourSupplyRow) => (r.activity_type ? canonicalActivity(r.activity_type) : null);
    const kinds = Object.keys(ACTIVITY_LABELS).filter((k) => !NOT_A_TOUR_KIND.has(k));
    const present = tours.map(typeOf).filter((t): t is string => t !== null && t !== 'other');
    gaps.push(...tourGaps('tour_type', [...kinds, ...present], tours, typeOf, (k) => activityLabel(k), demandByType(demand)));
    // Районы — те же, что в фильтре каталога: район без единого тура тоже дыра.
    const zones = [...PLACE_ZONE_OPTIONS.map((o) => o.value), ...tours.map((r) => r.zone).filter((z): z is string => z !== null)];
    gaps.push(...tourGaps('tour_zone', zones, tours, (r) => r.zone, placeZoneLabel, () => NOT_MEASURED));
  }
  if (stays) {
    // Зоны жилья, а не планера: в южной жильё не заводится (CHECK 1031).
    for (const key of ZONE_IDS) {
      const s = stays.find((r) => r.zone === key);
      const reason = gapReason(s?.companies ?? 0, s?.offers ?? 0);
      if (reason) gaps.push({ shelf: 'stay_zone', key, label: ZONE_NAMES[key], offers: s?.offers ?? 0, companies: s?.companies ?? 0, reason, demand: NOT_MEASURED });
    }
  }
  if (services) {
    for (const s of SERVICES) {
      const n = services[s.key];
      const reason = gapReason(n, n);
      if (reason) gaps.push({ shelf: 'service', key: s.key, label: s.label, offers: n, companies: n, reason, demand: demandByTool(demand, s.tool) });
    }
  }
  return orderGaps(gaps);
}

/** Отказ не глушится: имя замера и SQLSTATE — в лог, замер — в `failures`. */
async function measure<T>(name: string, failures: string[], fn: () => Promise<T>): Promise<T | null> {
  try {
    return await fn();
  } catch (err) {
    const e = err as { message?: string; code?: string };
    console.error(`[partner-gaps] не прочитано «${name}»:`, e?.message ?? 'неизвестная ошибка', `SQLSTATE=${e?.code ?? 'нет'}`);
    failures.push(name);
    return null;
  }
}

export async function loadCatalogGaps(days: number = GAP_DAYS): Promise<CatalogGaps> {
  const failures: string[] = [];
  const [tours, stays, services, demand] = await Promise.all([
    measure('туры', failures, async () => (await pool.query<TourSupplyRow>(TOUR_SUPPLY_SQL)).rows),
    measure('жильё', failures, async () => (await pool.query<{ zone: string | null; offers: number; companies: number }>(STAY_SUPPLY_SQL)).rows),
    measure('трансферы и прокат', failures, async () => (await pool.query<{ transfers: number; car_rental: number; gear: number }>(SERVICE_SUPPLY_SQL)).rows[0]),
    measure('спрос', failures, async () => (await pool.query<DemandRow>(DEMAND_SQL, [days])).rows),
  ]);
  // Ноль туров — отказ входа, а не «нет ни одного вида» (§4.0).
  const noTours = tours !== null && tours.length === 0;
  if (noTours) failures.push('туры (на витрине нет ни одного)');
  return {
    days,
    tours: tours?.length ?? null,
    toursWithoutZone: tours ? tours.filter((t) => t.zone === null).length : null,
    staysWithoutZone: stays ? stays.filter((s) => s.zone === null).reduce((n, s) => n + s.offers, 0) : null,
    gaps: buildGaps({ tours: noTours ? null : tours, stays, services, demand }),
    failures,
  };
}
