/**
 * Туры на местах, к которым своих туров нет (слово владельца 27.12). Судится
 * то, что видит человек; отбор на настоящей базе — tests/integration/public-tour-gate.pg.test.ts.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

const db = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('@/lib/db-pool', () => ({ pool: { query: db.query } }));

import { PlaceNoTours } from '@/components/places/PlaceNoTours';
import { loadNearbyPlaceTours, NEARBY_TOURS_MAX, type NearbyPlaceTour } from '@/lib/places/nearby-tours';

const nearRow = (id: string, km: number, over: Record<string, unknown> = {}) => ({
  id, slug: `t-${id}`, title: `Тур ${id}`, base_price: '14000', price_unit: 'per_person', duration_type: 'day', duration_hours: '8',
  partner_id: 'p', partner_name: 'Компания', partner_public: true, keeps_schedule: false, link_kind: 'main_place',
  image_url: null, place_name: `Место ${id}`, km, ...over,
});

beforeEach(() => { db.query.mockReset(); vi.spyOn(console, 'error').mockImplementation(() => undefined); });

describe('место без своих туров', () => {
  const load = async (rows: unknown[]) => {
    db.query.mockResolvedValueOnce({ rows });
    const r = await loadNearbyPlaceTours({ arkId: 'x', lat: 53, lng: 158 });
    return r.state === 'ok' ? r.tours : [];
  };

  it('дат нет ни у кого — ближние первыми, не больше трёх; строка называет чужое место и расстояние', async () => {
    const tours = await load([nearRow('a', 20.4), nearRow('b', 5.6), nearRow('c', 0.3), nearRow('d', 12)]);
    expect(tours.map((t: NearbyPlaceTour) => t.offer.id)).toEqual(['c', 'b', 'd']);
    expect(tours).toHaveLength(NEARBY_TOURS_MAX);
    const h = renderToStaticMarkup(<PlaceNoTours nearby={tours} />);
    expect(h).toContain('Туры к местам рядом');
    expect(h).toContain('К самому этому месту туров на Ведаре пока нет.');
    expect(h).toContain('К месту «Место b», 6\u00a0км по прямой');
    expect(h).toContain('К месту «Место c», меньше километра по прямой');
    expect(h).toContain('сначала туры со свободными местами — по ближайшему выезду');
    expect(h).toContain('Место в списке не продаётся.');
    expect(h).toContain('href="/catalog/tours/t-b"');
  });

  it('ближайший выезд — первым, даже если место дальше; затем любой день сезона, затем остальные (28.12)', async () => {
    const summer = { season_start: '2027-06-01', season_end: '2027-10-01' };
    const tours = await load([
      nearRow('leto', 1, summer), nearRow('maj', 2, { nearest_free_date: '2027-05-01' }),
      nearRow('lyuboj', 3, { any_day_open: true }),
      nearRow('dalnij', 25, { ...summer, nearest_free_date: '2026-12-28' }), nearRow('blizhnij', 9, { nearest_free_date: '2026-12-28' }),
    ]);
    expect(tours.map((t: NearbyPlaceTour) => t.offer.id)).toEqual(['blizhnij', 'dalnij', 'maj']);
    // Строка называет дату, по которой тур стоит первым, а не летний сезон.
    const h = renderToStaticMarkup(<PlaceNoTours nearby={tours} />);
    expect(h.match(/ближайшая дата 28\.12\.2026/g)).toHaveLength(2);
    const rest = await load([nearRow('leto', 1, summer), nearRow('lyuboj', 3, { any_day_open: true })]);
    expect(rest.map((t: NearbyPlaceTour) => t.offer.id)).toEqual(['lyuboj', 'leto']);
  });

  it('до бухты километров нет, и при равенстве она после мест с расстоянием (28.12)', async () => {
    const tours = await load([nearRow('buhta', 2, { place_is_water: true }), nearRow('bereg', 9, { place_is_water: false })]);
    expect(tours.map((t: NearbyPlaceTour) => [t.offer.id, t.km])).toEqual([['bereg', 9], ['buhta', null]]);
    const h = renderToStaticMarkup(<PlaceNoTours nearby={tours} />);
    expect(h).toContain('К месту «Место buhta»<');
    expect(h).toContain('К месту «Место bereg», 9\u00a0км по прямой');
    expect(h).not.toContain('null');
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
