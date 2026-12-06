// @vitest-environment jsdom
/**
 * Автобусы от аэропорта Елизово (владелец 06.12.2026: «делать и постоянно
 * сверять»). Судится данными и рендером:
 *  · файл данных валиден: у каждого маршрута источник и дата проверки, времена
 *    в формате ЧЧ:ММ по возрастанию, пустых строк нет;
 *  · маршрут без официального расписания не показывает ни одного времени;
 *  · на /transfers блок говорит «по данным Минтранса … проверено ДД.ММ.ГГГГ»,
 *    даёт ссылку на источник и просит уточнять у диспетчера;
 *  · на /flights под справкой одна строка-ссылка на блок, табло не тронуто.
 */
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';

vi.mock('@/components/layout/Header', () => ({ Header: () => null }));
vi.mock('@/components/shared/BottomNav', () => ({ default: () => null }));
vi.mock('@/components/transfers/CharterCard', () => ({ CharterCard: () => null }));

import {
  AIRPORT_BUS_ROUTES,
  AIRPORT_BUSES_CHECKED_AT,
  airportBusNumbersLabel,
  formatRuDate,
  type BusDayType,
} from '@/lib/transport/airport-buses';
import { AirportBuses } from '@/components/transfers/AirportBuses';
import { TransfersPage } from '@/components/transfers/TransfersPage';
import { FlightBoardView } from '@/components/flights/FlightBoardView';
import type { PkcBoard } from '@/lib/flights/pkc-board';

afterEach(cleanup);

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const DAYS: BusDayType[] = ['weekday', 'weekend'];

describe('файл данных lib/transport/airport-buses.ts', () => {
  it('у каждого маршрута есть номер, источник по https и дата проверки', () => {
    expect(AIRPORT_BUS_ROUTES.length).toBeGreaterThan(0);
    const ids = new Set<string>();
    for (const r of AIRPORT_BUS_ROUTES) {
      expect(ids.has(r.id), `дубль ${r.id}`).toBe(false);
      ids.add(r.id);
      expect(r.number.trim()).not.toBe('');
      expect(r.source.url).toMatch(/^https:\/\//);
      expect(r.source.label.trim()).not.toBe('');
      expect(r.checked_at).toMatch(ISO);
      if (r.valid_from !== null) expect(r.valid_from).toMatch(ISO);
      expect(r.airport_note.trim()).not.toBe('');
      for (const s of r.also_seen_in ?? []) expect(s.url).toMatch(/^https:\/\//);
    }
    expect(AIRPORT_BUSES_CHECKED_AT).toMatch(ISO);
  });

  it('времена — только ЧЧ:ММ, по возрастанию, без пустых строк и повторов', () => {
    for (const r of AIRPORT_BUS_ROUTES) {
      for (const d of r.directions) {
        expect(d.from.trim()).not.toBe('');
        expect(d.to.trim()).not.toBe('');
        for (const day of DAYS) {
          const times = d.times[day];
          for (const t of times) {
            expect(t, `${r.id}/${d.id}/${day}`).not.toBe('');
            expect(t, `${r.id}/${d.id}/${day}`).toMatch(HHMM);
          }
          expect([...times].sort(), `${r.id}/${d.id}/${day} не по возрастанию`).toEqual([...times]);
          expect(new Set(times).size).toBe(times.length);
        }
      }
    }
  });

  it('маршрут с расписанием имеет хотя бы одно время; без расписания — ни одного', () => {
    for (const r of AIRPORT_BUS_ROUTES) {
      const all = r.directions.flatMap((d) => DAYS.flatMap((day) => d.times[day]));
      if (r.kind === 'timetable') expect(all.length, r.id).toBeGreaterThan(0);
      else {
        expect(all, r.id).toEqual([]);
        expect(r.travel?.length ?? 0, r.id).toBeGreaterThan(0);
      }
    }
  });

  it('104к: отмеченные звёздочкой рейсы из таблицы Минтранса от 06.07.2026 — 16/13 из Петропавловска и 16/13 из Елизово', () => {
    const r = AIRPORT_BUS_ROUTES.find((x) => x.id === '104k')!;
    expect(r.valid_from).toBe('2026-07-06');
    const pk = r.directions.find((d) => d.id === 'from-petropavlovsk')!;
    const el = r.directions.find((d) => d.id === 'from-elizovo')!;
    expect([pk.times.weekday.length, pk.times.weekend.length]).toEqual([16, 13]);
    expect([el.times.weekday.length, el.times.weekend.length]).toEqual([16, 13]);
    // Рейсы без звёздочки (заезда в аэропорт нет) в списке не появляются.
    expect(pk.times.weekday).not.toContain('06:50');
    expect(pk.times.weekday).not.toContain('21:00');
    expect(el.times.weekday).not.toContain('06:20');
    expect(el.times.weekend).not.toContain('07:10');
  });

  it('105 с 07.12.2026: через аэропорт только будние 6:30 от 10 км и 7:30 из Елизово', () => {
    const r = AIRPORT_BUS_ROUTES.find((x) => x.id === '105')!;
    expect(r.valid_from).toBe('2026-12-07');
    expect(r.directions.map((d) => [d.times.weekday, d.times.weekend])).toEqual([[['06:30'], []], [['07:30'], []]]);
  });

  it('102 — без времён: только время в пути; формат даты', () => {
    const r = AIRPORT_BUS_ROUTES.find((x) => x.id === '102')!;
    expect(r.kind).toBe('travel_only');
    expect(r.directions).toEqual([]);
    expect(formatRuDate('2026-12-06')).toBe('06.12.2026');
    expect(() => formatRuDate('06.12.2026')).toThrow();
  });
});

describe('блок на /transfers', () => {
  it('«по данным Минтранса … проверено», ссылки на источники, телефон диспетчера, «может измениться»', () => {
    const { container } = render(<AirportBuses />);
    const text = container.textContent ?? '';
    expect(screen.getByRole('heading', { level: 2, name: 'Автобусы от аэропорта Елизово' })).toBeTruthy();
    expect(text).toContain(`По данным Минтранса Камчатского края, проверено ${formatRuDate(AIRPORT_BUSES_CHECKED_AT)}`);
    expect(text).toContain('Расписание может измениться');
    expect(text).toContain('8 (4152) 42-61-27, доб. 3351 или 3353');
    for (const r of AIRPORT_BUS_ROUTES) {
      const a = container.querySelector(`[data-bus-route="${r.id}"] a[href="${r.source.url}"]`);
      expect(a, r.id).toBeTruthy();
    }
    expect(text).toContain('Расписание уточняйте в Минтрансе.');
  });

  it('времена на странице — ровно те, что в данных, без пустых ячеек', () => {
    const { container } = render(<AirportBuses />);
    const r104 = container.querySelector('[data-bus-route="104k"]')!;
    const shown = [...r104.querySelectorAll('[data-bus-direction="from-elizovo"] [data-bus-times="weekday"] span')].map((s) => s.textContent);
    expect(shown).toEqual([...AIRPORT_BUS_ROUTES.find((x) => x.id === '104k')!.directions[1].times.weekday]);
    for (const el of container.querySelectorAll('[data-bus-times] span')) expect((el.textContent ?? '').trim()).not.toBe('');
    // У 102 нет таблицы времён.
    expect(container.querySelector('[data-bus-route="102"] [data-bus-times]')).toBeNull();
  });

  it('стоит в странице трансферов и не ломает остальные заголовки', () => {
    const { container } = render(<TransfersPage charter={{ state: 'ok', carriers: [] }} />);
    expect([...container.querySelectorAll('h2')].map((h) => h.textContent)).toEqual([
      'Машина под заказ', 'Как заказать', 'Автобусы от аэропорта Елизово', 'Спросить Кузьмича',
    ]);
    expect(container.querySelector('#airport-buses')).toBeTruthy();
  });

  it('без стекла, размытия и 3D', () => {
    const { container } = render(<AirportBuses />);
    expect(container.innerHTML).not.toMatch(/backdrop|blur|glass|perspective|rotate3d/i);
  });
});

describe('строка под справкой на /flights', () => {
  it('номера в строке — по возрастанию: 102, 104к, 105, 120', () => {
    expect(airportBusNumbersLabel()).toBe('102, 104к, 105, 120');
  });

  const FAILED: PkcBoard = {
    departures: { kind: 'failed', reason: 'тест' },
    arrivals: { kind: 'failed', reason: 'тест' },
    fetchedAt: '2026-12-06T10:00:00.000Z',
  };

  it('одна ссылка на блок автобусов, после справочной, номера из данных', () => {
    const { container } = render(<FlightBoardView board={FAILED} />);
    const link = screen.getByRole('link', { name: `Автобусы от аэропорта: ${airportBusNumbersLabel()} →` });
    expect(link.getAttribute('href')).toBe('/transfers#airport-buses');
    expect(container.querySelectorAll('a[href="/transfers#airport-buses"]')).toHaveLength(1);
    const info = container.querySelector('.info')!;
    expect(info.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(container.textContent).not.toMatch(/ближайшие рейсы/);
  });
});
