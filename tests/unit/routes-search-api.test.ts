/**
 * Поиск маршрутов /api/routes/search: регрессия 500-ки (difficulty_level —
 * несуществующая колонка) и фоллбэк по названию МЕСТА (навигаторный выбор).
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/database', () => ({ query: vi.fn() }));
vi.mock('@/lib/ai/embeddings', () => ({ semanticSearch: vi.fn() }));
vi.mock('@/lib/ai/route-knowledge', () => ({
  getRouteSearchCache: vi.fn(() => null),
  setRouteSearchCache: vi.fn(),
}));

import { NextRequest } from 'next/server';
import { query } from '@/lib/database';
import { semanticSearch } from '@/lib/ai/embeddings';
import { GET } from '@/app/api/routes/search/route';

const queryMock = vi.mocked(query);
const semanticMock = vi.mocked(semanticSearch);

const req = (q: string) => new NextRequest(`http://x/api/routes/search?q=${encodeURIComponent(q)}`);

beforeEach(() => {
  queryMock.mockReset();
  semanticMock.mockReset();
  semanticMock.mockResolvedValue([]); // семантика пуста → фоллбэк
});

describe('/api/routes/search — фоллбэк', () => {
  it('SQL берёт difficulty AS difficulty_level и фильтрует видимость (регрессия 500)', async () => {
    queryMock.mockResolvedValue({ rows: [], rowCount: 0 } as never);
    const res = await GET(req('Авачинский'));
    expect(res.status).toBe(200);
    const sql = String(queryMock.mock.calls[0][0]);
    expect(sql).toContain('difficulty AS difficulty_level');
    expect(sql).not.toMatch(/r\.difficulty_level/);
    expect(sql).toContain('r.is_visible = TRUE');
  });

  it('ищет и по названию места на маршруте (route_waypoints EXISTS)', async () => {
    queryMock.mockResolvedValue({ rows: [], rowCount: 0 } as never);
    await GET(req('Авачинский'));
    const sql = String(queryMock.mock.calls[0][0]);
    expect(sql).toContain('EXISTS');
    expect(sql).toContain('p2.name ILIKE $1');
  });

  it('отсекает мега-сборники: компактность bbox вейпоинтов в фоллбэке', async () => {
    queryMock.mockResolvedValue({ rows: [], rowCount: 0 } as never);
    await GET(req('Авачинский'));
    const sql = String(queryMock.mock.calls[0][0]);
    expect(sql).toContain('MAX(p3.lat) - MIN(p3.lat)');
    expect(sql).toContain('<= 0.5');
  });

  it('ошибка БД → 200 с пустым списком, не 500 (полевой UI)', async () => {
    queryMock.mockRejectedValue(new Error('column does not exist'));
    const res = await GET(req('Авачинский'));
    expect(res.status).toBe(200);
    const body = await res.json() as { routes: unknown[] };
    expect(body.routes).toEqual([]);
  });

  it('brief: сложность в любой записи и длина без влитого подъезда; линия в ответ не уходит', async () => {
    const row = { id: 'a', title: 'М', distance_km: '242.5', difficulty_level: 'moderate', brief_difficulty: 'moderate', elevation_gain_m: null, zone: null,
      waypoint_names: null, waypoint_ids: null, waypoint_lats: null, waypoint_lngs: null, has_line: true, geometry_source: null, distance_note: null,
      route_lat: 51.8, route_lng: 157.5, line_coords: [[158.6, 53.0], [158.0, 52.5], [157.5, 51.8]] };
    queryMock.mockResolvedValue({ rows: [row, { ...row, id: 'b', distance_km: '6', line_coords: null }], rowCount: 2 } as never);
    const { routes } = await (await GET(req('М'))).json() as { routes: Array<Record<string, unknown>> };
    expect(routes[0]!.brief).toMatchObject({ distanceKm: null, distanceWithApproachKm: 242.5 });
    expect(routes[1]!.brief).toMatchObject({ distanceKm: 6, difficulty: 'medium' });
    expect(routes[0]).not.toHaveProperty('line_coords');
  });
});
