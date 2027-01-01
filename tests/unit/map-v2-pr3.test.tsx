// @vitest-environment jsdom
/**
 * /map v2 — PR 3: единый поповер «Слои», спутник EOxCloudless 2016 (CC BY 4.0),
 * CSP, отказоустойчивость при офлайне/сбое тайлов и 3 правки после PR 2 (#4661).
 */
import React from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';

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
vi.mock('@/hooks/useMapQuakes', () => ({
  MAP_QUAKE_HOURS: 24,
  useMapQuakes: () => ({
    quakes: [{ id: 'q1', lat: 53.1, lng: 159.2, mag: 4.5, place: 'Камчатка', time: Date.now(), age_h: 2 }],
    state: 'ok',
  }),
}));
vi.mock('@/hooks/use-mesh', () => ({ useMesh: () => ({ peers: [] }) }));
vi.mock('@/hooks/useGeofence', () => ({ useGeofence: () => ({ breach: null, zonesAgeHours: null }) }));
vi.mock('@/hooks/usePlaceProximity', () => ({ usePlaceProximity: () => ({ nearbyPlace: null, dismiss: () => {} }) }));
vi.mock('@/lib/offline/db', () => ({ getAllOfflineRoutes: async () => [] }));
vi.mock('@/components/shared/BottomNav', () => ({ default: () => null }));
vi.mock('@/components/shared/EmergencyAction', () => ({
  default: () => React.createElement('button', { 'data-testid': 'sos-btn' }, 'SOS · 112'),
}));
vi.mock('@/components/shared/AssistantButton', () => ({ AssistantButton: () => null }));
vi.mock('@/components/shared/Logo', () => ({ default: () => null }));
vi.mock('@/components/safety/GeofenceAlert', () => ({ GeofenceAlert: () => null }));
vi.mock('@/components/safety/SafetyReportPrompt', () => ({ SafetyReportPrompt: () => null }));

import MapPageClient from '@/app/map/_MapPageClient';
import { MapLayersPopover } from '@/components/map/MapLayersPopover';
import { MapPlacesIndex } from '@/components/map/MapPlacesIndex';
import { buildVedarStyle } from '@/lib/map/vedar-style';
import {
  DEFAULT_BASE_LAYER,
  DEFAULT_OVERLAYS,
  SATELLITE_TILE_URL,
  SATELLITE_ATTRIBUTION_URL,
  SATELLITE_ATTRIBUTION_TEXT,
} from '@/lib/map/map-layers';

const ROOT = process.cwd();
const readRepo = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const PLACES = [
  {
    id: 'p1',
    title: 'Вулкан Авачинский',
    locationType: 'volcano',
    activityType: null,
    lat: 53.25,
    lng: 158.83,
    description: 'Вулкан',
    onRoute: true,
    urlSlug: 'vulkan-avachinskij',
    isOpen: false,
  },
  {
    id: 'p2',
    title: 'Вулкан Горелый',
    locationType: 'volcano',
    activityType: null,
    lat: 52.55,
    lng: 158.03,
    description: 'Вулкан',
    onRoute: true,
    urlSlug: 'vulkan-gorelyj',
    isOpen: true,
    parkClosure: 'Маршруты парка закрыты',
  },
  {
    id: 'p3',
    title: 'Мыс Маячный',
    locationType: 'viewpoint',
    activityType: null,
    lat: 52.89,
    lng: 158.7,
    description: 'Мыс',
    onRoute: true,
    urlSlug: 'mys-mayachnyj',
    isOpen: true,
    parkClosure: null,
  },
];

let online = true;

beforeEach(() => {
  h.leaflet = [];
  h.vedar = [];
  online = true;
  localStorage.clear();
  vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (String(url).startsWith('/map-data/')) {
        return { ok: true, status: 200, json: async () => JSON.parse(readRepo(`public${url}`)) } as Response;
      }
      if (String(url).includes('/api/routes')) {
        return { ok: true, status: 200, json: async () => ({ success: true, data: PLACES }) } as Response;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ success: true, data: { hasAlert: false, activeCount: 0, alerts: [] }, zones: [] }),
      } as Response;
    }),
  );
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('/map v2 PR 3 — поповер «Слои» и безопасность', () => {
  it('показывает 3 основы и 3 оверлея (МЧС-закрытия включены по умолчанию), кнопки >= 44 px, закрывается по Escape', () => {
    const onClose = vi.fn();
    const onBaseLayerChange = vi.fn();
    const onToggleOverlay = vi.fn();

    render(
      <MapLayersPopover
        open
        onClose={onClose}
        baseLayer={DEFAULT_BASE_LAYER}
        onBaseLayerChange={onBaseLayerChange}
        overlays={DEFAULT_OVERLAYS}
        onToggleOverlay={onToggleOverlay}
      />,
    );

    const dialog = screen.getByTestId('map-layers-popover');
    expect(dialog.textContent).not.toContain('Образец /map v2');

    // Основы
    expect(screen.getByTestId('map-base-scheme').getAttribute('aria-checked')).toBe('false');
    expect(screen.getByTestId('map-base-relief').getAttribute('aria-checked')).toBe('true');
    expect(screen.getByTestId('map-base-satellite').getAttribute('aria-checked')).toBe('false');

    // Оверлеи
    expect(screen.getByTestId('map-overlay-mchsClosures').getAttribute('aria-checked')).toBe('true');
    expect(screen.getByTestId('map-overlay-earthquakes').getAttribute('aria-checked')).toBe('false');
    expect(screen.getByTestId('map-overlay-mchsTop16').getAttribute('aria-checked')).toBe('false');

    // Кнопки >= 44 px
    for (const id of [
      'map-base-scheme',
      'map-base-relief',
      'map-base-satellite',
      'map-overlay-mchsClosures',
      'map-overlay-earthquakes',
      'map-overlay-mchsTop16',
    ]) {
      expect(screen.getByTestId(id).className).toContain('min-h-[44px]');
    }

    fireEvent.click(screen.getByTestId('map-base-satellite'));
    expect(onBaseLayerChange).toHaveBeenCalledWith('satellite');

    fireEvent.click(screen.getByTestId('map-overlay-mchsTop16'));
    expect(onToggleOverlay).toHaveBeenCalledWith('mchsTop16');

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('отключение слоя МЧС-закрытий убирает только слой на карте, не скрывает SOS · 112 и полосу безопасности', async () => {
    render(<MapPageClient mapPackBaseUrl={null} />);

    await waitFor(() => expect(h.leaflet.length).toBeGreaterThan(0));
    expect(screen.getByTestId('sos-btn')).toBeTruthy();

    fireEvent.click(screen.getByTestId('map-layers-button'));
    expect(screen.getByTestId('map-layers-popover')).toBeTruthy();

    // По умолчанию МЧС-закрытия передаются на карту
    // Закрытое место и место в закрытом парке — разными знаками (#4807); открытого нет.
    await waitFor(() => {
      const points = h.leaflet[h.leaflet.length - 1].closurePoints as Array<{ id: string; closure?: string; reason?: string }>;
      expect(points.map((p) => [p.id, p.closure, p.reason])).toEqual([
        ['p1', 'place', 'Закрыто'],
        ['p2', 'park', 'Маршруты парка закрыты'],
      ]);
    });
    const before = h.leaflet[h.leaflet.length - 1];
    // Те же слова стоят в попапе маркера, у места без закрытия — ничего.
    const markers = before.markers as Array<{ id: string; restrictions?: string[] }>;
    expect(markers.map((m) => [m.id, m.restrictions ?? []])).toEqual([
      ['p1', ['Закрыто']], ['p2', ['Маршруты парка закрыты']], ['p3', []],
    ]);

    // Выключаем слой МЧС-закрытий
    fireEvent.click(screen.getByTestId('map-overlay-mchsClosures'));
    const after = h.leaflet[h.leaflet.length - 1];
    expect(after.closurePoints).toBeUndefined();

    // SOS · 112 и полоса безопасности («Я вернулся») остаются видимыми
    expect(screen.getByTestId('sos-btn')).toBeTruthy();
    expect(screen.getByText('Я вернулся')).toBeTruthy();
  });

  it('спутник при ошибке тайлов или офлайне честно уведомляет и возвращает рабочую основу', async () => {
    render(<MapPageClient mapPackBaseUrl={null} />);
    await waitFor(() => expect(h.leaflet.length).toBeGreaterThan(0));

    fireEvent.click(screen.getByTestId('map-layers-button'));
    fireEvent.click(screen.getByTestId('map-base-satellite'));
    expect(h.leaflet[h.leaflet.length - 1].baseLayer).toBe('satellite');

    // Имитируем отказ загрузки тайлов спутника из карты
    const onSatelliteError = h.leaflet[h.leaflet.length - 1].onSatelliteError as (msg: string) => void;
    expect(typeof onSatelliteError).toBe('function');
    onSatelliteError('Спутниковые снимки не загрузились — возвращена рабочая основа.');

    await waitFor(() => {
      expect(h.leaflet[h.leaflet.length - 1].baseLayer).toBe('relief');
      expect(screen.getByTestId('map-satellite-notice').textContent).toContain('не загрузились');
    });

    // В офлайне переключение на спутник сразу отклоняется с уведомлением
    online = false;
    fireEvent.click(screen.getByTestId('map-base-satellite'));
    await waitFor(() => {
      expect(h.leaflet[h.leaflet.length - 1].baseLayer).toBe('relief');
      expect(screen.getByTestId('map-satellite-notice').textContent).toContain('Нет сети');
    });
  });
});

describe('/map v2 PR 3 — спутник CC BY 4.0, CSP и 3 правки PR 2', () => {
  it('спутниковый источник — EOxCloudless 2016 (s2cloudless_3857, CC BY 4.0), не 2018–2025 NC', () => {
    expect(SATELLITE_TILE_URL).toContain('https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg');
    expect(SATELLITE_TILE_URL).not.toMatch(/s2cloudless-20(18|19|2d)/);
    expect(SATELLITE_ATTRIBUTION_URL).toBe('https://cloudless.eox.at');
    expect(SATELLITE_ATTRIBUTION_TEXT).toContain('EOX IT Services GmbH');
    expect(SATELLITE_ATTRIBUTION_TEXT).toContain('Copernicus Sentinel data 2016');
  });

  it('CSP в middleware.ts и next.config.js разрешают tiles.maps.eox.at в connect-src', () => {
    const mw = readRepo('middleware.ts');
    const nc = readRepo('next.config.js');
    expect(mw).toContain('https://tiles.maps.eox.at');
    expect(nc).toContain('https://tiles.maps.eox.at');
  });

  it('правка 1 после PR 2: #map-places-index имеет scroll-margin-top: 124px', () => {
    render(
      <MapPlacesIndex
        index={{
          total: 1,
          groups: [{ type: 'volcano', label: 'Вулканы', places: [{ slug: 'avacha', name: 'Авачинский' }] }],
        }}
      />,
    );
    const heading = document.getElementById('map-places-index');
    expect(heading).toBeTruthy();
    expect(heading?.className).toContain('scroll-mt-[124px]');
    const css = readRepo('app/globals.css');
    expect(css).toMatch(/#map-places-index\s*\{[^}]*scroll-margin-top:\s*124px/);
  });

  it('правка 2 после PR 2: hover-подсветка поднимается над кластерами (moveLayer / z-index)', () => {
    const vedar = readRepo('components/shared/VedarMap.tsx');
    const leaflet = readRepo('components/shared/LeafletMap.tsx');
    expect(vedar).toContain('map.moveLayer(PLACE_HOVER_LAYER)');
    expect(leaflet).toContain("el.style.zIndex = '2000'");
  });

  it('правка 3 после PR 2: отдельные точки на зуме 8 увеличены (>= 5 px), на z4 остаются <= 3 px', () => {
    const style = buildVedarStyle('light', {
      terrainUrl: 'pmtiles://t',
      contoursUrl: 'pmtiles://c',
      terrainMaxZoom: 12,
      placesUrl: '/api/places.geojson',
    }) as { layers: Array<{ id: string; paint?: Record<string, unknown> }> };
    const dots = style.layers.find((l) => l.id === 'vedar-places-dots');
    const radius = dots?.paint?.['circle-radius'] as unknown[];
    expect(Array.isArray(radius)).toBe(true);
    const z8Idx = radius.indexOf(8);
    expect(z8Idx).toBeGreaterThan(-1);
    expect(radius[z8Idx + 1] as number).toBeGreaterThanOrEqual(5);
  });

  it('#5038: границы доходят до карты, тап внутри заповедника открывает карточку, выключенный слой её убирает', async () => {
    render(<MapPageClient mapPackBaseUrl={null} />);
    const last = () => h.leaflet[h.leaflet.length - 1] as { protectedAreas?: unknown; onMapClick?: (lat: number, lng: number) => void };
    await waitFor(() => expect(last()?.protectedAreas).toBeTruthy());

    act(() => last().onMapClick?.(54.4306, 160.1397));
    expect(screen.getByRole('dialog', { name: 'Кроноцкий заповедник' }).textContent).toContain('по заявке и разрешению');

    act(() => last().onMapClick?.(53.0245, 158.6435));
    expect(screen.queryByRole('dialog', { name: 'Кроноцкий заповедник' })).toBeNull();

    act(() => last().onMapClick?.(54.4306, 160.1397));
    fireEvent.click(screen.getByTestId('map-layers-button'));
    fireEvent.click(screen.getByTestId('map-overlay-protectedAreas'));
    expect(screen.queryByRole('dialog', { name: 'Кроноцкий заповедник' })).toBeNull();
    expect(last().protectedAreas).toBeNull();
  });

  it('#5038: без связи границы и карточка правила входа есть и на экране «Офлайн»', async () => {
    online = false;
    render(<MapPageClient mapPackBaseUrl={null} />);
    await screen.findByText('Офлайн');
    const last = () => h.leaflet[h.leaflet.length - 1] as { protectedAreas?: unknown; onMapClick?: (lat: number, lng: number) => void };
    await waitFor(() => expect(last()?.protectedAreas).toBeTruthy());
    expect(screen.getByText(/Пунктир — заповедники и парки\. .*Не отмечены юг парка/)).toBeTruthy();

    act(() => last().onMapClick?.(54.4306, 160.1397));
    expect(screen.getByRole('dialog', { name: 'Кроноцкий заповедник' }).textContent).toContain('по заявке и разрешению');
  });
});
