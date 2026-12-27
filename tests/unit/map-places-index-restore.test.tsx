// @vitest-environment jsdom
/**
 * Закрытие плашки согласия на /map#map-places-index не уводит заголовок списка
 * из кадра. Без якоря и без скачка прокрутка остаётся. Узкая карта не трогается.
 */
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, act } from '@testing-library/react';
import { shouldRestorePlacesIndexHeading } from '@/lib/map/places-index-restore';

vi.mock('next/dynamic', () => ({
  default: () => function MapStub() { return null; },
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
vi.mock('@/hooks/useMapQuakes', () => ({ useMapQuakes: () => ({ quakes: [], state: 'ok' }), MAP_QUAKE_HOURS: 24 }));
vi.mock('@/lib/offline/db', () => ({ getAllOfflineRoutes: async () => [] }));

import MapPageClient from '@/app/map/_MapPageClient';

let headingTop = 210;
const scrollIntoView = vi.fn();

afterEach(() => {
  cleanup();
  document.querySelectorAll('[data-consent-banner]').forEach((n) => n.remove());
  window.location.hash = '';
  headingTop = 210;
  scrollIntoView.mockReset();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function installRects() {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const top = this.id === 'map-places-index' ? headingTop : 0;
    return { top, bottom: top + 40, left: 0, right: 200, width: 200, height: 40, x: 0, y: top, toJSON() { return {}; } } as DOMRect;
  });
  HTMLElement.prototype.scrollIntoView = scrollIntoView;
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 844 });
}

async function closeBanner(opts: { compact?: boolean; hash?: string }) {
  window.location.hash = opts.hash ?? '';
  const banner = document.createElement('div');
  banner.setAttribute('data-consent-banner', '');
  document.body.appendChild(banner);
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ success: true, data: [] }))));
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => true });
  render(
    <MapPageClient mapPackBaseUrl={null} compact={opts.compact}>
      <h2 id="map-places-index">Места на карте Камчатки</h2>
    </MapPageClient>,
  );
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  await act(async () => {
    banner.remove();
    await new Promise((r) => setTimeout(r, 80));
  });
}

describe('заголовок списка после плашки согласия', () => {
  it('решает по якорю и положению заголовка, а не всегда', () => {
    expect(shouldRestorePlacesIndexHeading({ hash: '#map-places-index', headingTop: 210, viewportHeight: 844 })).toBe(false);
    expect(shouldRestorePlacesIndexHeading({ hash: '#map-places-index', headingTop: 40, viewportHeight: 844 })).toBe(true);
    expect(shouldRestorePlacesIndexHeading({ hash: '#map-places-index', headingTop: -400, viewportHeight: 667 })).toBe(true);
    expect(shouldRestorePlacesIndexHeading({ hash: '', headingTop: -400, viewportHeight: 844 })).toBe(false);
    expect(shouldRestorePlacesIndexHeading({ hash: '#other', headingTop: -400, viewportHeight: 844 })).toBe(false);
    expect(shouldRestorePlacesIndexHeading({ hash: '#map-places-index', headingTop: null, viewportHeight: 844 })).toBe(false);
  });

  it('с якорем возвращает заголовок, если закрытие плашки увело его из кадра', async () => {
    installRects();
    headingTop = -400;
    await closeBanner({ hash: '#map-places-index' });
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'start' });
  });

  it('если заголовок и так виден, прокрутку не трогает', async () => {
    installRects();
    headingTop = 210;
    await closeBanner({ hash: '#map-places-index' });
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it('без якоря и на узкой карте не возвращает, даже если заголовок уехал', async () => {
    installRects();
    headingTop = -400;
    await closeBanner({ hash: '' });
    expect(scrollIntoView).not.toHaveBeenCalled();
    cleanup();
    scrollIntoView.mockReset();
    await closeBanner({ hash: '#map-places-index', compact: true });
    expect(scrollIntoView).not.toHaveBeenCalled();
  });
});
