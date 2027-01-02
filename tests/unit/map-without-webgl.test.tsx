// @vitest-environment jsdom
/**
 * Своя карта не поднялась (31.12, #4916). На устройстве без WebGL2 вместо
 * карты был серый прямоугольник со строкой «Карта не загрузилась.», хотя
 * запасная карта в коде лежала рядом.
 *
 * Держит рендером: своя карта называет причину и сообщает о ней экрану;
 * /map и «На маршруте» ставят запасную карту, /map говорит, чего на ней нет.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const h = vi.hoisted(() => ({ reason: null as 'webgl' | 'error' | null, ctorError: 'GPU', centerOn: vi.fn(), late: false, giveHandle: () => {}, fail: () => {}, tiles: (_missing: boolean) => {} }));

vi.mock('maplibre-gl', () => ({
  addProtocol: () => {}, setWorkerUrl: () => {}, getWorkerUrl: () => '',
  Map: class { constructor() { throw new Error(h.ctorError); } },
}));
vi.mock('pmtiles', () => ({ Protocol: class { tile = () => {}; } }));
vi.mock('next/image', () => ({ default: (p: { alt: string }) => <span role="img" aria-label={p.alt} /> }));
vi.mock('next/dynamic', () => ({
  default: (load: () => unknown) => {
    const map = /LeafletMap|VedarMap/.exec(String(load))?.[0];
    return function DynamicStub(props: { onUnavailable?: (r: string) => void; onTilesMissing?: (missing: boolean) => void; onZoomHandle?: (x: unknown) => void }) {
      React.useEffect(() => { if (map !== 'LeafletMap') return; h.tiles = (missing) => props.onTilesMissing?.(missing); h.giveHandle = () => props.onZoomHandle?.({ centerOn: h.centerOn, zoomIn() {}, zoomOut() {}, getZoom: () => 9, onZoom: () => () => {} }); if (!h.late) h.giveHandle(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
      React.useEffect(() => { if (map !== 'VedarMap') return; h.fail = () => props.onUnavailable?.('webgl'); if (h.reason) props.onUnavailable?.(h.reason); }, []); // eslint-disable-line react-hooks/exhaustive-deps
      return map ? <div data-testid={map} /> : null;
    };
  },
}));
vi.mock('@/components/map/IdleMount', () => ({ IdleMount: ({ children }: { children: React.ReactNode }) => children }));
vi.mock('@/lib/offline/useOfflineRegion', () => ({
  useOfflineRegion: () => ({ status: 'idle', progress: null, regionMeta: null, error: null, download: vi.fn(), remove: vi.fn() }),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => window.location.pathname,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

import VedarMap from '@/components/shared/VedarMap';
import MapPageClient from '@/app/map/_MapPageClient';

const PACKS = 'https://packs.example';

beforeEach(() => {
  h.reason = null; h.ctorError = 'GPU'; h.late = false; h.centerOn.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); localStorage.clear(); window.history.replaceState(null, '', '/'); });

describe('своя карта называет причину', () => {
  const show = (onUnavailable: (r: string) => void) => render(
    <VedarMap center={[53, 158.6]} sources={{ terrainUrl: `pmtiles://${PACKS}/t.pmtiles`, contoursUrl: `${PACKS}/c.json` }} onUnavailable={onUnavailable} />,
  );

  it('нет WebGL2 — так и сказано, экран узнаёт один раз', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const told = vi.fn();
    show(told);
    expect(await screen.findByText('Карта не загрузилась: браузер не поддерживает WebGL2.')).toBeTruthy();
    expect(told.mock.calls).toEqual([['webgl']]);
  });

  it('WebGL2 есть, упало другое — причина своя', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ getExtension: () => null, getParameter: () => 'GPU', RENDERER: 1 } as never);
    h.ctorError = 'стиль отвергнут';
    const told = vi.fn();
    show(told);
    expect(await screen.findByText(/стиль отвергнут/)).toBeTruthy();
    expect(told.mock.calls).toEqual([['error']]);
  });
});

describe('/map ставит запасную карту', () => {
  it.each([
    ['webgl', 'Простая карта без рельефа: браузер не поддерживает WebGL2.', false],
    ['error', 'Простая карта без рельефа: основная не запустилась.', true],
  ] as const)('причина %s', async (reason, words, compact) => {
    h.reason = reason;
    render(<MapPageClient mapPackBaseUrl={PACKS} compact={compact} />);
    expect(await screen.findByTestId('LeafletMap')).toBeTruthy();
    expect(screen.queryByTestId('VedarMap')).toBeNull();
    expect(screen.getByTestId('map-fallback-notice').textContent).toBe(words);
    fireEvent.click(screen.getByRole('button', { name: 'Скрыть сообщение о простой карте' }));
    expect(screen.queryByTestId('map-fallback-notice')).toBeNull();
    expect(screen.getByTestId('LeafletMap')).toBeTruthy();
  });

  const pickAvacha = async () => {
    const avacha = { id: 'avacha', title: 'Вулкан Авачинский', locationType: 'volcano', lat: 53.25, lng: 158.83, description: '', onRoute: false, urlSlug: 'avacha' };
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ success: true, data: [avacha] }))));
    render(<MapPageClient mapPackBaseUrl={PACKS} />);
    await waitFor(() => expect(screen.getByTestId('mobile-list-pill').textContent).toContain('1'));
    fireEvent.click(screen.getByTestId('mobile-list-pill'));
    fireEvent.click(screen.getAllByRole('button', { name: /^Вулкан Авачинский/ })[0]);
  };

  it('место из списка: запасная карта едет к нему и в сети (#4935)', async () => {
    h.reason = 'webgl';
    await pickAvacha();
    expect(h.centerOn.mock.calls).toEqual([[53.25, 158.83, 11]]);
  });

  it('место выбрано раньше, чем запасная карта отдала ручку, — она едет к нему, когда отдаст', async () => {
    h.reason = 'webgl'; h.late = true;
    await pickAvacha();
    expect(h.centerOn).not.toHaveBeenCalled();
    act(() => h.giveHandle());
    expect(h.centerOn.mock.calls).toEqual([[53.25, 158.83, 11]]);
  });

  it('место выбрано, пока своя карта ещё не отказала, — запасная едет к нему', async () => {
    await pickAvacha();
    expect(h.centerOn).not.toHaveBeenCalled();
    act(() => h.fail());
    await screen.findByTestId('LeafletMap');
    expect(h.centerOn.mock.calls).toEqual([[53.25, 158.83, 11]]);
  });

  it('своя карта работает — ни запасной, ни сообщения', async () => {
    render(<MapPageClient mapPackBaseUrl={PACKS} />);
    expect(await screen.findByTestId('VedarMap')).toBeTruthy();
    expect(screen.queryByTestId('LeafletMap')).toBeNull();
    expect(screen.queryByTestId('map-fallback-notice')).toBeNull();
  });
});

describe('«На маршруте»', () => {
  const open = async (route = true) => {
    const id = 'e265d0f0-8187-4d7a-b0e4-fe9be5a2d9e0';
    if (route) localStorage.setItem('active_trail_route_id', id);
    if (route) localStorage.setItem(`trail_route_wps_v2_${id}`, JSON.stringify({ title: 'Скалы Три Брата', waypoints: [{ lat: 52.89, lng: 158.69, name: 'Скалы Три Брата' }] }));
    window.history.replaceState(null, '', '/planning?mode=trail');
    const { PlanningClient } = await import('@/app/planning/_PlanningClient');
    render(<PlanningClient mapPackBaseUrl={PACKS} />);
  };

  it('без WebGL2 подложку даёт запасная карта', { timeout: 30_000 }, async () => {
    h.reason = 'webgl';
    await open();
    expect(await screen.findByTestId('LeafletMap', undefined, { timeout: 10_000 })).toBeTruthy();
    await waitFor(() => expect(screen.queryByTestId('VedarMap')).toBeNull());
  });

  it('другой сбой подложку не меняет: без сети запасной карте рисовать нечего', { timeout: 30_000 }, async () => {
    h.reason = 'error';
    await open();
    expect(await screen.findByTestId('VedarMap', undefined, { timeout: 10_000 })).toBeTruthy();
    expect(screen.queryByTestId('LeafletMap')).toBeNull();
  });

  // 01.01: плашку на самой карте закрывает лист приборов. Маршрута и точки
  // нет — говорить всё равно надо.
  it.each([['с маршрутом', true], ['без маршрута и GPS', false]] as const)('подложка не пришла — экран говорит об этом сам, %s', { timeout: 30_000 }, async (_name, route) => {
    h.reason = 'webgl';
    await open(route);
    await screen.findByTestId('LeafletMap', undefined, { timeout: 10_000 });
    const words = 'Подложка загрузилась не полностью, точки и линии на месте.';
    expect(screen.queryByText(words)).toBeNull();
    act(() => h.tiles(true));
    expect(screen.getByText(words).getAttribute('role')).toBe('status');
    act(() => h.tiles(false));
    expect(screen.queryByText(words)).toBeNull();
  });
});
