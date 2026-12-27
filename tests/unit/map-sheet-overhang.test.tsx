// @vitest-environment jsdom
/**
 * На 390×667 с выбранным местом кнопки карты и меню «Слои» не уходят под
 * карточку. На 390×844 выступ контейнера нулевой — прежний зазор не меняется.
 * Без места меню держит прежнюю высоту: «Топ-16 МЧС» виден без прокрутки.
 */
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react';
import type { MapFocus } from '@/lib/map/map-target';
import {
  ATTRIBUTION_ABOVE_SHEET_BOTTOM,
  LAYERS_ABOVE_SHEET_CLASS,
  LAYERS_SLOT_ABOVE_SHEET_CLASS,
  MAP_CHROME_ABOVE_PX,
  MAP_MIN_HEIGHT_PX,
  MAP_SAFETY_STRIP_PX,
  MAP_V2_HEADER_PX,
  SHEET_OVERHANG_CSS,
  THUMB_ABOVE_SHEET_BOTTOM,
  sheetOverhangPx,
} from '@/lib/map/sheet-overhang';

vi.mock('next/dynamic', () => ({
  default: (loader: () => Promise<unknown>) => {
    const src = String(loader);
    if (src.includes('PlaceMapSheet')) {
      return function SheetStub() { return <div data-testid="sheet" />; };
    }
    return function MapStub() { return <div data-testid="map-stub" />; };
  },
}));
vi.mock('next/link', () => ({ default: (p: { href: string; children: React.ReactNode }) => <a href={p.href}>{p.children}</a> }));
vi.mock('@/contexts/ThemeContext', () => ({ useTheme: () => ({ isDark: false, toggleTheme: vi.fn() }) }));
vi.mock('@/components/shared/BottomNav', () => ({ default: () => null }));
vi.mock('@/components/shared/EmergencyAction', () => ({ default: () => <button type="button">SOS · 112</button>, EmergencyMiniAppLine: () => null }));
vi.mock('@/components/shared/AssistantButton', () => ({ AssistantButton: () => null }));
vi.mock('@/components/shared/Logo', () => ({ default: () => null }));
vi.mock('@/hooks/use-mesh', () => ({ useMesh: () => ({ peers: [] }) }));
vi.mock('@/hooks/useGeofence', () => ({ useGeofence: () => ({ breach: null, zonesAgeHours: null }) }));
vi.mock('@/hooks/usePlaceProximity', () => ({ usePlaceProximity: () => ({ nearbyPlace: null, dismiss: vi.fn() }) }));
vi.mock('@/hooks/useMapQuakes', () => ({ useMapQuakes: () => ({ quakes: [], state: 'ok' }), MAP_QUAKE_HOURS: 24 }));
vi.mock('@/lib/offline/db', () => ({ getAllOfflineRoutes: async () => [] }));

import MapPageClient from '@/app/map/_MapPageClient';

const FOCUS: MapFocus = {
  state: 'place',
  place: { id: 'kekur', title: 'Кекур Чёртов палец', locationType: 'rock', lat: 54.7, lng: 167.5 },
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function show(focus: MapFocus | null) {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ success: true, data: [], zones: [] }))));
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => true });
  render(<MapPageClient mapPackBaseUrl="https://packs.example" focus={focus} />);
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}

describe('выступ контейнера карты ниже карточки места', () => {
  it('на 390×667 с нижней навигацией 79px кнопки надо поднять на 48px, на 844px — нет', () => {
    expect(MAP_CHROME_ABOVE_PX).toBe(MAP_V2_HEADER_PX + MAP_SAFETY_STRIP_PX);
    expect(MAP_CHROME_ABOVE_PX).toBe(116);
    expect(MAP_MIN_HEIGHT_PX).toBe(520);
    expect(sheetOverhangPx(667, 79)).toBe(48);
    expect(sheetOverhangPx(844, 79)).toBe(0);
    expect(sheetOverhangPx(740, 79)).toBe(0);
    expect(sheetOverhangPx(600, 79)).toBe(115);
    expect(sheetOverhangPx(Number.NaN, 79)).toBe(0);
    expect(SHEET_OVERHANG_CSS).toContain('520px');
    expect(SHEET_OVERHANG_CSS).toContain('116px');
    expect(SHEET_OVERHANG_CSS).toContain('var(--bottom-nav-h, 0px)');
  });

  it('с выбранным местом кнопки, подпись и меню стоят над карточкой', async () => {
    await show(FOCUS);
    const controls = screen.getByTestId('map-thumb-controls');
    expect(controls.className).toContain(THUMB_ABOVE_SHEET_BOTTOM);
    expect(controls.className).toContain('--sheet-overhang');
    const attribution = screen.getByTestId('map-attribution');
    expect(attribution.className).toContain(ATTRIBUTION_ABOVE_SHEET_BOTTOM);
    expect(document.body.innerHTML).toContain(SHEET_OVERHANG_CSS);

    fireEvent.click(screen.getByTestId('map-layers-button'));
    const slot = screen.getByTestId('map-layers-popover-slot');
    expect(slot.className).not.toContain(LAYERS_SLOT_ABOVE_SHEET_CLASS);
    const popover = screen.getByTestId('map-layers-popover');
    // Меню остаётся полной высоты и лежит выше карточки (z 695 против 690):
    // сжатие до полосы между верхом слота и карточкой прятало бы пункты.
    expect(popover.className).not.toContain(LAYERS_ABOVE_SHEET_CLASS);
    expect(popover.className).toContain('max-h-[max(160px,calc(100dvh-340px))]');
    expect(slot.className).toContain('z-[695]');
    expect(screen.getByTestId('map-overlay-mchsTop16')).toBeTruthy();
    expect(screen.getByText('SOS · 112')).toBeTruthy();
  });

  it('без места меню не сжимается под карточку — прежняя высота для «Топ-16 МЧС»', async () => {
    await show(null);
    const controls = screen.getByTestId('map-thumb-controls');
    expect(controls.className).not.toContain('--sheet-overhang');
    expect(controls.className).not.toContain('46dvh');

    fireEvent.click(screen.getByTestId('map-layers-button'));
    const popover = screen.getByTestId('map-layers-popover');
    expect(popover.className).not.toContain(LAYERS_ABOVE_SHEET_CLASS);
    expect(popover.className).not.toContain('46dvh');
    expect(popover.className).toContain('max-h-[max(160px,calc(100dvh-340px))]');
    expect(screen.getByTestId('map-overlay-mchsTop16')).toBeTruthy();
  });
});
