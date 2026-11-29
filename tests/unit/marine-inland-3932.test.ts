/**
 * #3932, шаг 2: морская тревога не висит на парке «Ключевской» и на маршрутах,
 * далёких от моря, — по координатам и контуру берега, а не по названию.
 * Прод 30.11 (get_guardian_context, /api/routes/<id>/verdict): «район 11280
 * (Олюторский район)» и «штормовой ветер на акваториях» висели на «Парк
 * «Ключевской»» (national_park) и на маршрутах «Вулкан Шивелуч», «Ключевской
 * парк», «Вулкан Толбачик» — в 70–100 км от берега.
 */
import { describe, it, expect } from 'vitest';
import {
  CELLS_PER_DEG, INLAND_CELLS, inlandCellKey, inlandPointSql, isInlandPoint, isInlandRoute,
  MARINE_INLAND_EXEMPT_SQL, MARINE_INLAND_MIN_KM,
} from '@/lib/safety/marine-inland';
import { distanceToCoastKm, landVerdict } from '@/lib/geo/land';
import { collectRouteSignals, ROUTE_TRACK_SQL, type QueryFn } from '@/lib/routes/collect-signals';

/** Координаты — из записей прода 30.11 (места и маршруты Ведара). */
const FAR = {
  klyuchevskoyPark: [55.9142783, 160.5652711],
  bystrinskyPark: [56.058389, 158.2561944],
  shiveluch: [56.63814, 161.31534],
  tolbachik: [55.817869, 160.390152],
} as const;
const COAST = {
  nalychevoPark: [53.4571927, 158.8887989], // точка в 40 км, парк выходит к океану
  commanders: [55.0215754, 166.2712426],
  southKamchatkaPark: [52.4198252, 158.2210454],
  vilyuchinskyPark: [52.749998, 158.264508],
  khalaktyrBeach: [52.99476, 158.85724],
  avachaClimb: [53.25927, 158.78304], // 25 км — ближе порога, как и было
  bayRusskaya: [52.537944, 158.58902],
  kronotsky: [54.5083, 160.5372],
} as const;

describe('далеко от моря — по контуру берега', () => {
  it('парк «Ключевской», Быстринский, Шивелуч, Толбачик — далеко', () => {
    for (const [name, [lat, lng]] of Object.entries(FAR)) expect(isInlandPoint(lat, lng), name).toBe(true);
  });

  it('Налычево, Командоры, Южно-Камчатский, Вилючинский, Халактыр, бухты, Авачинский, Кроноцкий — у моря', () => {
    for (const [name, [lat, lng]] of Object.entries(COAST)) expect(isInlandPoint(lat, lng), name).toBe(false);
  });

  it('нет координаты, море, вне рамки — «не знаем»: тревога остаётся', () => {
    expect(isInlandPoint(null, 160)).toBe(false);
    expect(isInlandPoint(56, undefined)).toBe(false);
    expect(isInlandPoint(Number.NaN, 160)).toBe(false);
    expect(isInlandPoint(54.0, 163.8)).toBe(false); // Кроноцкий залив, 100+ км от берега
    expect(isInlandPoint(57.0, 152.0)).toBe(false); // Охотское море вне рамки
    expect(isInlandPoint(64.5, 175.0)).toBe(false); // вне рамки контура
  });

  it('клетка в списке — вся далеко: любая её точка на суше и не ближе порога', () => {
    // Детерминированная выборка: 9 точек каждой 7-й клетки (углы, середины, центр).
    const step = 1 / CELLS_PER_DEG;
    const eps = 1e-6;
    for (let k = 0; k < INLAND_CELLS.length; k += 7) {
      const key = INLAND_CELLS[k];
      const i = Math.floor(key / 10000), j = key - i * 10000;
      for (const fy of [eps, 0.5, 1 - eps]) for (const fx of [eps, 0.5, 1 - eps]) {
        const lat = (i + fy) * step, lng = (j + fx) * step;
        expect(inlandCellKey(lat, lng)).toBe(key);
        expect(landVerdict(lat, lng)).toBe('land');
        expect(distanceToCoastKm(lat, lng)).toBeGreaterThanOrEqual(MARINE_INLAND_MIN_KM);
      }
    }
  });

  it('маршрут далеко, только если далеко ВСЕ его точки', () => {
    const far = { lat: FAR.shiveluch[0], lng: FAR.shiveluch[1] };
    const coast = { lat: COAST.khalaktyrBeach[0], lng: COAST.khalaktyrBeach[1] };
    expect(isInlandRoute([far])).toBe(true);
    expect(isInlandRoute([far, coast])).toBe(false);
    expect(isInlandRoute([])).toBe(false);
  });

  it('SQL: тот же список клеток, NULL-координата даёт false, а не NULL', () => {
    const sql = inlandPointSql('ark.lat', 'ark.lng');
    expect(sql).toContain(INLAND_CELLS.slice(0, 5).join(','));
    expect(sql).toMatch(/^COALESCE\(/);
    expect(MARINE_INLAND_EXEMPT_SQL).toContain(`'national_park', 'park', 'route'`);
    expect(MARINE_INLAND_EXEMPT_SQL).toContain(sql);
  });
});

describe('маршрут: тип «route» только для маршрута, целиком далёкого от моря', () => {
  const ROUTE_ID = '00000000-0000-0000-0000-00000000c932';
  const line = (pts: ReadonlyArray<readonly [number, number]>) => ({ type: 'LineString', coordinates: pts.map(([lat, lng]) => [lng, lat]) });

  function db(route: { lat: string | null; lng: string | null }, waypoints: Array<{ lat: string; lng: string }>, geometry: unknown, failTrack = false, metadata: unknown = null) {
    const seen: { inland?: unknown } = {};
    const q = (async (sql: string, params: unknown[]) => {
      if (sql.includes('external_alerts') && sql.includes('JOIN ark')) { seen.inland = params[4]; return { rows: [] }; }
      if (sql === ROUTE_TRACK_SQL) { if (failTrack) throw Object.assign(new Error('нет'), { code: '57014' }); return { rows: [{ geometry, metadata }] }; }
      if (sql.includes('kamchatka_routes') && sql.includes('ark_id::text = $1')) return { rows: [{ id: ROUTE_ID, zone: 'northern', season: null, title: 'Тест', ...route }] };
      if (sql.includes('route_waypoints') && !sql.includes('location_real_time_status')) return { rows: waypoints.map((w) => ({ zone: 'northern', ...w })) };
      return { rows: [] };
    }) as QueryFn;
    return { q, seen };
  }
  const run = async (d: ReturnType<typeof db>) => { await collectRouteSignals(ROUTE_ID, { query: d.q, month: 11 }); return d.seen.inland; };
  const S = { lat: String(FAR.shiveluch[0]), lng: String(FAR.shiveluch[1]) };

  it("Шивелуч: опоры и трек в глубине края — 'route'", async () => {
    expect(await run(db(S, [S], line([FAR.shiveluch, [56.66, 161.25]])))).toBe('route');
  });

  it('опоры далеко, а трек выходит к морю (сплав, зимник) — null', async () => {
    expect(await run(db(S, [S], line([FAR.shiveluch, COAST.khalaktyrBeach])))).toBeNull();
  });

  it('одна опора у моря — null', async () => {
    expect(await run(db(S, [{ lat: String(COAST.khalaktyrBeach[0]), lng: String(COAST.khalaktyrBeach[1]) }], line([FAR.shiveluch, [56.66, 161.25]])))).toBeNull();
  });

  it('трек не прочитан — null: «не знаем» тревогу не гасит', async () => {
    expect(await run(db(S, [S], line([FAR.shiveluch, [56.66, 161.25]]), true))).toBeNull();
  });

  it('опоры далеко, а трека нет (geometry NULL) — null: пустой трек не доказывает «далеко»', async () => {
    expect(await run(db(S, [S], null))).toBeNull();
  });

  it('трек только в metadata (прежнее место хранения): к морю — null, в глубине — route', async () => {
    const toSea = { track: [{ lat: FAR.shiveluch[0], lng: FAR.shiveluch[1] }, { lat: COAST.khalaktyrBeach[0], lng: COAST.khalaktyrBeach[1] }] };
    expect(await run(db(S, [S], null, false, toSea))).toBeNull();
    const inland = { geometry: line([FAR.shiveluch, [56.66, 161.25]]) };
    expect(await run(db(S, [S], null, false, inland))).toBe('route');
  });

  it('у маршрута нет ни одной координаты — null', async () => {
    expect(await run(db({ lat: null, lng: null }, [], null))).toBeNull();
  });
});
