/**
 * Карту маршрута можно сохранить по номеру его карточки (01.01.2027).
 *
 * У маршрута два номера: карточка живёт на `COALESCE(ark_id, id)`, точки и
 * предупреждения — на `kamchatka_routes.id`. Пакет искал только по второму, и
 * навигатор на 59 маршрутах из 324 писал «Сервер не отдал план карты (Not
 * found)». Сам поиск строки — на настоящей базе, tests/integration/
 * alert-place-scope.pg.test.ts; здесь — что делает с ней обработчик.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('@/lib/database', () => ({ query: db.query }));

import { GET } from '@/app/api/routes/[id]/offline-bundle/route';
import { OFFLINE_BUNDLE_ROUTE_SQL, OFFLINE_BUNDLE_WAYPOINTS_SQL } from '@/lib/offline/bundle-sql';
import { planRouteMapFiles } from '@/lib/offline/route-map-save';

const CARD = '0b1e0000-0000-4000-8000-00000000e001';
const ROW = '0b1e0000-0000-4000-8000-00000000e002';

let route: Record<string, unknown> | null;
let points: Array<Record<string, unknown>>;
beforeEach(() => {
  route = { id: ROW, title: 'Авачинский–Центральный', lat: null, lng: null, geometry: null, payload: {} };
  points = [{ position: 0, place_name: 'Перевал', lat: '53.28', lng: '158.75', nearest_medical_km: null }];
  db.query.mockReset();
  db.query.mockImplementation(async (sql: string) => {
    if (sql === OFFLINE_BUNDLE_ROUTE_SQL) return { rows: route ? [route] : [] };
    return { rows: sql === OFFLINE_BUNDLE_WAYPOINTS_SQL ? points : [] };
  });
});

const ask = () => GET(new Request(`https://vedarai.ru/api/routes/${CARD}/offline-bundle`), { params: Promise.resolve({ id: CARD }) });

describe('пакет маршрута с двумя номерами', () => {
  it('точки и предупреждения спрашивает по номеру строки, а отвечает номером карточки', async () => {
    const res = await ask();
    expect(res.status).toBe(200);
    expect(((await res.json()) as { route: { id: string } }).route.id).toBe(CARD);
    const asked = db.query.mock.calls.map(([sql, params]) => [sql, params] as [string, string[]]);
    expect(asked.find(([sql]) => sql === OFFLINE_BUNDLE_WAYPOINTS_SQL)?.[1]).toEqual([ROW]);
    expect(asked.find(([sql]) => sql.includes('external_alerts'))?.[1]).toEqual([ROW]);
  });

  it('рамка охватывает линию карточки — и лежащую в payload, и без единой точки', async () => {
    points = [];
    route = { ...route, payload: { geometry: { type: 'LineString', coordinates: [[158.7, 53.3], [159.2, 53.6]] } } };
    const res = await ask();
    expect(res.status).toBe(200);
    expect(((await res.json()) as { route_bounds: unknown }).route_bounds).toEqual({ south: 53.3, north: 53.6, west: 158.7, east: 159.2 });
  });

  it('нет ни линии, ни точек — не сбой сервера, а «выбрать не из чего»', async () => {
    points = [];
    expect((await ask()).status).toBe(422);
    const plan = await planRouteMapFiles(CARD, [], (() => ask()) as unknown as typeof fetch);
    expect(plan).toEqual({ ok: false, error: 'Для этого маршрута карту выбрать не из чего: нет линии или координат' });
  });

  it('маршрута нет — по-русски', async () => {
    route = null;
    const plan = await planRouteMapFiles(CARD, [], (() => ask()) as unknown as typeof fetch);
    expect(plan).toEqual({ ok: false, error: 'Сервер не отдал план карты (маршрут не найден)' });
  });
});
