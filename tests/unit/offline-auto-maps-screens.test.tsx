// @vitest-environment jsdom
/**
 * Карта легла или не легла сама — что видят открытые экраны (#5022, замечания к #5086).
 *
 * Держит рендером: причина, по которой карта не сохранилась, видна на «На маршруте»,
 * куда человек ушёл по «Начать навигацию»; чек-лист подготовки узнаёт о карте без
 * перезагрузки; идущая закачка кнопкой на карточке не подменяется чужим итогом.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const h = vi.hoisted(() => ({ finish: (_: unknown) => {} }));
vi.mock('next/image', () => ({ default: (p: { alt: string }) => <span role="img" aria-label={p.alt} /> }));
vi.mock('next/dynamic', () => ({ default: () => () => null }));
vi.mock('@/lib/offline/useOfflineRegion', () => ({
  useOfflineRegion: () => ({ status: 'idle', progress: null, regionMeta: null, error: null, download: vi.fn(), remove: vi.fn() }),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => window.location.pathname,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock('@/lib/offline/route-map-save', async (actual) => ({
  ...await actual<typeof import('@/lib/offline/route-map-save')>(),
  planRouteMap: vi.fn(async () => ({ ok: true, plan: {} })),
  saveRouteMap: vi.fn(() => new Promise((r) => { h.finish = r; })),
}));

import RouteDetailClient, { type RouteDetail } from '@/app/routes/[id]/_RouteDetailClient';
import { PlanningClient } from '@/app/planning/_PlanningClient';
import { AUTO_MAPS_KEY, autoSaveRouteMap, SAVED_MAP_EVENT } from '@/lib/offline/auto-maps';
import { savedMapKey } from '@/lib/offline/saved-map';

const ID = 'e265d0f0-8187-4d7a-b0e4-fe9be5a2d9e0';
const REC = JSON.stringify({ at: 1, tiles: 1, mb: 5, zooms: [], sampleUrls: ['/map-packs/a.places.geojson'], failedFiles: 0, persisted: true });
const landed = () => act(async () => {
  localStorage.setItem(savedMapKey(ID), REC);
  window.dispatchEvent(new CustomEvent(SAVED_MAP_EVENT, { detail: ID }));
});

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
  vi.stubGlobal('caches', { match: async () => new Response('x'), open: async () => ({ match: async () => new Response('x') }) });
  const Real = Request;
  vi.stubGlobal('Request', class extends Real { constructor(u: string) { super(new URL(u, location.origin)); } });
  localStorage.setItem('active_trail_route_id', ID);
});
afterEach(() => {
  cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); localStorage.clear();
  Reflect.deleteProperty(navigator, 'connection'); window.history.replaceState(null, '', '/');
});

describe('экраны узнают о карте', () => {
  it('«На маршруте»: причина, по которой карта сама не легла', { timeout: 30_000 }, async () => {
    localStorage.setItem(AUTO_MAPS_KEY, 'on');
    localStorage.setItem(`trail_route_wps_v2_${ID}`, JSON.stringify({ title: 'Скалы Три Брата', waypoints: [{ lat: 52.89, lng: 158.69, name: 'Скалы Три Брата' }] }));
    Object.defineProperty(navigator, 'connection', { configurable: true, value: { type: 'cellular' } });
    await autoSaveRouteMap(ID, []);
    window.history.replaceState(null, '', '/planning?mode=trail');
    render(<PlanningClient mapPackBaseUrl="/" />);
    expect((await screen.findAllByText(/Мобильная связь — карту сами не качаем/, undefined, { timeout: 10_000 })).length).toBeGreaterThan(0);
    await landed();
    await waitFor(() => expect(screen.queryByText(/Мобильная связь — карту сами не качаем/)).toBeNull());
  });

  it('чек-лист подготовки: карта легла — пункт отмечен без перезагрузки', { timeout: 30_000 }, async () => {
    window.history.replaceState(null, '', '/planning');
    render(<PlanningClient mapPackBaseUrl="/" />);
    const done = () => Number(/Выполнено (\d+) из/.exec(document.body.textContent ?? '')?.[1]);
    await waitFor(() => expect(done()).toBeGreaterThanOrEqual(0), { timeout: 10_000 });
    const before = done();
    await landed();
    await waitFor(() => expect(done()).toBe(before + 1));
  });

  it('карточка: закачка кнопкой не подменяется, а после неё виден итог карты, которая легла сама', async () => {
    const route = { id: ID, category: 'trekking', title: 'Скалы Три Брата', description: 'Текст.', lat: 52.89, lng: 158.69, photos: [], offers: [], waypoints: [{ id: 'a', name: 'Старт', lat: 53.1, lng: 157.5 }, { id: 'b', name: 'Финиш', lat: 53.2, lng: 157.5 }] } as unknown as RouteDetail;
    render(<RouteDetailClient id={ID} initialRoute={route} initialRelated={[]} mapPackBaseUrl="/" />);
    const fail = () => act(async () => h.finish({ ok: false, error: 'Не хватило места' }));
    fireEvent.click(screen.getByRole('button', { name: 'Скачать для похода' }));
    await screen.findByText(/^Карта 0\/0/);
    await fail();
    expect(screen.getByText('Не хватило места')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    await screen.findByText(/^Карта 0\/0/);
    await landed();
    expect(screen.queryByText('Готово к офлайн')).toBeNull();
    await fail();
    expect(await screen.findByText('Готово к офлайн')).toBeTruthy();
    expect(screen.queryByText('Не хватило места')).toBeNull();
  });
});
