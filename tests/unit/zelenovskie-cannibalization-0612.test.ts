// @vitest-environment node
/**
 * Каннибализация «Зеленовские озерки» (06.12): гид в llms.txt,
 * уникальный H1 только у карточки места, перелинковка на месте,
 * title/description/H1 гида не менялись.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { landingBySlug, LANDING_CROSS_LINKS } from '@/lib/landings/landings';
import { PLACE_SEARCH_META, placeSearchMeta } from '@/lib/seo/place-search-meta';
import { placeVisibleHeading } from '@/lib/seo/place-heading';
import { placeHeading } from '@/lib/seo/h1-templates';

const LLMS_SRC = readFileSync(join(process.cwd(), 'lib/mcp/llms-full.ts'), 'utf8');
const GUIDE_PATH = '/zelenovskie-ozerki';
const PLACE_PATH = '/places/zelenovskie-ozerki';
const CARD_H1 = 'Зеленовские озерки: источники у Раздольного';

function navBlock(): string {
  const start = LLMS_SRC.indexOf('## Основные страницы');
  const end = LLMS_SRC.indexOf('## AI-ассистент Кузьмич', start);
  expect(start).toBeGreaterThan(0);
  expect(end).toBeGreaterThan(start);
  return LLMS_SRC.slice(start, end);
}

describe('llms.txt: гид Зеленовских озерков', () => {
  it('в «Основных страницах» есть посадочная /zelenovskie-ozerki', () => {
    expect(navBlock()).toContain('[Зеленовские озерки](${BASE}/zelenovskie-ozerki)');
  });

  it('в «Коммерческих запросах» гид стоит рядом с карточкой места', () => {
    const start = LLMS_SRC.indexOf('## Коммерческие запросы');
    const end = LLMS_SRC.indexOf('## Основные страницы', start);
    const block = LLMS_SRC.slice(start, end);
    expect(block).toContain('${BASE}/zelenovskie-ozerki');
    expect(block).toContain('${BASE}/places/zelenovskie-ozerki');
  });
});

describe('H1 карточки /places/zelenovskie-ozerki', () => {
  it('явный h1 только у этого слага и совпадает с уже опубликованным title', () => {
    const meta = placeSearchMeta('zelenovskie-ozerki')!;
    expect(meta.h1).toBe(CARD_H1);
    expect(meta.title).toBe(CARD_H1);
    expect(meta.description).toMatch(/37 км.*северо-западу/);
    const withH1 = Object.entries(PLACE_SEARCH_META).filter(([, m]) => m.h1);
    expect(withH1.map(([slug]) => slug)).toEqual(['zelenovskie-ozerki']);
  });

  it('placeVisibleHeading подставляет override только для этого слага', () => {
    expect(placeVisibleHeading({
      ownHeading: placeSearchMeta('zelenovskie-ozerki')?.h1,
      name: 'Зеленовские озерки',
      ooptMain: false,
    })).toBe(CARD_H1);
    expect(placeVisibleHeading({
      ownHeading: placeSearchMeta('razdolie-kamchatki')?.h1,
      name: 'Раздолье Камчатки',
      ooptMain: false,
    })).toBe('Раздолье Камчатки');
    expect(placeVisibleHeading({
      ownHeading: placeSearchMeta('razdolie-kamchatki')?.h1,
      name: 'Раздолье Камчатки',
      ooptMain: false,
    })).toBe(placeHeading('Раздолье Камчатки', false));
    expect(placeVisibleHeading({
      ownHeading: placeSearchMeta('zelenovskie-ozerki')?.h1,
      name: 'Зеленовские озерки',
      ooptMain: true,
      landingHeading: 'Посадочный заголовок',
    })).toBe('Посадочный заголовок');
  });

  it('карточка места вызывает placeVisibleHeading, а не голый placeHeading', () => {
    const src = readFileSync(join(process.cwd(), 'app/places/[id]/_PlaceDetailClient.tsx'), 'utf8');
    expect(src).toContain('placeVisibleHeading({');
    expect(readFileSync(join(process.cwd(), 'app/places/[id]/page.tsx'), 'utf8')).toMatch(/ownHeading=\{placeSearchMeta\(canonicalId\)\?\.h1/);
    expect(src).not.toMatch(/heading=\{landingHeading \?\? placeHeading\(/);
  });
});

describe('гид /zelenovskie-ozerki не менял title и H1', () => {
  it('H1 и title посадочной остаются прежними', () => {
    const l = landingBySlug('zelenovskie-ozerki');
    expect(l.h1).toBe('Зеленовские озерки');
    expect(l.title).toBe('Зеленовские озерки: как добраться и чем отличаются');
    expect(l.path).toBe(GUIDE_PATH);
  });
});

describe('перелинковка гида и карточки', () => {
  it('карточка ведёт на гид, гид ссылается на карточку', () => {
    expect(LANDING_CROSS_LINKS[PLACE_PATH].href).toBe(GUIDE_PATH);
    const text = `${landingBySlug('zelenovskie-ozerki').before}\n${landingBySlug('zelenovskie-ozerki').after}`;
    expect(text).toContain('](/places/zelenovskie-ozerki)');
  });
});
