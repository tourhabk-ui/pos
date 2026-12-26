/**
 * Какие туры оператора не попадут на карту (#4678).
 *
 * Сторож держит связку: исход считается по фактам, отказ запроса — `unknown`
 * и строка в логе с именем проверки и SQLSTATE, а не «нет маршрута». Сумма
 * четырёх исходов равна числу туров.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  buildTourMapReport,
  classifyTourMapReadiness,
  geometryHasLine,
  tourMapReadiness,
  tourMapReadinessSum,
  TOUR_MAP_READINESS_CHECK,
  TOUR_MAP_READINESS_SQL,
} from '@/lib/routes/route-card-status';
import { loadOperatorTourMapReadiness, visibleRouteExists } from '@/lib/operator/screen-queries';

const LINE = { type: 'LineString', coordinates: [[158.1, 53.1], [158.2, 53.2]] };

afterEach(() => {
  vi.restoreAllMocks();
});

describe('линия в геометрии', () => {
  it('две точки — линия есть, пусто и точка — нет', () => {
    expect(geometryHasLine(LINE)).toBe(true);
    expect(geometryHasLine(null)).toBe(false);
    expect(geometryHasLine({})).toBe(false);
    expect(geometryHasLine({ type: 'LineString', coordinates: [[158.1, 53.1]] })).toBe(false);
    expect(geometryHasLine(JSON.stringify(LINE))).toBe(true);
  });
});

describe('исход одного тура', () => {
  it('нет route_id — no_route, даже если геометрию не спросили', () => {
    expect(classifyTourMapReadiness({ route_id: null }, null)).toBe('no_route');
    expect(classifyTourMapReadiness({ route_id: '' }, false)).toBe('no_route');
  });

  it('route_id и пустая геометрия — route_without_line, не no_route', () => {
    expect(classifyTourMapReadiness({ route_id: 'r1' }, false)).toBe('route_without_line');
  });

  it('геометрию не прочитали — unknown, не «без линии»', () => {
    expect(classifyTourMapReadiness({ route_id: 'r1' }, null)).toBe('unknown');
  });

  it('линия есть — on_map', () => {
    expect(classifyTourMapReadiness({ route_id: 'r1' }, true)).toBe('on_map');
  });
});

describe('tourMapReadiness', () => {
  it('без route_id базу не спрашивает', async () => {
    const lookup = vi.fn();
    expect(await tourMapReadiness(null, lookup)).toBe('no_route');
    expect(lookup).not.toHaveBeenCalled();
  });

  it('ошибка SQL — unknown, в логе имя проверки и SQLSTATE, не no_route', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const err = Object.assign(new Error('connection refused'), { code: '57P01' });
    const lookup = vi.fn().mockRejectedValue(err);
    const readiness = await tourMapReadiness('11111111-1111-1111-1111-111111111111', lookup);
    expect(readiness).toBe('unknown');
    expect(readiness).not.toBe('no_route');
    expect(lookup).toHaveBeenCalledWith(TOUR_MAP_READINESS_SQL, ['11111111-1111-1111-1111-111111111111']);
    const logged = spy.mock.calls.map((c) => c.join(' ')).join('\n');
    expect(logged).toContain(TOUR_MAP_READINESS_CHECK);
    expect(logged).toContain('sqlstate=57P01');
  });

  it('нет строки маршрута — route_without_line', async () => {
    const lookup = vi.fn().mockResolvedValue({ rows: [] });
    expect(await tourMapReadiness('11111111-1111-1111-1111-111111111111', lookup)).toBe('route_without_line');
  });

  it('геометрия с линией — on_map', async () => {
    const lookup = vi.fn().mockResolvedValue({ rows: [{ id: 'x', geometry: LINE }] });
    expect(await tourMapReadiness('11111111-1111-1111-1111-111111111111', lookup)).toBe('on_map');
  });
});

describe('сводка по турам оператора', () => {
  const facts = [
    { tour_id: '1', title: 'Без маршрута', route_id: null },
    { tour_id: '2', title: 'Пустая линия', route_id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' },
    { tour_id: '3', title: 'На карте', route_id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb' },
  ];

  it('сумма четырёх исходов равна числу туров', () => {
    const lines = new Map<string, boolean>([
      ['aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', false],
      ['bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', true],
    ]);
    const { report, byTourId } = buildTourMapReport(facts, lines, 3);
    expect(tourMapReadinessSum(report)).toBe(3);
    expect(report).toMatchObject({ on_map: 1, route_without_line: 1, no_route: 1, unknown: 0, checked: true });
    expect(byTourId.get('1')).toBe('no_route');
    expect(byTourId.get('2')).toBe('route_without_line');
    expect(byTourId.get('3')).toBe('on_map');
    expect(report.problems.map((p) => p.readiness).sort()).toEqual(['no_route', 'route_without_line']);
    expect(report.problems[0].href).toContain('#route');
  });

  it('недостача строк — unknown, не no_route', () => {
    const { report } = buildTourMapReport(facts, new Map(), 5);
    expect(tourMapReadinessSum(report)).toBe(5);
    expect(report.unknown).toBe(2);
    expect(report.no_route).toBe(1);
  });

  it('запрос туров не выполнился — все unknown, checked false', () => {
    const { report, byTourId } = buildTourMapReport(null, null, 77);
    expect(report.checked).toBe(false);
    expect(report).toMatchObject({ on_map: 0, route_without_line: 0, no_route: 0, unknown: 77 });
    expect(tourMapReadinessSum(report)).toBe(77);
    expect(byTourId.size).toBe(0);
    expect(report.problems).toEqual([]);
  });

  it('геометрию не прочитали — тур с маршрутом unknown, без маршрута остаётся no_route', () => {
    const { report } = buildTourMapReport(facts, null, 3);
    expect(report).toMatchObject({ no_route: 1, unknown: 2, on_map: 0, route_without_line: 0, checked: true });
    expect(tourMapReadinessSum(report)).toBe(3);
  });
});

describe('загрузка фактов', () => {
  it('отказ списка туров — ok false и SQLSTATE в логе', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const err = Object.assign(new Error('db down'), { code: '08006' });
    const query = vi.fn().mockRejectedValue(err);
    const loaded = await loadOperatorTourMapReadiness('op', query);
    expect(loaded.ok).toBe(false);
    const logged = spy.mock.calls.map((c) => c.join(' ')).join('\n');
    expect(logged).toContain(TOUR_MAP_READINESS_CHECK);
    expect(logged).toContain('sqlstate=08006');
  });

  it('вьюха отказала, мастер ответил — линия читается, отказ вьюхи в логе', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const routeId = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
    const query = vi.fn()
      .mockResolvedValueOnce({
        rows: [{ tour_id: '9', title: 'С линией', route_id: routeId }],
      })
      .mockRejectedValueOnce(Object.assign(new Error('column id does not exist'), { code: '42703' }))
      .mockResolvedValueOnce({ rows: [{ id: routeId, geometry: LINE }] });
    const loaded = await loadOperatorTourMapReadiness('op', query);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.lines?.get(routeId)).toBe(true);
    const logged = spy.mock.calls.map((c) => c.join(' ')).join('\n');
    expect(logged).toContain('sqlstate=42703');
  });
});

describe('привязка маршрута', () => {
  it('отказ проверки — unknown, не «такого маршрута нет»', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const query = vi.fn().mockRejectedValue(Object.assign(new Error('timeout'), { code: '57014' }));
    expect(await visibleRouteExists('cccccccc-cccc-cccc-cccc-cccccccccccc', query)).toBe('unknown');
  });

  it('пустой ответ — маршрута нет', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    expect(await visibleRouteExists('cccccccc-cccc-cccc-cccc-cccccccccccc', query)).toBe('no');
  });
});
