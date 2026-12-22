import { describe, expect, it } from 'vitest';
import {
  MCHS_TOP16_PLACES,
  MCHS_TOP16_SLUGS,
  isMchsTop16Slug,
  mchs2026StatsWords,
  mchsTop16LlmsParagraph,
  mchsTop16PlaceLine,
} from '@/lib/mchs-top16';
import {
  buildPlacesFacetSpecs,
  parsePlacesFacetStateFromParams,
  serializePlacesFacetStateToParams,
  PLACES_QUICK_PRESETS,
} from '@/lib/search/places-facets';
import { evaluateFacets } from '@/lib/search/facets';

describe('mchs-top16', () => {
  it('17 уникальных слагов (пункт «Авачинская и Русская бухты» — две бухты)', () => {
    expect(MCHS_TOP16_SLUGS).toHaveLength(17);
    expect(new Set(MCHS_TOP16_SLUGS).size).toBe(17);
    expect(MCHS_TOP16_SLUGS).toContain('avachinskaya-buhta');
    expect(MCHS_TOP16_SLUGS).toContain('buhta-russkaya');
  });

  it('isMchsTop16Slug', () => {
    expect(isMchsTop16Slug('vulkan-gorelyj')).toBe(true);
    expect(isMchsTop16Slug('vulkan-ploskij-tolbachik')).toBe(false);
    expect(isMchsTop16Slug(null)).toBe(false);
    expect(isMchsTop16Slug(undefined)).toBe(false);
  });

  it('строка и llms-абзац несут проверяемые цифры и все 17 ссылок', () => {
    expect(mchs2026StatsWords()).toBe('2 293 группы, 22 563 туриста');
    expect(mchsTop16PlaceLine()).toContain('Топ-16 популярных маршрутов Камчатки по данным МЧС за 2026 год');
    const p = mchsTop16LlmsParagraph();
    expect(p).toContain('4 582');
    for (const s of MCHS_TOP16_PLACES) expect(p).toContain('/places/' + s.slug + ')');
  });
});

describe('фильтр «Топ-16 МЧС» на /places', () => {
  const items = [
    ...MCHS_TOP16_SLUGS.map((slug, i) => ({
      id: String(i), title: slug, description: '', category: 'nature', lat: 53, lng: 158, urlSlug: slug,
    })),
    { id: 'x', title: 'Другое', description: '', category: 'nature', lat: 53, lng: 158, urlSlug: 'vulkan-ploskij-tolbachik' },
    { id: 'y', title: 'Без слага', description: '', category: 'nature', lat: 53, lng: 158, urlSlug: null },
  ];

  it('?top16=1 оставляет ровно 17 мест списка', () => {
    const state = parsePlacesFacetStateFromParams({ top16: '1' });
    expect(state.booleans.top16).toBe(true);
    const specs = buildPlacesFacetSpecs(items);
    const ev = evaluateFacets(items, specs, state);
    expect(ev.filtered).toHaveLength(17);
    expect(ev.filtered.every((it) => isMchsTop16Slug(it.urlSlug))).toBe(true);
  });

  it('без параметра фильтр не действует, адрес сериализуется обратно', () => {
    const specs = buildPlacesFacetSpecs(items);
    const none = parsePlacesFacetStateFromParams({});
    expect(evaluateFacets(items, specs, none).filtered).toHaveLength(items.length);
    const on = parsePlacesFacetStateFromParams(new URLSearchParams('top16=1&kids=1'));
    expect(serializePlacesFacetStateToParams(on).get('top16')).toBe('1');
    expect(serializePlacesFacetStateToParams(none).has('top16')).toBe(false);
  });

  it('есть быстрый пресет', () => {
    expect(PLACES_QUICK_PRESETS.some((p) => p.id === 'top16')).toBe(true);
  });
});
