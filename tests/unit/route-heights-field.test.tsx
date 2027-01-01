// @vitest-environment jsdom
/**
 * Высоты всего пути на экране «На маршруте» (01.01.2027).
 *
 * Держит: остаток считается от человека до конца линии; место на графике не
 * называется, когда оно неизвестно — человек в стороне или путь проходит здесь
 * дважды; без сети высоты берутся из сохранённого пакета.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { RouteHeights } from '@/components/field/RouteHeights';
import { placeOnTrack } from '@/lib/routes/relief';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/planning', useSearchParams: () => new URLSearchParams('mode=trail'), useParams: () => ({}),
}));
vi.mock('@/lib/offline/useOfflineRegion', () => ({
  useOfflineRegion: () => ({ status: 'idle', progress: null, regionMeta: null, error: null, download: vi.fn(), remove: vi.fn() }),
}));
vi.mock('next/dynamic', () => ({ default: () => () => null }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: null, isLoading: false, isAuthenticated: false }) }));

const LNG = 158.6;
/** Линия на север: 0,01° широты — 1112 м. */
const LINE: Array<[number, number]> = [[53.0, LNG], [53.01, LNG], [53.02, LNG]];
const DM = [0, 1112, 2224];
/** Вверх на 300 м до середины, затем вниз на 100. */
const RELIEF = {
  ascentM: 300, descentM: 100, source: null,
  points: Array.from({ length: 21 }, (_, i) => ({ dM: Math.round(i * 111.2), zM: i <= 10 ? 500 + i * 30 : 800 - (i - 10) * 10 })),
};
const text = () => document.querySelector('[data-field-route-heights]')?.textContent ?? '';

afterEach(cleanup);

describe('где человек на профиле', () => {
  it('на линии — метры от начала в шкале профиля', () => {
    const p = placeOnTrack(LINE, DM, { lat: 53.005, lng: LNG });
    expect(p?.kind).toBe('at');
    expect(p?.kind === 'at' && Math.round(p.dM)).toBe(556);
  });
  it('путь туда и обратно — место не определить, кроме дальнего конца', () => {
    const back: Array<[number, number]> = [[53.0, LNG], [53.01, LNG], [53.02, LNG], [53.01, LNG], [53.0, LNG]];
    const dm = [0, 1112, 2224, 3336, 4448];
    expect(placeOnTrack(back, dm, { lat: 53.005, lng: LNG })).toEqual({ kind: 'ambiguous' });
    expect(placeOnTrack(back, dm, { lat: 53.02, lng: LNG })?.kind).toBe('at');
  });
  it('шкала не от этой линии — ответа нет', () => {
    expect(placeOnTrack(LINE, [0, 1112], { lat: 53.005, lng: LNG })).toBeNull();
  });
});

describe('блок высот', () => {
  it('место известно — отметка и остаток от человека до конца', () => {
    render(<RouteHeights relief={RELIEF} place={{ kind: 'at', dM: 556 }} />);
    expect(text()).toContain('Весь путь↑ 300 м · ↓ 100 м');
    expect(text()).toContain('От вас до конца линии↑ 150 м · ↓ 100 м');
    expect(document.querySelector<HTMLElement>('[data-relief-here]')?.style.left).toBe('25%');
    expect(screen.getByRole('img').getAttribute('aria-label')).toMatch(/Вы на 0\.6 км, высота около 650 м/);
  });
  it('место неизвестно — ни отметки, ни остатка, причина словами', () => {
    const { rerender } = render(<RouteHeights relief={RELIEF} place={null} />);
    expect(text()).toContain('появится, когда вы будете на линии');
    expect(text()).not.toContain('От вас до конца');
    expect(document.querySelector('[data-relief-here]')).toBeNull();
    rerender(<RouteHeights relief={RELIEF} place={{ kind: 'ambiguous' }} />);
    expect(text()).toContain('Путь проходит здесь дважды');
    expect(document.querySelector('[data-relief-here]')).toBeNull();
  });
  it('высот нет — блока нет', () => {
    const { container } = render(<RouteHeights relief={{ ...RELIEF, points: [] }} place={null} />);
    expect(container.innerHTML).toBe('');
  });
});

const ROUTE = '66666666-6666-4666-8666-666666666666';
describe('экран «На маршруте»', () => {
  let emit: (lat: number, offM?: number, accuracy?: number) => void = () => undefined;
  async function open(fetcher: () => Promise<Response>) {
    vi.resetModules();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    localStorage.setItem('active_trail_route_id', ROUTE);
    localStorage.setItem('field_sheet_open_v1', '1');
    vi.stubGlobal('fetch', vi.fn(async (u: string) => (String(u) === `/api/routes/${ROUTE}` ? fetcher() : new Response('{}', { status: 404 }))));
    Object.defineProperty(navigator, 'geolocation', { configurable: true, value: {
      getCurrentPosition: () => undefined,
      watchPosition: (ok: (p: unknown) => void) => {
        emit = (lat, offM = 0, accuracy = 8) => ok({ timestamp: Date.now(), coords: { latitude: lat, longitude: LNG + offM / 67_000, accuracy, altitude: null, altitudeAccuracy: null, heading: null, speed: null } });
        return 1;
      },
      clearWatch: () => undefined,
    } });
    const { PlanningClient } = await import('@/app/planning/_PlanningClient');
    render(<PlanningClient />);
    await screen.findAllByText('Тропа', {}, { timeout: 10_000 });
  }
  const at = async (lat: number, offM = 0, accuracy = 8) => { await act(async () => { emit(lat, offM, accuracy); await vi.advanceTimersByTimeAsync(3000); }); };
  const online = async (reliable = true, waypoints = [{ lat: 53.02, lng: LNG, position: 1, placeName: 'Вершина', linkKind: 'waypoint' }]) => new Response(JSON.stringify({ success: true, data: {
    title: 'Тропа', track: LINE, track_dm: DM, geometrySource: 'osm',
    relief: { reliable, ascentM: 300, descentM: 100, points: RELIEF.points, elevationSource: null },
    waypoints,
  } }));

  beforeEach(() => { localStorage.clear(); window.history.replaceState(null, '', '/planning?mode=trail'); });
  afterEach(() => {
    cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.doUnmock('@/lib/offline/field-pack');
    Reflect.deleteProperty(navigator, 'geolocation'); window.history.replaceState(null, '', '/');
  });

  it('на линии — остаток от человека, второго такого же графика нет; в стороне — без отметки', { timeout: 30_000 }, async () => {
    await open(() => online());
    await at(53.005);
    expect(text()).toContain('От вас до конца линии↑ 150 м · ↓ 100 м');
    expect(screen.queryByText(/Профиль впереди/)).toBeNull();
    await at(53.005, 900);
    expect(text()).toContain('Весь путь↑ 300 м');
    expect(text()).not.toContain('От вас до конца');
  });

  it('грубый GPS после точного — отметки нет, хотя «на линии» ещё помнится', { timeout: 30_000 }, async () => {
    await open(() => online());
    await at(53.005);
    expect(text()).toContain('От вас до конца');
    await at(53.012, 0, 120);
    expect(text()).not.toContain('От вас до конца');
    expect(document.querySelector('[data-relief-here]')).toBeNull();
  });

  it('следующая точка у конца линии, но не последняя — подъём до неё остаётся', { timeout: 30_000 }, async () => {
    await open(() => online(true, [
      { lat: 53.019, lng: LNG, position: 1, placeName: 'Вершина', linkKind: 'waypoint' },
      { lat: 53.02, lng: LNG, position: 2, placeName: 'Озеро', linkKind: 'waypoint' },
    ]));
    await at(53.005);
    expect(text()).toContain('От вас до конца');
    expect(screen.queryByText(/Профиль впереди/)).not.toBeNull();
  });

  it('высоты недостоверны — ни профиля, ни блока; нижняя схема названа схемой', { timeout: 30_000 }, async () => {
    await open(() => online(false));
    await at(53.005);
    expect(document.querySelector('[data-field-route-heights]')).toBeNull();
    expect(screen.queryByText(/Профиль/)).toBeNull();
    expect(screen.getByText('Трек маршрута, вид сверху')).toBeTruthy();
  });

  it('без сети высоты — из сохранённого пакета', { timeout: 30_000 }, async () => {
    vi.doMock('@/lib/offline/field-pack', async (load) => ({
      ...(await load<typeof import('@/lib/offline/field-pack')>()),
      loadFieldPack: async () => ({
        routeId: ROUTE, routeVersion: 1, title: 'Тропа', createdAt: 1, updatedAt: 1,
        route: { track: LINE, trackDm: DM, geometrySource: 'osm', relief: { reliable: true, ...RELIEF } },
        waypoints: [{ lat: 53.02, lng: LNG, name: 'Вершина' }], tiles: null, safety: null, storage: { persistent: false },
      }),
    }));
    await open(async () => { throw new TypeError('нет сети'); });
    await at(53.005);
    expect(text()).toContain('От вас до конца линии↑ 150 м · ↓ 100 м');
  });
});
