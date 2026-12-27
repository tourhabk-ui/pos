/**
 * Подложка суши обзора: без прямого края в кадре зума 4, не восточнее 180°,
 * на рельефе закрывает заливку тайлов без высот и не накрывает Камчатку.
 */
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { vedarMapPalette } from '@/lib/map/vedar-style';
import {
  OVERVIEW_RELIEF_COVER_EAST,
  OVERVIEW_SCHEME_LAND,
  RELIEF_COVER_LAYER_ID,
  SCHEME_LAND_LAYER_ID,
  applyOverviewLandCover,
  landCoverCrossesAntimeridian,
  overviewLandCover,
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

function stubMap(opts?: { ocean?: boolean; existing?: boolean }) {
  const layers = new Set<string>(['bg']);
  if (opts?.ocean !== false) layers.add('vedar-ocean');
  const sources = new Map<string, { data: OverviewLandCover | null; setData: (d: OverviewLandCover) => void }>();
  const added: Array<{ id: string; before?: string }> = [];
  const paints: Array<{ layer: string; value: unknown }> = [];
  const layouts: Array<{ layer: string; value: unknown }> = [];
  const moved: string[] = [];
  let setDataCalls = 0;
  if (opts?.existing) {
    sources.set('vedar-map-mainland-continue', {
      data: null,
      setData(d) { this.data = d; setDataCalls += 1; },
    });
    layers.add(SCHEME_LAND_LAYER_ID);
    layers.add(RELIEF_COVER_LAYER_ID);
  }
  const map: OverviewLandCoverMap = {
    getLayer: (id) => (layers.has(id) ? { id } : undefined),
    getSource: (id) => sources.get(id),
    setPaintProperty: (layer, _prop, value) => { paints.push({ layer, value }); },
    setLayoutProperty: (layer, _prop, value) => { layouts.push({ layer, value }); },
    setFilter: () => {},
    addSource: (id, spec) => {
      sources.set(id, { data: spec.data, setData(d) { this.data = d; setDataCalls += 1; } });
    },
    addLayer: (layer, before) => {
      layers.add(String(layer.id));
      added.push({ id: String(layer.id), before });
    },
    moveLayer: (id) => { moved.push(id); },
  };
  return { map, added, paints, layouts, moved, sources, setDataCalls: () => setDataCalls };
}

describe('подложка ложится под океан и называет основу', () => {
  it('без готового фона не рисует и не молчит успехом', () => {
    const { map, added } = stubMap();
    (map.getLayer as (id: string) => unknown) = () => undefined;
    expect(applyOverviewLandCover(map, 'light', 'scheme')).toBe(false);
    expect(added).toEqual([]);
  });

  it('на схеме суша видна, рельефная крышка скрыта, оба слоя под океаном', () => {
    const { map, added, paints, layouts } = stubMap();
    expect(applyOverviewLandCover(map, 'light', 'scheme')).toBe(true);
    expect(paints.find((p) => p.layer === 'bg')?.value).toBe(vedarMapPalette('light').water);
    expect(added.map((a) => a.before)).toEqual(['vedar-ocean', 'vedar-ocean']);
    expect(layouts.find((l) => l.layer === SCHEME_LAND_LAYER_ID)?.value).toBe('visible');
    expect(layouts.find((l) => l.layer === RELIEF_COVER_LAYER_ID)?.value).toBe('none');
    expect(paints.find((p) => p.layer === SCHEME_LAND_LAYER_ID)?.value).toBe(vedarMapPalette('light').landHint);
  });

  it('на рельефе крышка видна, схема скрыта; на спутнике скрыты обе', () => {
    const relief = stubMap();
    applyOverviewLandCover(relief.map, 'dark', 'relief');
    expect(relief.layouts.find((l) => l.layer === RELIEF_COVER_LAYER_ID)?.value).toBe('visible');
    expect(relief.layouts.find((l) => l.layer === SCHEME_LAND_LAYER_ID)?.value).toBe('none');
    expect(relief.paints.find((p) => p.layer === RELIEF_COVER_LAYER_ID)?.value).toBe(vedarMapPalette('dark').landHint);

    const sat = stubMap();
    applyOverviewLandCover(sat.map, 'dark', 'satellite');
    expect(sat.layouts.every((l) => l.value === 'none')).toBe(true);
  });

  it('уже лежащий источник обновляет данные и цвет, а не плодит второй', () => {
    const { map, added, sources, setDataCalls, moved } = stubMap({ existing: true });
    expect(applyOverviewLandCover(map, 'dark', 'scheme')).toBe(true);
    expect(added).toEqual([]);
    expect(setDataCalls()).toBe(1);
    expect(sources.get('vedar-map-mainland-continue')?.data?.features).toHaveLength(2);
    expect(moved).toEqual([SCHEME_LAND_LAYER_ID, RELIEF_COVER_LAYER_ID]);
  });

  it('отказ укладки назван в логе, а не считается успехом', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { map } = stubMap();
    map.addSource = () => { throw new Error('стиль ещё не готов'); };
    expect(applyOverviewLandCover(map, 'light', 'scheme')).toBe(false);
    expect(err).toHaveBeenCalled();
    expect(String(err.mock.calls[0]?.[0])).toContain('подложка суши обзора не легла');
    err.mockRestore();
  });
});
