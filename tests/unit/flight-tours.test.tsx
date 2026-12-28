/**
 * Туры под табло аэропорта (#4713): что видит человек и что остаётся, когда
 * туров нет или база молчит. Страница — рендером, отбор — вызовом.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { LandingBlockTour } from '@/lib/landings/tours';

const db = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock('@/components/layout/Header', () => ({ Header: () => null }));
vi.mock('@/components/shared/BottomNav', () => ({ default: () => null }));
vi.mock('@/lib/landings/tours', async (orig) => ({ ...(await orig<object>()), loadPublicTours: db.load }));
vi.mock('@/lib/flights/metar', async (orig) => ({ ...(await orig<object>()), loadAirportMetar: async () => ({ kind: 'failed' }) }));
vi.mock('@/lib/flights/pkc-board', async (orig) => ({
  ...(await orig<object>()),
  loadPkcBoard: async () => ({ departures: { kind: 'failed' }, arrivals: { kind: 'failed' }, fetchedAt: new Date() }),
}));

import { FLIGHT_TOURS_WAIT_MS, loadFlightTours } from '@/lib/flights/flight-tours';

const tour = (id: string, company: string, date: string | null) => ({
  id, title: `Тур ${id}`, slug: `t-${id}`, base_price: '15000', price_unit: 'per_person', duration_hours: '7', difficulty: 'easy',
  season_start: '2026-12-01', season_end: '2027-04-30', activity_type: null, location_name: null, cover: null,
  operator_id: company, operator_name: `Компания ${company}`, operator_slug: company, operator_public: true,
  next_open_date: date, any_day_open: null,
}) as unknown as LandingBlockTour;

const page = async () => {
  const { default: Page } = await import('@/app/flights/page');
  return renderToStaticMarkup(await Page());
};

beforeEach(() => { db.load.mockReset(); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('туры под табло', () => {
  it('три ближайших, только со свободной датой, компании по очереди', async () => {
    db.load.mockResolvedValue([tour('1', 'a', '2027-01-02'), tour('2', 'a', '2027-01-03'), tour('3', 'a', '2027-01-04'), tour('4', 'b', '2027-01-09'), tour('5', 'c', null)]);
    expect((await loadFlightTours()).map((t) => t.id)).toEqual(['1', '4', '2']);
  });

  it('блок ниже табло: дата вместо сезона, порядок назван, ссылка под табло ведёт к нему', async () => {
    db.load.mockResolvedValue([tour('1', 'a', '2027-01-02')]);
    const html = await page();
    expect(html).toContain('href="#tury"');
    expect(html.indexOf('Справочная аэропорта')).toBeLessThan(html.indexOf('id="tury"'));
    expect(html).toContain('ближайшая дата 02.01.2027');
    expect(html).not.toContain('сезон:');
    expect(html).toContain('href="/catalog/tours/t-1"');
    expect(html).toContain('Место в списке не продаётся.');
  });

  it('свободных дат нет или база отказала — ни блока, ни ссылки, табло на месте', async () => {
    for (const rows of [[tour('5', 'c', null)], null]) {
      db.load.mockResolvedValue(rows);
      const html = await page();
      expect(html).toContain('Табло аэропорта Елизово');
      expect(html).not.toContain('tury');
      expect(html).not.toContain('Туры с ближайшими датами');
    }
  });

  it('база молчит — табло не ждёт её дольше срока, причина в логе', async () => {
    vi.useFakeTimers();
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    db.load.mockReturnValue(new Promise(() => undefined));
    const got = loadFlightTours();
    await vi.advanceTimersByTimeAsync(FLIGHT_TOURS_WAIT_MS);
    expect(await got).toEqual([]);
    expect(log).toHaveBeenCalledTimes(1);
  });
});
