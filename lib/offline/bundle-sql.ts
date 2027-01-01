import { BORROWED_LINE_JOIN_SQL } from '@/lib/routes/borrowed-line';

/**
 * Запросы офлайн-пакета маршрута (`/api/routes/[id]/offline-bundle`), которые
 * проверяются на настоящем PostgreSQL (tests/integration/alert-place-scope).
 *
 * Точки маршрута — с расстоянием до медпомощи из профиля безопасности места
 * (`location_safety_profile.nearest_medical_km`). Это поле шаблон 070 не
 * выдумывал (lib/safety/profile-source.ts), поэтому его можно унести в поле
 * как факт: без сети Кузьмич отвечает по нему (карт-бланш владельца 27.11,
 * шаг 2: «опасности, снаряжение, телефоны МЧС, ближайшая медпомощь»).
 * Подзапрос, а не JOIN: точка маршрута остаётся одной строкой, что бы ни
 * лежало в профиле.
 *
 * Медпомощь — только у точек ПУТИ: у связи рода `nearby` («это рядом,
 * загляните», §4.1, lib/routes/link-kind.ts) расстояние не берётся. Иначе
 * Халактырский пляж, привязанный «рядом» к Авачинскому, назвал бы туристу на
 * склоне вулкана свою медпомощь. Сама точка в пакете остаётся — для карты.
 */
export const OFFLINE_BUNDLE_WAYPOINTS_SQL = `
  SELECT p.lat, p.lng, p.name AS place_name, rw.position,
         CASE WHEN COALESCE(rw.link_kind, 'unknown') = 'nearby' THEN NULL
              ELSE (SELECT sp.nearest_medical_km
                      FROM location_safety_profile sp
                     WHERE sp.agent_route_id = p.ark_id
                       AND sp.nearest_medical_km IS NOT NULL
                     LIMIT 1)
         END AS nearest_medical_km
    FROM route_waypoints rw
    JOIN places p ON p.id = rw.place_id
   WHERE rw.route_id = $1 AND p.lat IS NOT NULL AND p.lng IS NOT NULL
   ORDER BY rw.position`;

/** Точка пакета. Нет расстояния в профиле — null: «не записано», а не ноль километров. */
export interface OfflineBundleWaypoint {
  position: number;
  name: string;
  lat: number;
  lng: number;
  nearest_medical_km: number | null;
}

/** Строки запроса точек — как их отдаёт драйвер (numeric приходит строкой). */
export function offlineBundleWaypoints(rows: ReadonlyArray<Record<string, unknown>>): OfflineBundleWaypoint[] {
  return rows.map((wp) => {
    const km = wp.nearest_medical_km == null || wp.nearest_medical_km === '' ? NaN : Number(wp.nearest_medical_km);
    return {
      position: Number(wp.position),
      name: typeof wp.place_name === 'string' ? wp.place_name : '',
      lat: Number(wp.lat),
      lng: Number(wp.lng),
      nearest_medical_km: Number.isFinite(km) && km >= 0 ? km : null,
    };
  });
}

/**
 * Строка маршрута — по номеру карточки ИЛИ по своему.
 *
 * Карточка, навигатор и список маршрутов знают маршрут под номером
 * представления `COALESCE(ark_id, id)`, а точки и линия живут на
 * `kamchatka_routes.id` (та же развилка — lib/routes/collect-signals). До
 * 01.01.2027 пакет искал только по `id`, и 59 маршрутов из 324 отвечали «Not
 * found»: карту перед выходом было не сохранить. Слитая копия носит тот же
 * номер карточки — её не берём; скрытый маршрут в пакет не утекает.
 */
export const ROUTE_BY_CARD_ID_WHERE_SQL = `
  WHERE (kr.id::text = $1 OR kr.ark_id::text = $1)
    AND (kr.is_visible = TRUE OR kr.is_visible IS NULL)
    AND kr.merged_into_id IS NULL
  ORDER BY (COALESCE(kr.ark_id, kr.id)::text = $1) DESC
  LIMIT 1`;

/**
 * Линия — та же, что рисует карточка: своя, а нет своей — общая с записью того
 * же источника (lib/routes/borrowed-line), дальше `payload`. Пока пакет знал
 * только свою, у «Семячикский лиман – Долина гейзеров» линия уходила за край
 * сохранённой карты на 44 км.
 */
export const OFFLINE_BUNDLE_ROUTE_SQL = `
  SELECT kr.id::text AS id, kr.title, kr.description, kr.lat, kr.lng, kr.difficulty, kr.distance_km,
         kr.elevation_gain_m, kr.duration_hours, kr.season, kr.hazards, kr.equipment,
         kr.mchs_registration_required, kr.mchs_phone, kr.park_name,
         ark.payload, COALESCE(kr.geometry, krs.geometry) AS geometry
    FROM kamchatka_routes kr
    JOIN LATERAL (SELECT COALESCE(kr.ark_id, kr.id) AS id, kr.source_url, kr.metadata AS payload) ark ON TRUE
    ${BORROWED_LINE_JOIN_SQL}
  ${ROUTE_BY_CARD_ID_WHERE_SQL}`;
