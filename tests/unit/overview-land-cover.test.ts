/**
 * Подложка суши обзора: без прямого края в кадре зума 4, не восточнее 180°,
 * на рельефе закрывает заливку тайлов без высот и не накрывает Камчатку.
 */
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { OVERVIEW_LAYER_MAXZOOM, oceanUnderAnchor, vedarMapPalette } from '@/lib/map/vedar-style';
import {
  OVERVIEW_RELIEF_COVER_EAST,
  OVERVIEW_SCHEME_LAND,
  RELIEF_COVER_LAYER_ID,
  SCHEME_LAND_LAYER_ID,
  applyOverviewLandCover,
  landCoverCrossesAntimeridian,
  overviewLandCover,
  overviewOceanId,
  type OverviewLandCover,
  type OverviewLandCoverMap,
} from '@/lib/map/overview-land-cover';

function corners(cover: OverviewLandCover, role: 'scheme' | 'relief'): [number, number][] {
  const feature = cover.features.find((f) => f.properties.role === role);
  return feature?.geometry.coordinates[0] ?? [];
}

describe('геометрия подложки суши', () => {
  const cover = overviewLandCover();

  it('схема доходит до 180° и не дальше, края снаружи кадра зума 4', () => {
    const pts = corners(cover, 'scheme');
    expect(pts.some(([lon]) => lon === 180)).toBe(true);
    expect(landCoverCrossesAntimeridian(cover)).toBe(false);
    expect(OVERVIEW_SCHEME_LAND.west).toBeLessThanOrEqual(135);
    expect(OVERVIEW_SCHEME_LAND.south).toBeLessThanOrEqual(41);
    expect(OVERVIEW_SCHEME_LAND.north).toBeGreaterThanOrEqual(72);
    expect(pts.every(([lon]) => lon <= 180)).toBe(true);
  });

  it('рельеф закрывает полосу 146.25–155° и не заходит на Камчатку', () => {
    const pts = corners(cover, 'relief');
    const lons = pts.map(([lon]) => lon);
    expect(Math.min(...lons)).toBeLessThanOrEqual(146.25);
    expect(Math.max(...lons)).toBe(OVERVIEW_RELIEF_COVER_EAST);
    expect(OVERVIEW_RELIEF_COVER_EAST).toBeLessThanOrEqual(155.5);
    expect(OVERVIEW_RELIEF_COVER_EAST).toBeGreaterThanOrEqual(155);
    expect(pts.every(([lon]) => lon <= 180)).toBe(true);
  });

  it('в карте больше нет прямоугольников с краем 146.2°', () => {
    const src = readFileSync(join(process.cwd(), 'components/shared/VedarMap.tsx'), 'utf-8');
    expect(src).not.toMatch(/146\.2/);
    expect(src).not.toMatch(/59\.6/);
  });
});

/** Карта-двойник: порядок слоёв настоящий, снизу вверх. */
function stubMap(order: string[]) {
  const specs = new Map<string, Record<string, unknown>>(order.map((id) => [id, { id }]));
  const sources = new Set<string>();
  const paints = new Map<string, unknown>();
  const visibility = new Map<string, unknown>();
  const put = (id: string, before?: string) => {
    if (order.includes(id)) order.splice(order.indexOf(id), 1);
    if (before === undefined) order.push(id); else order.splice(order.indexOf(before), 0, id);
  };
  const map: OverviewLandCoverMap = {
    getLayer: (id) => specs.get(id),
    getLayersOrder: () => [...order],
    getSource: (id) => (sources.has(id) ? {} : undefined),
    setPaintProperty: (layer, _prop, value) => { paints.set(layer, value); },
    setLayoutProperty: (layer, _prop, value) => { visibility.set(layer, value); },
    addSource: (id) => { if (sources.has(id)) throw new Error('источник уже есть'); sources.add(id); },
    addLayer: (layer, before) => { specs.set(String(layer.id), layer); put(String(layer.id), before); },
    moveLayer: (id, before) => put(id, before),
  };
  return { map, order, specs, paints, visibility };
}

/** Снизу вверх: фон, вода с z8, рельеф, обзорный океан до z8, пустые квадраты. */
const OVERVIEW = ['bg', 'vedar-ocean-under', 'relief', 'hillshade', 'vedar-ocean', 'vedar-ocean-void', 'route'];
/** Карта открыта на районе: обзор с океаном подложен соседом. */
const DISTRICT = ['bg', 'vedar-ocean-under-krai-overview', 'relief', 'vedar-ocean-krai-overview', 'relief-krai-overview', 'osm-wood', 'vedar-ocean-void-krai-overview', 'route'];

describe('суша не закрашивает море', () => {
  it.each([['обзор', OVERVIEW], ['район', DISTRICT]])('%s: на схеме суша под обеими заливками воды', (_name, layers) => {
    const { map, order } = stubMap([...layers]);
    expect(applyOverviewLandCover(map, 'light', 'scheme')).toBe(true);
    const land = order.indexOf(SCHEME_LAND_LAYER_ID);
    expect(land).toBe(order.indexOf('bg') + 1);
    for (const water of order.filter((id) => id.startsWith('vedar-ocean'))) {
      expect(order.indexOf(water)).toBeGreaterThan(land);
    }
  });

  it.each([['обзор', OVERVIEW], ['район', DISTRICT]])('%s: крышка рельефа — под обзорным океаном и кончается вместе с ним', (_name, layers) => {
    const { map, order, specs } = stubMap([...layers]);
    applyOverviewLandCover(map, 'light', 'relief');
    const ocean = overviewOceanId(order) ?? '';
    expect(order.indexOf(RELIEF_COVER_LAYER_ID)).toBe(order.indexOf(ocean) - 1);
    expect(specs.get(RELIEF_COVER_LAYER_ID)?.maxzoom).toBe(OVERVIEW_LAYER_MAXZOOM);
  });

  it('океана в карте нет — берег вырезать нечем, подложки нет', () => {
    const { map, order } = stubMap(['bg', 'relief', 'osm-wood', 'route']);
    expect(applyOverviewLandCover(map, 'light', 'scheme')).toBe(false);
    expect(order).toEqual(['bg', 'relief', 'osm-wood', 'route']);
  });

  it('вода соседа, пришедшая позже, ложится над сушей', () => {
    const { map, order } = stubMap([...OVERVIEW]);
    applyOverviewLandCover(map, 'light', 'scheme');
    expect(oceanUnderAnchor(order)).toBe('vedar-ocean-under');
  });
});

describe('подложка называет основу', () => {
  it('схема, рельеф и спутник', () => {
    const { map, visibility, paints, order } = stubMap([...OVERVIEW]);
    applyOverviewLandCover(map, 'light', 'scheme');
    expect([visibility.get(SCHEME_LAND_LAYER_ID), visibility.get(RELIEF_COVER_LAYER_ID)]).toEqual(['visible', 'none']);
    expect(paints.get(SCHEME_LAND_LAYER_ID)).toBe(vedarMapPalette('light').landHint);
    const first = [...order];
    applyOverviewLandCover(map, 'dark', 'relief');
    expect([visibility.get(SCHEME_LAND_LAYER_ID), visibility.get(RELIEF_COVER_LAYER_ID)]).toEqual(['none', 'visible']);
    applyOverviewLandCover(map, 'dark', 'satellite');
    expect([visibility.get(SCHEME_LAND_LAYER_ID), visibility.get(RELIEF_COVER_LAYER_ID)]).toEqual(['none', 'none']);
    // Повтор не плодит слоёв и не меняет порядок.
    expect(order).toEqual(first);
  });

  it('отказ укладки назван в логе, а не считается успехом', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { map } = stubMap([...OVERVIEW]);
    map.addSource = () => { throw new Error('стиль ещё не готов'); };
    expect(applyOverviewLandCover(map, 'light', 'scheme')).toBe(false);
    expect(String(err.mock.calls[0]?.[0])).toContain('подложка суши обзора не легла');
    err.mockRestore();
  });
});
