/**
 * Адрес карты можно переслать (#5064).
 *
 * Сторож держит поведение: страница с `?q=авач&kind=volcano&place=…` показывает
 * запрос, фильтр «Вулканы» и карточку места; нажатие фильтра меняет адрес без
 * новой записи истории; каноническая ссылка для поисковика — `/map`.
 * Места, которого нет, карточка чужого места не открывает.
 */
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, act, fireEvent, waitFor } from '@testing-library/react';
import { buildMapAddressSearch, mapAddressFromSearch, mapSharePath } from '@/lib/map/map-address';
import type { MapFocus } from '@/lib/map/map-target';

const seen = vi.hoisted(() => ({
  leaflet: [] as Array<{ center: [number, number]; zoom: number }>,
}));

vi.mock('next/dynamic', () => ({
  default: (loader: () => Promise<unknown>) => {
    const src = String(loader);
    if (src.includes('LeafletMap')) {
      return function LeafletStub(p: { center: [number, number]; zoom: number }) {
        seen.leaflet.push({ center: p.center, zoom: p.zoom });
        return <div data-testid="leaflet" />;
      };
    }
    if (src.includes('PlaceMapSheet')) {
      return function SheetStub(p: { initialData: { title: string } }) {
        return <div data-testid="sheet">{p.initialData.title}</div>;
      };
    }
    return function NoneStub() { return null; };
  },
}));
vi.mock('next/link', () => ({ default: (p: { href: string; children: React.ReactNode }) => <a href={p.href}>{p.children}</a> }));
vi.mock('@/contexts/ThemeContext', () => ({ useTheme: () => ({ isDark: false, toggleTheme: vi.fn() }) }));
vi.mock('@/components/shared/BottomNav', () => ({ default: () => null }));
vi.mock('@/components/shared/EmergencyAction', () => ({ default: () => null, EmergencyMiniAppLine: () => null }));
vi.mock('@/components/shared/AssistantButton', () => ({ AssistantButton: () => null }));
vi.mock('@/components/shared/Logo', () => ({ default: () => null }));
vi.mock('@/hooks/use-mesh', () => ({ useMesh: () => ({ peers: [] }) }));
vi.mock('@/hooks/useGeofence', () => ({ useGeofence: () => ({ breach: null, zonesAgeHours: null }) }));
vi.mock('@/hooks/usePlaceProximity', () => ({ usePlaceProximity: () => ({ nearbyPlace: null, dismiss: vi.fn() }) }));
vi.mock('@/hooks/useMapQuakes', () => ({ useMapQuakes: () => ({ quakes: [], state: 'ready' }), MAP_QUAKE_HOURS: 24 }));
vi.mock('@/lib/offline/db', () => ({ getAllOfflineRoutes: async () => [] }));
vi.mock('@/components/map/MapPlacesIndex', () => ({ MapPlacesIndexSection: () => null }));

const focusMock = vi.hoisted(() => ({ loadMapFocus: vi.fn(), loadMapRouteFocus: vi.fn() }));
vi.mock('@/lib/map/map-focus', () => focusMock);

import MapPage, { metadata as mapMetadata } from '@/app/map/page';

const AVACH: MapFocus = {
  state: 'place',
  place: { id: 'ark-ava', title: 'Вулкан Авачинский', locationType: 'volcano', lat: 53.256, lng: 158.83 },
};

const PLACES = [
  {
    id: 'ark-ava', title: 'Вулкан Авачинский', locationType: 'volcano', lat: 53.256, lng: 158.83,
    description: '', urlSlug: 'vulkan-avachinskij', onRoute: false, placeTours: 2,
  },
  {
    id: 'ark-lake', title: 'Озеро', locationType: 'lake', lat: 53.1, lng: 158.4,
    description: '', urlSlug: 'ozero', onRoute: true, placeTours: 0,
  },
];

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  seen.leaflet.length = 0;
  focusMock.loadMapFocus.mockReset();
  window.history.replaceState(null, '', '/');
});

function online() {
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => true });
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (String(url).includes('/api/routes')) {
      return new Response(JSON.stringify({ success: true, data: PLACES }));
    }
    return new Response(JSON.stringify({ success: true }));
  }));
}

async function open(params: Record<string, string>, focus: MapFocus | null = null) {
  const search = new URLSearchParams(params).toString();
  window.history.replaceState(null, '', search ? `/map?${search}` : '/map');
  focusMock.loadMapFocus.mockResolvedValue(focus ?? { state: 'not_found' });
  online();
  render(await MapPage({ searchParams: Promise.resolve(params) }));
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}

describe('адрес карты', () => {
  it('разбирает ссылку и не принимает битое за выбор', () => {
    expect(mapAddressFromSearch({
      q: 'авач', kind: 'volcano', tours: '1', place: 'vulkan-avachinskij', sheet: 'half', at: '53.1,158.65,10',
    })).toEqual({
      q: 'авач', kind: 'volcano', tours: true, route: false, place: 'vulkan-avachinskij',
      sheet: 'half', at: { lat: 53.1, lng: 158.65, zoom: 10 },
    });
    expect(mapAddressFromSearch({ kind: 'banana', route: 'yes', tours: 'true', sheet: 'tall', at: 'нет', place: '../x' })).toEqual({
      q: '', kind: null, tours: false, route: false, place: null, at: null, sheet: null,
    });
    expect(mapAddressFromSearch({ route: '1', kind: 'volcano' }).route).toBe(false);
    expect(mapAddressFromSearch({ route: '1' }).route).toBe(true);
    expect(mapAddressFromSearch({ q: 'я'.repeat(201) }).q).toBe('');
  });

  it('ссылка «поделиться» без payload мессенджера; чужой show в адресе остаётся', () => {
    const state = { q: 'авач', kind: 'volcano', tours: false, route: false, place: 'vulkan-avachinskij', at: null, sheet: null };
    expect(mapSharePath(state)).toBe('/map?q=%D0%B0%D0%B2%D0%B0%D1%87&kind=volcano&place=vulkan-avachinskij');
    const kept = buildMapAddressSearch(state, '?show=safety&WebAppStartParam=map');
    expect(new URLSearchParams(kept).get('show')).toBe('safety');
    expect(new URLSearchParams(kept).get('WebAppStartParam')).toBe('map');
    expect(mapSharePath(state)).not.toContain('WebAppStartParam');
    expect(mapSharePath({ q: '', kind: null, tours: false, route: false, place: null, at: null, sheet: null })).toBe('/map');
  });

  it('каноническая ссылка для поисковика — /map, без параметров', () => {
    expect(mapMetadata.alternates?.canonical).toBe('/map');
  });

  it('открывает запрос, фильтр «Вулканы» и карточку; фильтр меняет адрес без новой записи истории', async () => {
    await open({ q: 'авач', kind: 'volcano', place: 'vulkan-avachinskij' }, AVACH);
    const fields = screen.getAllByLabelText('Поиск места на карте') as HTMLInputElement[];
    expect(fields.length).toBeGreaterThan(0);
    expect(fields.every((f) => f.value === 'авач')).toBe(true);
    await waitFor(() => {
      expect(screen.getAllByRole('option', { name: /Вулканы/ }).length).toBeGreaterThan(0);
    });
    const selects = screen.getAllByLabelText('Категория мест') as HTMLSelectElement[];
    expect(selects.every((s) => s.value === 'volcano')).toBe(true);
    expect(selects[0].selectedOptions[0]?.textContent).toMatch(/Вулканы/);
    expect(screen.getByTestId('sheet').textContent).toMatch(/Авачинск/);

    const before = window.history.length;
    const push = vi.spyOn(window.history, 'pushState');
    fireEvent.click(screen.getByRole('button', { name: /Все ·/ }));
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(window.history.length).toBe(before);
    expect(push).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe('/map');
    expect(window.location.search).not.toContain('kind=volcano');
    expect(new URLSearchParams(window.location.search).get('q')).toBe('авач');
    push.mockRestore();
  });

  it('«Поделиться» копирует этот адрес', async () => {
    await open({ q: 'авач', kind: 'volcano', place: 'vulkan-avachinskij' }, AVACH);
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    fireEvent.click(screen.getByRole('button', { name: 'Поделиться картой' }));
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(writeText).toHaveBeenCalledTimes(1);
    const shared = new URL(String(writeText.mock.calls[0]?.[0]));
    expect(shared.pathname).toBe('/map');
    expect(shared.searchParams.get('q')).toBe('авач');
    expect(shared.searchParams.get('kind')).toBe('volcano');
    expect(shared.searchParams.get('place')).toBe('vulkan-avachinskij');
    expect(screen.getByText('Ссылка скопирована')).toBeTruthy();
  });

  it('места по ссылке нет — сказано об этом, чужая карточка не открывается', async () => {
    await open({ place: 'slitoe-mesto', q: 'авач' }, { state: 'not_found' });
    expect(screen.getByText(/Места по ссылке на карте нет/)).toBeTruthy();
    expect(screen.queryByTestId('sheet')).toBeNull();
  });

  it('«с турами» включается из адреса; вместе с видом «с маршрутом» не подменяет вид', async () => {
    await open({ kind: 'volcano', tours: '1', route: '1' }, AVACH);
    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: /С турами ·/ }).length).toBeGreaterThan(0);
    });
    const tours = screen.getAllByRole('button', { name: /С турами ·/ }) as HTMLButtonElement[];
    expect(tours.some((b) => b.getAttribute('aria-pressed') === 'true')).toBe(true);
    const routeBtns = screen.getAllByRole('button', { name: /С маршрутом ·/ }) as HTMLButtonElement[];
    expect(routeBtns.every((b) => b.getAttribute('aria-pressed') !== 'true')).toBe(true);
  });

  it('«с маршрутом» включается из адреса, когда вида нет', async () => {
    await open({ route: '1' });
    await waitFor(() => {
      const routeBtns = screen.getAllByRole('button', { name: /С маршрутом ·/ });
      expect(routeBtns.some((b) => b.className.includes('bg-[var(--accent)]'))).toBe(true);
    });
    expect(new URLSearchParams(window.location.search).get('route')).toBe('1');
  });

  it('видимая область и высота списка восстанавливаются из адреса', async () => {
    await open({ at: '53.1,158.65,10', sheet: 'half' });
    await waitFor(() => {
      expect(seen.leaflet.length).toBeGreaterThan(0);
    });
    const last = seen.leaflet.at(-1);
    expect(last?.center).toEqual([53.1, 158.65]);
    expect(last?.zoom).toBe(11);
    expect(screen.getByTestId('mobile-places-sheet').getAttribute('data-size')).toBe('half');
  });
});
