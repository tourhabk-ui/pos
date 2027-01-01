/**
 * Расстояние до места на карточке каталога. Эталоны не выдумываем:
 * точный нулевой кейс ПК→ПК, симметрия и порядок величины.
 */

import { describe, it, expect } from 'vitest';
import { distanceKm } from '@/components/routes/place-horizons';
import { PK as TILE_ANCHOR } from '@/components/routes/useAnchor';
import { PETROPAVLOVSK_ANCHOR } from '@/lib/search/places-facets';
import { distanceToCity } from '@/lib/places/distance-to-city';

const PK = { lat: 53.0195, lng: 158.6505 };
const KLYUCHEVSKAYA = { lat: 56.056, lng: 160.642 };

describe('расстояние до места', () => {
  it('ПК → ПК: дистанция 0', () => {
    expect(distanceKm(PK, PK)).toBe(0);
  });

  it('дистанция симметрична и целая', () => {
    const d = distanceKm(PK, KLYUCHEVSKAYA);
    expect(d).toBe(distanceKm(KLYUCHEVSKAYA, PK));
    expect(Number.isInteger(d)).toBe(true);
    expect(d).toBeGreaterThan(300);
    expect(d).toBeLessThan(400);
  });
});

describe('плитка, фильтр «рядом» и страница места называют одно число', () => {
  // 01.01: плитка Авачинского писала 29 км, его страница — 30; из 200 мест
  // каталога числа расходились у 171 — точек отсчёта было две.
  it.each([
    ['Авачинский вулкан', 53.255, 158.836],
    ['Ключевская сопка', 56.056, 160.642],
    ['место в самом городе', 53.0136, 158.6555],
  ])('%s', (_name, lat, lng) => {
    const tile = distanceKm(TILE_ANCHOR, { lat, lng });
    expect(distanceToCity(lat, lng)?.label).toBe(`${tile.toLocaleString('ru-RU')} км по прямой`);
    expect(distanceKm(PETROPAVLOVSK_ANCHOR, { lat, lng })).toBe(tile);
    expect(tile).toBeGreaterThan(0);
  });
});
