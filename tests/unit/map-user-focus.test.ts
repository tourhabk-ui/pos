// @vitest-environment jsdom
/**
 * Своё положение на карте и плашка тревог (владелец 02.10, скрин /map):
 *   - «тревоги перекрывают кнопку масштаб» — плашка обстановки стояла в том
 *     же левом верхнем углу, что колонка «+ / зум / −»;
 *   - «моя геолокация плохо различима» — точка 18 px без ореола терялась
 *     среди кружков мест;
 *   - «при нажатии приближать масштаб хотя бы 7.5 с центром моя локация» —
 *     камера центрировалась один раз за жизнь карты и масштаб не трогала.
 */
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { USER_FOCUS_ZOOM } from '@/components/shared/VedarMap';

// Страница /map рендером: сама карта (MapLibre/Leaflet) в jsdom не рисует —
// подменена узлом, остальное настоящее.
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), prefetch: vi.fn(), back: vi.fn() }), usePathname: () => '/map', useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/lib/auth/session-state', () => ({ sessionState: () => Promise.resolve(false) }));
vi.mock('@/components/shared/LeafletMap', () => ({ default: () => React.createElement('div', { 'data-testid': 'map' }) }));
vi.mock('@/components/shared/VedarMap', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/components/shared/VedarMap')>()),
  default: () => React.createElement('div', { 'data-testid': 'map' }),
}));

const MAP = readFileSync(join(process.cwd(), 'components/shared/VedarMap.tsx'), 'utf-8');

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

async function showMap() {
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.startsWith('/api/public/safety-status')) {
      return new Response(JSON.stringify({ success: true, data: { hasAlert: true, activeCount: 2, topTitle: 'Штормовое предупреждение' } }));
    }
    if (url.startsWith('/api/public/danger-summary')) return new Response(JSON.stringify({ ok: true, zones: [] }));
    return new Response(JSON.stringify({ success: true, data: [] }));
  }));
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => true });
  const { default: MapPageClient } = await import('@/app/map/_MapPageClient');
  const result = render(React.createElement(MapPageClient));
  const map = await screen.findByTestId('map', undefined, { timeout: 8000 });
  return { ...result, map };
}

const before = (a: Element, b: Element) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

describe('«вот вы» — центр и масштаб', () => {
  it('масштаб «вот вы» — 7.5', () => {
    expect(USER_FOCUS_ZOOM).toBe(7.5);
  });

  it('камера приближается до него, но ближе, чем стоит, не отдаляет', () => {
    expect(MAP).toMatch(/map\.easeTo\(\{ center: \[lng, lat\], zoom: Math\.max\(map\.getZoom\(\), USER_FOCUS_ZOOM\)/);
  });

  it('каждое включение снова центрирует: флаг сбрасывается в начале эффекта', () => {
    const eff = MAP.slice(MAP.indexOf('// ── Своё положение'), MAP.indexOf('geo.watchPosition('));
    expect(eff).toMatch(/autoCenterDoneRef\.current = false;/);
  });
});

describe('точка «я» различима', () => {
  const eff = MAP.slice(MAP.indexOf('// ── Своё положение'), MAP.indexOf('geo.clearWatch('));

  it('ореол 44 px и точка 22 px — крупнее кружка места', () => {
    expect(eff).toMatch(/width:44px;height:44px/);
    expect(eff).toMatch(/width:22px;height:22px/);
  });

  it('цвета — токены, не hex', () => {
    expect(eff).toMatch(/var\(--ocean\)/);
    expect(eff).not.toMatch(/#[0-9a-fA-F]{3,6}\b/);
  });
});

describe('плашка тревог не накрывает масштаб', () => {
  it('встаёт правее колонки масштаба (left 12 + 44) и левее кнопки «моё место»', async () => {
    // Плашка поверх карты; строка над картой (`bar`, /map/compact) ничего не накрывает —
    // её место держит рендер в map-compact-threat-bar.test.tsx.
    // /map v2 (PR 1): сводка МЧС вынесена из карты в полосу безопасности под
    // шапкой — поверх карты её больше нет, масштаб она не накрывает. Рендером:
    // полоса со сводкой стоит в документе до карты и лежит вне рамки карты.
    const { map } = await showMap();
    const strip = screen.getByTestId('map-safety-strip');
    expect(strip.contains(screen.getByTestId('mchs-summary-toggle'))).toBe(true);
    expect(before(strip, map)).toBe(true);
    const frame = map.parentElement!.closest('.overflow-hidden') ?? map.parentElement!;
    expect(frame.contains(strip)).toBe(false);
    expect(strip.contains(map)).toBe(false);
    // Колонка масштаба там, где плашка её обходит.
    expect(MAP).toMatch(/position: 'absolute', left: 12, top: 12/);
  });
});
