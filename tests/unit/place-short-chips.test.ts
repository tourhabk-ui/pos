/**
 * Чипы «Коротко» на первом экране (PR 2): только записанные факты,
 * без дубля героя и без «у нас не записано».
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { shortChipsFor } from '@/components/places/place-short-chips';
import type { PlaceSafety } from '@/components/places/types';

const emptySafety = (over: Partial<PlaceSafety> = {}): PlaceSafety => ({
  source: 'manual',
  difficultyLevel: null,
  altitudeM: null,
  altitudeDiffM: null,
  distanceKm: null,
  terrainType: null,
  nearestMedicalKm: null,
  emergencyAccess: null,
  phoneRangerMches: null,
  satCommunicatorRequired: null,
  rulesRequired: null,
  weatherThreshold: null,
  hazardTypes: [],
  capacityPerDay: null,
  optimalGroupSize: null,
  openFromDate: null,
  openToDate: null,
  requiredGear: [],
  connectivity: null,
  registrationRequired: false,
  medicalInfo: null,
  ...over,
});

describe('shortChipsFor', () => {
  it('без данных — пустой список (заголовка не будет)', () => {
    expect(shortChipsFor({ zone: null, safety: emptySafety() })).toEqual([]);
  });

  it('зона, рельеф, лимит, регистрация, опасности — как записано', () => {
    const chips = shortChipsFor({
      zone: 'avachinsky',
      safety: emptySafety({
        terrainType: 'water',
        capacityPerDay: 30,
        registrationRequired: true,
        hazardTypes: ['bears', 'no_signal'],
      }),
    });
    expect(chips.map((c) => c.text)).toEqual([
      'Авачинский',
      'Водоём',
      'лимит 30 человек в сутки',
      'нужна регистрация в МЧС',
      'Медведи',
      'Нет связи',
    ]);
  });

  it('высота и сложность не дублируют герой, если он их уже показал', () => {
    const safety = emptySafety({ altitudeM: 1200, difficultyLevel: 3 });
    const hidden = shortChipsFor({
      zone: null,
      safety,
      shownInHero: ['высота', 'сложность'],
    });
    expect(hidden).toEqual([]);
    const shown = shortChipsFor({ zone: null, safety });
    expect(shown.map((c) => c.text)).toEqual(['1\u00a0200 м'.replace('\u00a0', '\u00a0'), 'Средний']);
  });

  it('пустые сложность и медпомощь не становятся чипом «не записано»', () => {
    const chips = shortChipsFor({ zone: null, safety: emptySafety() });
    expect(chips.some((c) => /не записан/.test(c.text))).toBe(false);
  });

  it('длинный сезон в чип не идёт — это абзац раздела «Что знать»', () => {
    const chips = shortChipsFor({
      zone: null,
      safety: emptySafety(),
      bestSeason: 'Лучше всего с июля по сентябрь, когда море спокойнее и тропы просыхают после паводка.',
    });
    expect(chips).toEqual([]);
    const short = shortChipsFor({
      zone: null,
      safety: emptySafety(),
      bestSeason: 'июль–сентябрь',
    });
    expect(short.map((c) => c.text)).toEqual(['июль–сентябрь']);
  });

  it('латиница зоны без подписи не показывается', () => {
    expect(shortChipsFor({ zone: 'xyz', safety: emptySafety() })).toEqual([]);
  });
});

describe('разметка', () => {
  it('без стекла и blur', () => {
    const src = readFileSync(join(process.cwd(), 'components/places/PlaceShortChips.tsx'), 'utf-8');
    expect(src).not.toMatch(/backdrop-blur|backdrop-filter|glass/);
  });
});
