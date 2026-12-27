/**
 * Туры под табло рейсов и на местах, к которым своих туров нет (слово
 * владельца 27.12). Судится то, что видит человек; отбор на настоящей базе —
 * tests/integration/public-tour-gate.pg.test.ts.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { LandingBlockTour } from '@/lib/landings/tours';

const db = vi.hoisted(() => ({ rows: [] as unknown[] | null, query: vi.fn() }));
vi.mock('@/lib/landings/tours', async (orig) => ({ ...(await orig<object>()), loadPublicTours: async () => db.rows }));
vi.mock('@/lib/db-pool', () => ({ pool: { query: db.query } }));

import { FlightTours, FLIGHT_TOURS_MAX } from '@/components/flights/FlightTours';
import { FlightBoardView } from '@/components/flights/FlightBoardView';
import { PlaceNoTours } from '@/components/places/PlaceNoTours';
import { loadNearbyPlaceTours, NEARBY_TOURS_MAX, type NearbyPlaceTour } from '@/lib/places/nearby-tours';

const flightTour = (id: string, over: Partial<LandingBlockTour> = {}) => ({
  id, title: `Тур ${id}`, slug: `t-${id}`, base_price: '9000', price_unit: 'per_person', duration_hours: '6',
  season_start: '2026-01-01', season_end: '2026-12-31', operator_id: `op-${id}`, operator_name: `К${id}`, operator_slug: null,
  operator_public: true, next_open_date: '2026-12-29', any_day_open: null, cover: null, ...over,
}) as LandingBlockTour;

const nearRow = (id: string, km: number, over: Record<string, unknown> = {}) => ({
  id, slug: `t-${id}`, title: `Тур ${id}`, base_price: '14000', price_unit: 'per_person', duration_type: 'day', duration_hours: '8',
  partner_id: 'p', partner_name: 'Компания', partner_public: true, keeps_schedule: false, link_kind: 'main_place',
  image_url: null, place_name: `Место ${id}`, km, ...over,
});

beforeEach(() => { db.rows = []; db.query.mockReset(); vi.spyOn(console, 'error').mockImplementation(() => undefined); });

describe('/flights', () => {
  const html = async () => { const el = await FlightTours(); return el ? renderToStaticMarkup(el) : ''; };

  it('три тура кругом компаний, ближайшая дата вместо сезона, порядок назван', async () => {
    db.rows = [...['1', '2', '3'].map((i) => flightTour(i, { operator_id: 'one' })), flightTour('4', { next_open_date: '2027-01-09' })];
    const h = await html();
    expect(h.split('data-tour-id').length - 1).toBe(FLIGHT_TOURS_MAX);
    expect(h).toContain('href="/catalog/tours/t-4"');
    expect(h).toContain('ближайшая дата 29.12.2026');
    expect(h).toContain('Место в списке не продаётся.');
  });

  it('туров нет или база не ответила — блока нет', async () => {
    expect(await html()).toBe('');
    db.rows = null;
    expect(await html()).toBe('');
  });

  it('блок стоит под табло и трансфером, табло без него цело', () => {
    const board = { fetchedAt: new Date('2026-12-27T00:00:00Z').getTime(), departures: { kind: 'failed' }, arrivals: { kind: 'failed' } } as never;
    const h = renderToStaticMarkup(<FlightBoardView board={board} tours={<i>туры</i>} />);
    expect(h.indexOf('id="p-arrivals"')).toBeLessThan(h.indexOf('<i>туры</i>'));
    expect(h.indexOf('Трансфер из аэропорта')).toBeLessThan(h.indexOf('<i>туры</i>'));
    expect(renderToStaticMarkup(<FlightBoardView board={board} />)).toContain('id="p-arrivals"');
  });
});

describe('место без своих туров', () => {
  const load = async (rows: unknown[]) => {
    db.query.mockResolvedValueOnce({ rows });
    const r = await loadNearbyPlaceTours({ arkId: 'x', lat: 53, lng: 158 });
    return r.state === 'ok' ? r.tours : [];
  };

  it('ближние первыми, не больше трёх; строка называет чужое место и расстояние', async () => {
    const tours = await load([nearRow('a', 20.4), nearRow('b', 5.6), nearRow('c', 0.3), nearRow('d', 12)]);
    expect(tours.map((t: NearbyPlaceTour) => t.offer.id)).toEqual(['c', 'b', 'd']);
    expect(tours).toHaveLength(NEARBY_TOURS_MAX);
    const h = renderToStaticMarkup(<PlaceNoTours nearby={tours} />);
    expect(h).toContain('Туры к местам рядом');
    expect(h).toContain('К самому этому месту туров на Ведаре пока нет.');
    expect(h).toContain('К месту «Место b», 6\u00a0км по прямой');
    expect(h).toContain('К месту «Место c», меньше километра по прямой');
    expect(h).toContain('сначала туры к ближайшим местам');
    expect(h).toContain('href="/catalog/tours/t-b"');
  });

  it('рядом пусто — одна строка и каталог; чужих и выдуманных туров нет', () => {
    const h = renderToStaticMarkup(<PlaceNoTours nearby={[]} />);
    expect(h).toContain('К этому месту туров на Ведаре пока нет.');
    expect(h).toContain('href="/catalog"');
    expect(h).not.toContain('data-topic-tours');
  });

  it('сбой чтения — «не прочитано» и SQLSTATE в логе, а не «туров нет»', async () => {
    db.query.mockRejectedValueOnce(Object.assign(new Error('нет колонки'), { code: '42703' }));
    expect(await loadNearbyPlaceTours({ arkId: 'x', lat: 53, lng: 158 })).toEqual({ state: 'failed' });
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).toContain('42703');
  });
});
