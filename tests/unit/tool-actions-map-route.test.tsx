// @vitest-environment jsdom
/**
 * Полезные действия на карте и в навигаторе (#4946): место открыто на карте,
 * маршрут начат. Рендер настоящих страниц, карта — заглушка.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, act, fireEvent, waitFor } from '@testing-library/react';

const beacon = vi.hoisted(() => vi.fn());
const maps = vi.hoisted(() => [] as Array<Record<string, unknown>>);
vi.mock('@/lib/funnel/beacon', () => ({ funnelBeacon: beacon }));
vi.mock('next/dynamic', () => ({
  default: () => function Stub(props: Record<string, unknown>) { if ('onMarkerClick' in props || 'onPlaceClick' in props) maps.push(props); return null; },
}));
vi.mock('@/components/map/IdleMount', () => ({ IdleMount: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/components/shared/VedarMap', () => ({ default: () => null, VedarZoomButtons: () => null }));
vi.mock('next/image', () => ({ default: (p: { alt: string }) => <span role="img" aria-label={p.alt} /> }));
vi.mock('next/script', () => ({ default: () => null }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/planning',
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock('@/contexts/ThemeContext', () => ({ useTheme: () => ({ isDark: false, toggleTheme: () => {} }) }));
vi.mock('@/hooks/use-mesh', () => ({ useMesh: () => ({ peers: [] }) }));
vi.mock('@/hooks/useGeofence', () => ({
  useGeofence: () => ({ breach: null, zonesAgeHours: null }), useGeofenceZones: () => ({ zones: [], zonesAgeHours: null }), useGeofenceBreach: () => null,
}));
vi.mock('@/hooks/usePlaceProximity', () => ({ usePlaceProximity: () => ({ nearbyPlace: null, dismiss: () => {} }) }));
vi.mock('@/lib/offline/useOfflineRegion', () => ({
  useOfflineRegion: () => ({ status: 'idle', progress: null, regionMeta: null, error: null, download: vi.fn(), remove: vi.fn() }),
}));
vi.mock('@/components/layout/Header', () => ({ Header: () => null, HEADER_NAV: [] }));
vi.mock('@/components/shared/BottomNav', () => ({ default: () => null }));
vi.mock('@/components/shared/EmergencyAction', () => ({ default: () => null, EmergencyAction: () => null }));
vi.mock('@/components/shared/AssistantButton', () => ({ AssistantButton: () => null }));
vi.mock('@/components/safety/SafetyWarnings', async () => ({
  ...(await vi.importActual<object>('@/components/safety/SafetyWarnings')), default: () => null,
}));
vi.mock('@/components/shared/Logo', () => ({ default: () => null }));
vi.mock('@/hooks/useSourceTracker', () => ({ useSourceTracker: () => undefined }));
vi.mock('@/hooks/use-catalog-return', () => ({ useCatalogReturnHref: () => '/routes' }));

const ROUTE = '22222222-2222-4222-8222-222222222222';
const PLACE = { id: 'avacha', title: 'Вулкан Авачинский', locationType: 'volcano', activityType: null, lat: 53.25, lng: 158.83, description: '', onRoute: null, urlSlug: 'avacha' };
const steps = (name: string) => beacon.mock.calls.filter((c) => c[0] === name);

beforeEach(() => {
  beacon.mockReset();
  maps.length = 0;
  localStorage.clear();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    const u = String(input);
    const json = (b: unknown) => new Response(JSON.stringify(b));
    if (u.endsWith('/verdict')) return new Response('', { status: 500 });
    if (u.startsWith('/api/routes/search')) return json({ routes: [] });
    if (u.startsWith(`/api/routes/${ROUTE}`)) {
      return json({ success: true, data: {
        id: ROUTE, title: 'Спокойный водопад', offers: [], photos: [], track: [[52.5, 158.1], [52.51, 158.12], [52.53, 158.19]], geometrySource: 'visitkamchatka',
        passport: { grade: 'surveyed' }, navigability: { verdict: 'orientation_only', canLead: false, reasons: [] }, waypoints: [],
      } });
    }
    if (u.includes('kind=place')) return json({ success: true, data: [PLACE] });
    if (u.startsWith('/api/routes')) return json({ success: true, data: [{ id: ROUTE, title: 'Спокойный водопад', distanceKm: 4, difficulty: 'easy', lineGrade: 'surveyed' }] });
    return json({ success: true, data: { hasAlert: false, activeCount: 0, alerts: [] }, zones: [] });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); window.history.replaceState(null, '', '/'); });

describe('карта', () => {
  it('страница открыта — шага нет; открыта карточка места — один шаг с id места', async () => {
    window.history.replaceState(null, '', '/map');
    const { default: MapPageClient } = await import('@/app/map/_MapPageClient');
    render(<MapPageClient mapPackBaseUrl={null} />);
    await waitFor(() => expect(maps.length).toBeGreaterThan(0));
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(steps('tool_map_place')).toEqual([]);
    const open = maps[maps.length - 1]!.onMarkerClick as (id: string) => void;
    act(() => open('avacha'));
    expect(steps('tool_map_place')).toEqual([['tool_map_place', 'avacha']]);
  }, 20_000);
});

describe('навигатор', () => {
  const openPlanning = async (query: string) => {
    window.history.replaceState(null, '', `/planning?mode=trail${query}`);
    const { PlanningClient } = await import('@/app/planning/_PlanningClient');
    render(<PlanningClient />);
  };

  it('маршрут выбран в предпросмотре — один шаг; просмотр строки — ещё не начало', async () => {
    await openPlanning('');
    fireEvent.click(await screen.findByRole('button', { name: /^Спокойный водопад/ }, { timeout: 10_000 }));
    const start = await screen.findByRole('button', { name: 'Открыть ориентирование' }, { timeout: 10_000 });
    expect(steps('tool_route_start')).toEqual([]);
    fireEvent.click(start);
    expect(steps('tool_route_start')).toEqual([['tool_route_start', ROUTE]]);
  }, 30_000);

  it('маршрут назначен ссылкой — шаг; испорченная ссылка — нет', async () => {
    await openPlanning(`&route=${ROUTE}`);
    await waitFor(() => expect(steps('tool_route_start').length).toBeGreaterThan(0));
    expect(steps('tool_route_start')[0]).toEqual(['tool_route_start', ROUTE]);
    cleanup();
    beacon.mockReset();
    await openPlanning('&route=что-то');
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(steps('tool_route_start')).toEqual([]);
  }, 30_000);

  it('карточка маршрута: «Начать навигацию»', async () => {
    const { default: RouteDetailClient } = await import('@/app/routes/[id]/_RouteDetailClient');
    const route = {
      id: ROUTE, category: 'trekking', locationType: null, activityType: 'hiking', title: 'Спокойный водопад', description: 'Описание.',
      lat: 52.5, lng: 158.1, photos: [], offers: [], waypoints: [], waypointPhotos: null,
      geometry: { type: 'LineString', coordinates: [[158.1, 52.5], [158.12, 52.51], [158.19, 52.53]] },
      track: [[52.5, 158.1], [52.51, 158.12], [52.53, 158.19]],
    };
    render(<RouteDetailClient id={ROUTE} initialRoute={route as never} initialRelated={[]} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Начать навигацию' }));
    expect(steps('tool_route_start')).toEqual([['tool_route_start', ROUTE]]);
  }, 20_000);
});
