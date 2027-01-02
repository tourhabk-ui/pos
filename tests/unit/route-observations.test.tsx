/**
 * Наблюдения туристов на странице маршрута (#5040, часть 1): три исхода
 * блока, разбор ответа API и правило «не смогли ≠ нет».
 *
 * Отбор по модерации, окну и расстоянию судит настоящий PostgreSQL —
 * tests/integration/route-observations.pg.test.ts.
 */
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import {
  daysAgoWords,
  loadRouteObservations,
  observationsFrom,
  OBSERVATION_LIMIT,
  OBSERVATION_RADIUS_KM,
  OBSERVATION_WINDOW_DAYS,
} from '@/lib/routes/route-observations';
import { RouteObservations, RouteObservationsView } from '@/components/routes/RouteObservations';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const ford = { id: 'a', type: 'trail', typeLabel: 'Состояние тропы', text: 'Брод через Сухую речку по колено', daysAgo: 3, km: 1.2 };

describe('блок на странице маршрута', () => {
  it('наблюдение видно с отметкой, датой, расстоянием и пометкой «со слов туриста»', () => {
    render(<RouteObservationsView data={{ state: 'ok', items: [ford] }} />);
    expect(screen.getByText('Брод через Сухую речку по колено')).toBeTruthy();
    expect(screen.getByText('Состояние тропы')).toBeTruthy();
    expect(screen.getByText(/3 дня назад/)).toBeTruthy();
    expect(screen.getByText(/1,2 км от точки маршрута/)).toBeTruthy();
    expect(screen.getByText(/Со слов туриста, не проверено/)).toBeTruthy();
    expect(screen.getByText(new RegExp(`в пределах ${OBSERVATION_RADIUS_KM} км`))).toBeTruthy();
  });

  it('отметка без описания: название один раз, текст не повторяется', () => {
    render(<RouteObservationsView data={{ state: 'ok', items: [{ ...ford, id: 'k', type: 'ford_knee', typeLabel: 'Брод: по колено', text: 'Брод: по колено' }] }} />);
    expect(screen.getAllByText(/Брод: по колено/)).toHaveLength(1);
  });

  it('нет наблюдений — строка «за 2 недели нет», а не пустота', () => {
    render(<RouteObservationsView data={{ state: 'ok', items: [] }} />);
    expect(screen.getByTestId('route-observations-empty').textContent).toBe('За 2 недели наблюдений рядом с маршрутом нет.');
  });

  it('не смогли проверить — «не проверено», и это не строка «наблюдений нет»', () => {
    render(<RouteObservationsView data={{ state: 'unknown', reason: 'db' }} />);
    expect(screen.getByTestId('route-observations-unknown').textContent).toMatch(/не проверены: не удалось прочитать/);
    expect(screen.queryByTestId('route-observations-empty')).toBeNull();
    cleanup();
    render(<RouteObservationsView data={{ state: 'unknown', reason: 'no_points' }} />);
    expect(screen.getByText(/у маршрута нет координат/)).toBeTruthy();
    cleanup();
    render(<RouteObservationsView data={{ state: 'network' }} />);
    expect(screen.getByText(/не проверены: нет связи/)).toBeTruthy();
  });

  it('грузит наблюдения по id маршрута', async () => {
    const fetchMock = vi.fn((_url: string) => Promise.resolve(new Response(JSON.stringify({ state: 'ok', items: [ford] }))));
    vi.stubGlobal('fetch', fetchMock);
    render(<RouteObservations routeId="11111111-1111-1111-1111-111111111111" />);
    expect(await screen.findByText('Брод через Сухую речку по колено')).toBeTruthy();
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/routes/11111111-1111-1111-1111-111111111111/observations');
  });

  it('переход на другой маршрут: прежние наблюдения не видны, пока идёт новый запрос', async () => {
    let release: (r: Response) => void = () => undefined;
    const fetchMock = vi.fn((url: string) => url.includes('/r1/')
      ? Promise.resolve(new Response(JSON.stringify({ state: 'ok', items: [ford] })))
      : new Promise<Response>((res) => { release = res; }));
    vi.stubGlobal('fetch', fetchMock);
    const { rerender } = render(<RouteObservations routeId="r1" />);
    expect(await screen.findByText('Брод через Сухую речку по колено')).toBeTruthy();
    rerender(<RouteObservations routeId="r2" />);
    expect(screen.queryByText('Брод через Сухую речку по колено')).toBeNull();
    release(new Response(JSON.stringify({ state: 'ok', items: [] })));
    expect(await screen.findByTestId('route-observations-empty')).toBeTruthy();
  });

  it('сеть упала — «нет связи», ответ чужой формы — «не удалось прочитать»', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('offline'))));
    render(<RouteObservations routeId="r1" />);
    expect(await screen.findByText(/нет связи/)).toBeTruthy();
    cleanup();
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(JSON.stringify({ state: 'ok', items: [{ id: 1 }] })))));
    render(<RouteObservations routeId="r1" />);
    expect(await screen.findByText(/не удалось прочитать/)).toBeTruthy();
  });
});

describe('разбор ответа', () => {
  it('чужая форма — null, а не пустой список', () => {
    expect(observationsFrom(null)).toBeNull();
    expect(observationsFrom({ state: 'ok' })).toBeNull();
    expect(observationsFrom({ state: 'ok', items: [{ ...ford, km: '1' }] })).toBeNull();
    expect(observationsFrom({ state: 'ok', items: [] })).toEqual({ state: 'ok', items: [] });
    expect(observationsFrom({ state: 'unknown', reason: 'no_points' })).toEqual({ state: 'unknown', reason: 'no_points' });
    expect(observationsFrom({ state: 'unknown', reason: 'что-то' })).toEqual({ state: 'unknown', reason: 'db' });
  });

  it('давность словами', () => {
    expect(daysAgoWords(0)).toBe('сегодня');
    expect(daysAgoWords(1)).toBe('вчера');
    expect(daysAgoWords(2)).toBe('2 дня назад');
    expect(daysAgoWords(5)).toBe('5 дней назад');
    expect(daysAgoWords(11)).toBe('11 дней назад');
  });
});

describe('чтение', () => {
  it('нет опорных точек — «не проверено», базу не спрашиваем', async () => {
    const q = vi.fn();
    expect(await loadRouteObservations([], q as never)).toEqual({ state: 'unknown', reason: 'no_points' });
    expect(q).not.toHaveBeenCalled();
  });

  it('база отказала — «не проверено», отказ в лог с кодом', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const q = vi.fn(() => Promise.reject(Object.assign(new Error('нет таблицы'), { code: '42P01' })));
    expect(await loadRouteObservations([{ lat: 53, lng: 158 }], q as never)).toEqual({ state: 'unknown', reason: 'db' });
    expect(JSON.stringify(err.mock.calls)).toContain('42P01');
  });

  it('передаёт в запрос окно, радиус и предел; неизвестный тип — «Наблюдение»', async () => {
    const q = vi.fn((_sql: string, _params: unknown[]) => Promise.resolve({ rows: [{ id: 'x', report_type: 'новый', text: 'т', days_ago: 2, km: 0.5 }] }));
    const r = await loadRouteObservations([{ lat: 53, lng: 158 }], q as never);
    expect(r).toEqual({ state: 'ok', items: [{ id: 'x', type: 'новый', typeLabel: 'Наблюдение', text: 'т', daysAgo: 2, km: 0.5 }] });
    expect(q.mock.calls[0]?.[1]).toEqual([[53], [158], OBSERVATION_WINDOW_DAYS, OBSERVATION_RADIUS_KM, OBSERVATION_LIMIT]);
  });
});
