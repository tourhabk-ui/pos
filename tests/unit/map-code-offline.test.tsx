// @vitest-environment jsdom
/**
 * Карта без сети (28.12). На живом сайте /map и «На маршруте» без связи падали
 * целиком: кода запасной карты телефон не видел ни разу, а его отказ ронял
 * экран — вместе с компасом и точками.
 *
 * Держит: сборка называет файлы карты (вызовом); обе сборочные команды список
 * пишут; отказ кода карты оставляет экран (рендером обоих экранов). Что воркер
 * кладёт эти файлы в память — tests/unit/sw-shell-assets.test.ts.
 */
import React from 'react';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

/** Карты, чей код загрузился. */
const loaded = vi.hoisted(() => new Set<string>());

vi.mock('next/image', () => ({ default: (p: { alt: string }) => <span role="img" aria-label={p.alt} /> }));
// Так отказывает незагруженный стиль чанка: исключением приходит событие.
vi.mock('next/dynamic', () => ({
  default: (load: () => unknown) => {
    const map = /LeafletMap|VedarMap/.exec(String(load))?.[0];
    return () => {
      if (map && !loaded.has(map)) throw new Event('error');
      return map ? <div data-testid={map} /> : null;
    };
  },
}));
vi.mock('@/lib/offline/useOfflineRegion', () => ({
  useOfflineRegion: () => ({ status: 'idle', progress: null, regionMeta: null, error: null, download: vi.fn(), remove: vi.fn() }),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => window.location.pathname,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

const { offlineAssets } = createRequire(import.meta.url)('../../scripts/write-offline-assets.js') as {
  offlineAssets: (manifest: Record<string, { files: string[] }>) => string[];
};

const MANIFEST = {
  'app/map/_MapPageClient.tsx -> @/components/shared/LeafletMap': { files: ['static/css/l.css', 'static/chunks/l.js'] },
  'app/map/_MapPageClient.tsx -> @/components/shared/VedarMap': { files: ['static/chunks/v.js'] },
  'app/planning/_PlanningClient.tsx -> @/components/shared/VedarMap': { files: [] },
  'components/shared/LeafletMap.tsx -> leaflet': { files: ['static/chunks/lib.js'] },
  'components/shared/VedarMap.tsx -> maplibre-gl': { files: ['static/chunks/gl.js'] },
  'app/hub/admin/_AdminMessengers.tsx -> qrcode': { files: ['static/chunks/qr.js'] },
};

describe('список файлов карты', () => {
  it('в нём код, стили и библиотеки обеих карт; чужих экранов нет', () => {
    expect(offlineAssets(MANIFEST)).toEqual([
      '/_next/static/chunks/gl.js', '/_next/static/chunks/l.js', '/_next/static/chunks/lib.js',
      '/_next/static/chunks/v.js', '/_next/static/css/l.css',
    ]);
  });

  it.each(Object.keys(MANIFEST).filter((k) => !/planning|admin/.test(k)))('нет «%s» — отказ, а не короткий список', (key) => {
    expect(() => offlineAssets({ ...MANIFEST, [key]: { files: [] } })).toThrow(/нет ленивых файлов/);
  });

  it('список пишут обе сборки: npm run build и образ', () => {
    expect(JSON.parse(readFileSync('package.json', 'utf8')).scripts.build).toMatch(/next build && node scripts\/write-offline-assets\.js/);
    expect(readFileSync('Dockerfile', 'utf8')).toMatch(/^RUN .*next build && node scripts\/write-offline-assets\.js$/m);
  });
});

describe('код карты не загрузился', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => false });
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); loaded.clear(); localStorage.clear(); window.history.replaceState(null, '', '/'); });

  it('/map: сказано про карту, SOS и нижнее меню на месте', { timeout: 30_000 }, async () => {
    window.history.replaceState(null, '', '/map');
    const { default: MapPageClient } = await import('@/app/map/_MapPageClient');
    render(<MapPageClient />);
    expect(await screen.findByText('Карта не загрузилась')).toBeTruthy();
    expect(await screen.findByText('не скачано')).toBeTruthy();
    // Нижнее меню и «Скачать» — на месте; SOS без сети открывает номера тут же.
    expect(screen.getByRole('link', { name: /Дом/ })).toBeTruthy();
    expect(document.querySelector('a[href="/offline/manage"]')).not.toBeNull();
    const sos = document.querySelectorAll('[data-emergency-action]');
    expect(sos.length).toBe(1);
    fireEvent.click(sos[0]);
    expect(await screen.findByText('Экстренные номера')).toBeTruthy();
    expect(document.querySelector('a[href="tel:112"]')).not.toBeNull();
  });

  it('«На маршруте»: точка маршрута и вкладки на месте', { timeout: 30_000 }, async () => {
    const id = 'e265d0f0-8187-4d7a-b0e4-fe9be5a2d9e0';
    localStorage.setItem('active_trail_route_id', id);
    localStorage.setItem('field_sheet_open_v1', '1');
    localStorage.setItem(`trail_route_wps_v2_${id}`, JSON.stringify({
      title: 'Скалы Три Брата', waypoints: [{ lat: 52.89, lng: 158.69, name: 'Скалы Три Брата' }],
    }));
    window.history.replaceState(null, '', '/planning?mode=trail');
    const { PlanningClient } = await import('@/app/planning/_PlanningClient');
    loaded.add('VedarMap');
    const view = render(<PlanningClient mapPackBaseUrl={null} />);
    await waitFor(() => expect(screen.getAllByText('Скалы Три Брата').length).toBeGreaterThan(0), { timeout: 10_000 });
    expect(screen.getByRole('button', { name: 'КАРТА' })).toBeTruthy();
    expect(screen.queryByTestId('LeafletMap')).toBeNull();
    // Район стал известен — своя карта поднимается, хотя запасная отказала.
    view.rerender(<PlanningClient mapPackBaseUrl="https://packs.example" />);
    expect(await screen.findByTestId('VedarMap', undefined, { timeout: 5000 })).toBeTruthy();
  });
});
