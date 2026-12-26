// @vitest-environment jsdom
/**
 * /map v2, PR 2 — кластеризация и 4 фикса по живой проверке PR 1 (#4647).
 * Сторожа судят поведение: рендер настоящего MapPageClient (карты — заглушки,
 * запоминающие пропы), рендер полосы безопасности и вызов функций кластеров.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, act, fireEvent, waitFor } from '@testing-library/react';

const h = vi.hoisted(() => ({
  leaflet: [] as Array<Record<string, unknown>>,
  vedar: [] as Array<Record<string, unknown>>,
}));

vi.mock('next/dynamic', () => ({
  default: () => function DynamicStub(props: Record<string, unknown>) {
    if ('markers' in props && 'locationPriority' in props) h.leaflet.push(props);
    else if ('placesVisible' in props) h.vedar.push(props);
    return null;
  },
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) =>
    React.createElement('a', { href, ...rest }, children),
}));
vi.mock('@/contexts/ThemeContext', () => ({ useTheme: () => ({ isDark: false, toggleTheme: () => {} }) }));
vi.mock('@/hooks/useMapQuakes', () => ({ MAP_QUAKE_HOURS: 24, useMapQuakes: () => ({ quakes: [], state: 'ok' }) }));
vi.mock('@/hooks/use-mesh', () => ({ useMesh: () => ({ peers: [] }) }));
vi.mock('@/hooks/useGeofence', () => ({ useGeofence: () => ({ breach: null, zonesAgeHours: null }) }));
vi.mock('@/hooks/usePlaceProximity', () => ({ usePlaceProximity: () => ({ nearbyPlace: null, dismiss: () => {} }) }));
vi.mock('@/lib/offline/db', () => ({ getAllOfflineRoutes: async () => [] }));
vi.mock('@/components/shared/BottomNav', () => ({ default: () => null }));
vi.mock('@/components/shared/EmergencyAction', () => ({ default: () => null }));
vi.mock('@/components/shared/AssistantButton', () => ({ AssistantButton: () => null }));
vi.mock('@/components/shared/Logo', () => ({ default: () => null }));
vi.mock('@/components/safety/GeofenceAlert', () => ({ GeofenceAlert: () => null }));
vi.mock('@/components/safety/SafetyReportPrompt', () => ({ SafetyReportPrompt: () => null }));

import MapPageClient from '@/app/map/_MapPageClient';
import { MapSafetyStrip } from '@/components/map/MapSafetyStrip';
import {
  PLACE_CLUSTER_MAX_ZOOM,
  PLACE_CLUSTER_SPLIT_ZOOM,
  filterPlaceCollection,
  placeClusterLayers,
  type PlaceCollection,
} from '@/lib/map/place-clusters';

const PLACES = [
  { id: 'p1', title: 'Авачинский вулкан', locationType: 'volcano', activityType: null, lat: 53.25, lng: 158.83, description: 'x', onRoute: true, urlSlug: 'avachinskiy' },
  { id: 'p2', title: 'Курильское озеро', locationType: 'lake', activityType: null, lat: 51.45, lng: 157.1, description: 'x', onRoute: false, urlSlug: 'kurilskoe' },
  { id: 'p3', title: 'Памятник Берингу', locationType: 'monument', activityType: null, lat: 53.0, lng: 158.6, description: 'x', onRoute: false, urlSlug: 'bering' },
];

beforeEach(() => {
  h.leaflet = [];
  h.vedar = [];
  localStorage.clear();
  vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => true);
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (String(url).includes('/api/routes')) {
      return { ok: true, status: 200, json: async () => ({ success: true, data: PLACES }) } as Response;
    }
    return { ok: true, status: 200, json: async () => ({ success: true, data: { hasAlert: false, activeCount: 0, alerts: [] }, zones: [] }) } as Response;
  }));
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function showMap(children?: React.ReactNode, packBase: string | null = null) {
  render(
    <MapPageClient mapPackBaseUrl={packBase}>
      {children}
    </MapPageClient>,
  );
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}

describe('фикс 1: шапка с «SOS · 112» закреплена и над списком мест', () => {
  it('указатель мест лежит внутри контейнера карты, а шапка и полоса безопасности — в закреплённом блоке', async () => {
    await showMap(<section data-testid="places-index-stub">Места на карте Камчатки</section>);
    const index = screen.getByTestId('places-index-stub');
    const pinned = screen.getByTestId('map-pinned-top');
    expect(pinned.className).toContain('sticky');
    expect(pinned.className).toContain('top-0');
    const header = pinned.querySelector('header');
    expect(header).toBeTruthy();
    expect(pinned.querySelector('[data-testid="map-safety-strip"]')).toBeTruthy();
    // Общий контейнер шапки и списка: липкий блок держится, пока виден список.
    const outer = pinned.parentElement as HTMLElement;
    expect(outer.contains(index)).toBe(true);
  });
});

describe('фикс 2: по умолчанию «Все»', () => {
  it('список на старте показывает все места, «Фильтры» без счётчика', async () => {
    await showMap();
    await waitFor(() => expect(screen.getByTestId('mobile-list-pill').textContent).toContain('Список · 3'));
    expect(screen.getByTestId('mobile-filters-toggle').textContent).toContain('Фильтры');
    expect(screen.getByTestId('mobile-filters-toggle').textContent).not.toContain('(');
    fireEvent.click(screen.getByTestId('mobile-filters-toggle'));
    const panel = screen.getByTestId('mobile-filters-panel');
    const all = Array.from(panel.querySelectorAll('button')).find((b) => (b.textContent ?? '').startsWith('Все'));
    const onRoute = Array.from(panel.querySelectorAll('button')).find((b) => (b.textContent ?? '').startsWith('С маршрутом'));
    expect(all?.className).toContain('bg-[var(--accent)]');
    expect(onRoute?.className).not.toContain('bg-[var(--accent)]');
  });

  it('«С маршрутом» по-прежнему включается вручную', async () => {
    await showMap();
    await waitFor(() => expect(screen.getByTestId('mobile-list-pill').textContent).toContain('Список · 3'));
    fireEvent.click(screen.getByTestId('mobile-filters-toggle'));
    const panel = screen.getByTestId('mobile-filters-panel');
    const onRoute = Array.from(panel.querySelectorAll('button')).find((b) => (b.textContent ?? '').startsWith('С маршрутом')) as HTMLElement;
    fireEvent.click(onRoute);
    await waitFor(() => expect(screen.getByTestId('mobile-list-pill').textContent).toContain('Список · 1'));
  });
});

describe('фикс 4: мелочи 390 px и высота шапки', () => {
  it('короткий placeholder поиска и чип «С маршрутом» без обрезки', async () => {
    await showMap();
    const input = screen.getAllByLabelText('Поиск места на карте').find((el) => el.getAttribute('placeholder') === 'Поиск места или вулкана');
    expect(input).toBeTruthy();
    expect(input?.getAttribute('placeholder')).toBe('Поиск места или вулкана');
    fireEvent.click(screen.getByTestId('mobile-filters-toggle'));
    const panel = screen.getByTestId('mobile-filters-panel');
    const onRoute = Array.from(panel.querySelectorAll('button')).find((b) => (b.textContent ?? '').startsWith('С маршрутом')) as HTMLElement;
    expect(onRoute.className).not.toContain('truncate');
  });

  it('ссылки внизу мобильной шторки — тап-зона не ниже 44 px', async () => {
    await showMap();
    fireEvent.click(screen.getByTestId('mobile-list-pill'));
    const sheet = screen.getByTestId('mobile-places-sheet');
    const links = Array.from(sheet.querySelectorAll('a')).filter((a) => !(a.getAttribute('href') ?? '').startsWith('/places/'));
    expect(links.length).toBe(2);
    for (const a of links) expect(a.className).toContain('min-h-[44px]');
  });

  it('высота каркаса карты считает шапку 68 px, а не 64 px', async () => {
    await showMap();
    const shell = screen.getByTestId('map-v2-shell');
    expect(shell.style.height).toContain('68px');
    expect(shell.style.height).not.toContain('--header-h');
  });
});

describe('фикс 4: сводка МЧС закрывается по Escape', () => {
  it('Escape закрывает раскрытую сводку', async () => {
    render(<MapSafetyStrip />);
    const toggle = screen.getByTestId('mchs-summary-toggle');
    fireEvent.click(toggle);
    expect(screen.getByTestId('mchs-summary-dropdown')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('mchs-summary-dropdown')).toBeNull());
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
  });
});

describe('кластеризация мест', () => {
  const data: PlaceCollection = {
    type: 'FeatureCollection',
    features: [
      { type: 'Feature', geometry: { type: 'Point', coordinates: [158.8, 53.2] }, properties: { id: 'a', kind: 'volcano', on_route: true } },
      { type: 'Feature', geometry: { type: 'Point', coordinates: [157.1, 51.4] }, properties: { id: 'b', kind: 'lake', on_route: false } },
      { type: 'Feature', geometry: { type: 'Point', coordinates: [158.6, 53.0] }, properties: { id: 'c', kind: 'monument' } },
    ],
  };

  it('кластеры до зума 7 включительно, с 8 — отдельные маркеры', () => {
    expect(PLACE_CLUSTER_MAX_ZOOM).toBe(7);
    expect(PLACE_CLUSTER_SPLIT_ZOOM).toBe(8);
    for (const layer of placeClusterLayers('Noto Sans Regular')) {
      expect(layer.maxzoom).toBe(8);
    }
  });

  it('кластер в палитре «Океан»: фон #0B6478, белая обводка 2 px, без красного', () => {
    const layers = placeClusterLayers('Noto Sans Regular');
    const circle = layers.find((l) => l.id === 'vedar-cluster-circles') as { paint: Record<string, unknown> };
    expect(circle.paint['circle-color']).toBe('#0B6478');
    expect(circle.paint['circle-stroke-color']).toBe('#FFFFFF');
    expect(circle.paint['circle-stroke-width']).toBe(2);
    const clusterOnly = layers.filter((l) => l.id !== 'vedar-cluster-dots');
    expect(JSON.stringify(clusterOnly).toLowerCase()).not.toMatch(/#dc2626|#ef4444|#b91c1c|red/);
    const count = layers.find((l) => l.id === 'vedar-cluster-counts');
    expect(count).toBeTruthy();
  });

  it('кластеры считают только места текущего фильтра', () => {
    expect(filterPlaceCollection(data, null).features).toHaveLength(3);
    expect(filterPlaceCollection(data, 'on_route').features.map((f) => f.properties?.id)).toEqual(['a']);
    expect(filterPlaceCollection(data, 'lake').features.map((f) => f.properties?.id)).toEqual(['b']);
  });

  it('запасная Leaflet-карта /map получает кластеры «Океан»', async () => {
    await showMap();
    await waitFor(() => expect(h.leaflet.length).toBeGreaterThan(0));
    expect(h.leaflet.at(-1)?.clusterVariant).toBe('ocean');
  });
});
