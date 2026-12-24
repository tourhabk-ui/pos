/**
 * lib/services/safety/park-route-opening.ts
 *
 * Открытие маршрута парка доходит до мест (слово владельца 10.12 «1», #4266).
 *
 * Классификатор пишет открытие маршрута строкой `park_route_opening`,
 * рождённой истёкшей, как сводку об открытии парка: живой её не видит ни один
 * читатель ленты, она — улика. Имена открытых маршрутов стоят в её заголовке
 * в кавычках (parkRouteOpeningTitle).
 *
 * Этот проход приёма находит места, названные в именах маршрутов всеми своими
 * словами (lib/safety/park-route-places.ts), и записывает их `ark_id` в
 * `affected_locations` строки открытия. Дальше решает правило «место в
 * парке» (PARK_SCOPED_SQL): закрытие парка из ленты и «статус парка не
 * известен», опубликованные РАНЬШЕ открытия, такое место не накрывают.
 * Закрытие, опубликованное позже, — накрывает: новая сводка о закрытии
 * сильнее старой об открытии. Остальные места парка открытие маршрута не
 * трогает.
 *
 * Привязка пишется один раз: строка с непустыми местами проходом больше не
 * читается. Строка, к которой мест не нашлось, перечитывается каждым
 * прогоном в окне BIND_WINDOW_DAYS (место могли завести позже) и называется
 * в ответе крона, а не в журнале: журнал не пишет одно и то же каждые пять
 * минут. Ложное открытие администратор отклоняет (`ended_by = 'admin'`,
 * DELETE в админке тревог): правило его больше не читает, закрытие снова
 * накрывает места.
 */

import { routeNamesOfOpeningTitle, type UnrecognisedRouteOpening } from '@/lib/safety/park-closure';
import { placesOpenedByRoutes } from '@/lib/safety/park-route-places';
import { appendSafetyEvent, type AppendSafetyEventInput } from '@/lib/safety/ledger';
import type { QueryFn } from '@/lib/services/safety/alert-prune';
import { PARK_ROUTE_OPENING_TYPE } from '@/lib/services/safety/alert-place-scope';
import { UTC_WALL_NOW_SQL } from '@/lib/db/timestamp-iso';

/** Окно, в котором открытие без найденных мест перечитывается. */
export const BIND_WINDOW_DAYS = 30;

type Record_ = (e: AppendSafetyEventInput) => Promise<unknown>;

export interface ParkRouteOpeningBindResult {
  /** Открытий без мест в окне. */
  openings: number;
  /** Открытий, к которым этим проходом привязаны места. */
  bound: number;
  /** Имена маршрутов, к которым мест не нашлось. */
  unmatched: string[];
  /** id привязанных открытий. */
  bound_ids: string[];
  /** Имена мест, к которым привязаны открытия этим проходом, — чтобы по ответу крона было видно, каких. */
  bound_places: string[];
}

export async function bindParkRouteOpenings(query: QueryFn, record: Record_ = appendSafetyEvent): Promise<ParkRouteOpeningBindResult> {
  const openings = (await query<{ id: string; title: string | null }>(
    `SELECT id::text AS id, title
       FROM external_alerts
      WHERE alert_type = $1
        AND ended_by IS NULL
        AND cardinality(COALESCE(affected_locations, '{}'::uuid[])) = 0
        AND COALESCE(last_published_at, created_at) > ${UTC_WALL_NOW_SQL} - make_interval(days => $2::int)`,
    [PARK_ROUTE_OPENING_TYPE, BIND_WINDOW_DAYS],
  )).rows;
  if (openings.length === 0) return { openings: 0, bound: 0, unmatched: [], bound_ids: [], bound_places: [] };

  const places = (await query<{ ark_id: string; name: string }>(
    `SELECT ark_id::text AS ark_id, name FROM places WHERE ark_id IS NOT NULL AND name IS NOT NULL`,
    [],
  )).rows;

  const unmatched: string[] = [];
  const boundIds: string[] = [];
  const boundPlaces: string[] = [];
  for (const o of openings) {
    const routes = routeNamesOfOpeningTitle(o.title ?? '');
    const arks = placesOpenedByRoutes(routes, places);
    if (arks.length === 0) {
      unmatched.push(...(routes.length > 0 ? routes : [o.title ?? o.id]));
      continue;
    }
    // Условие «ещё не привязана и не отклонена» — в самом UPDATE: соседний
    // прогон мог привязать, администратор — отклонить.
    const up = await query<{ id: string }>(
      `UPDATE external_alerts
          SET affected_locations = $2::uuid[]
        WHERE id::text = $1
          AND alert_type = $3
          AND ended_by IS NULL
          AND cardinality(COALESCE(affected_locations, '{}'::uuid[])) = 0
        RETURNING id::text AS id`,
      [o.id, arks, PARK_ROUTE_OPENING_TYPE],
    );
    if (up.rows.length === 0) continue;
    boundIds.push(o.id);
    const names = [...new Set(places.filter((p) => arks.includes(p.ark_id)).map((p) => p.name))];
    for (const n of names) if (!boundPlaces.includes(n)) boundPlaces.push(n);
    await record({
      entityId: o.id,
      eventType: 'risk_classified',
      actorType: 'system',
      actorId: 'safety-ingest.bindParkRouteOpenings',
      decisionReason: 'открытие маршрута парка привязано к местам, названным в имени маршрута: более раннее закрытие парка их больше не накрывает',
      details: { routes, ark_ids: arks, places: names },
    });
  }
  return { openings: openings.length, bound: boundIds.length, unmatched, bound_ids: boundIds, bound_places: boundPlaces };
}

/**
 * Отклонить ложное открытие маршрута (DELETE в админке тревог). Закрытий оно
 * не меняло — правило «место в парке» читает его на каждом пересчёте, — и
 * возвращать нечего: с `ended_by = 'admin'` правило его больше не читает, и
 * закрытие снова накрывает места маршрута при ближайшем пересчёте. false —
 * это не открытие маршрута или оно уже отклонено.
 */
export async function rejectParkRouteOpening(query: QueryFn, id: string, record: Record_ = appendSafetyEvent): Promise<boolean> {
  const rej = await query<{ id: string; locations: string[] | null }>(
    `UPDATE external_alerts
        SET ended_by = 'admin'
      WHERE id::text = $1
        AND alert_type = $2
        AND ended_by IS NULL
      RETURNING id::text AS id, affected_locations::text[] AS locations`,
    [id, PARK_ROUTE_OPENING_TYPE],
  );
  const row = rej.rows[0];
  if (!row) return false;
  await record({
    entityId: row.id,
    eventType: 'risk_classified',
    actorType: 'editor',
    actorId: 'admin.rejectParkRouteOpening',
    decisionReason: 'открытие маршрута парка отклонено администратором: закрытие парка снова накрывает места маршрута',
    details: { ark_ids: row.locations ?? [] },
  });
  return true;
}

/** Строка `park_route_openings` ответа прогона: привязка и отсеянные приёмом открытия. */
export interface ParkRouteOpeningsReport extends Partial<ParkRouteOpeningBindResult> {
  /** Привязка не прошла — её причина (safely); поля привязки тогда пусты. */
  error?: string;
  /** Открытия, которые приём отсеял (#4566): по ним расширяют словарь. Пусто — отсеянных нет. */
  unrecognised: UnrecognisedRouteOpening[];
}

/**
 * Ответ прогона по открытиям маршрутов (#4566). До этого отсеянное словарём
 * открытие не оставляло следа нигде: `openings: 0` читалось как «объявлений
 * не было», а означало «объявление было, словарь его не знает». Строки
 * каналов (road-channel, visitkamchatka-channel) складываются сюда без
 * повторов по id поста; привязка — как была, а при её отказе — причина.
 */
export function parkRouteOpeningsReport(
  bind: ParkRouteOpeningBindResult | { error: string } | undefined,
  sources: ReadonlyArray<{ unrecognisedOpenings?: readonly UnrecognisedRouteOpening[] } | undefined>,
): ParkRouteOpeningsReport {
  const unrecognised: UnrecognisedRouteOpening[] = [];
  for (const source of sources) {
    for (const u of source?.unrecognisedOpenings ?? []) {
      if (!unrecognised.some((x) => x.source_id === u.source_id)) unrecognised.push(u);
    }
  }
  return { ...(bind ?? {}), unrecognised };
}
