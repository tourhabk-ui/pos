import { describe, it, expect } from 'vitest';
import { createEmptyFacetState, evaluateFacets } from '@/lib/search/facets';
import {
  PETROPAVLOVSK_ANCHOR,
  PLACES_QUICK_PRESETS,
  PLACES_SORT_OPTIONS,
  buildPlacesFacetSpecs,
  computeMajorLocationTypes,
  matchPlaceSearch,
  normalizedPlaceLocationType,
  parsePlacesFacetStateFromParams,
  serializePlacesFacetStateToParams,
  sortPlaces,
  type PlaceFacetItem,
} from '@/lib/search/places-facets';
import { catalogQueryRobotsMeta, CATALOG_QUERY_ROBOTS } from '@/lib/seo/catalog-query-robots';

function makePlace(over: Partial<PlaceFacetItem> & { id: string; title: string }): PlaceFacetItem {
  return {
    description: '',
    category: 'vulkani',
    locationType: 'volcano',
    zone: 'avachinsky',
    lat: 53.25,
    lng: 158.83,
    tourCount: 0,
    placeTours: 0,
    minTourPrice: null,
    isOpen: null,
    ...over,
  };
}

const SAMPLE_PLACES: PlaceFacetItem[] = [
  makePlace({ id: 'p1', title: 'Вулкан Авачинский', locationType: 'volcano', zone: 'avachinsky', lat: 53.255, lng: 158.836, tourCount: 5, minTourPrice: 12000 }),
  makePlace({ id: 'p2', title: 'Вулкан Горелый', locationType: 'volcano', zone: 'avachinsky', lat: 52.558, lng: 158.03, tourCount: 3, minTourPrice: 10500 }),
  makePlace({ id: 'p3', title: 'Вулкан Ключевской', locationType: 'volcano', zone: 'northern', lat: 56.056, lng: 160.642, tourCount: 1, minTourPrice: 95000 }),
  makePlace({ id: 'p4', title: 'Малкинские источники', locationType: 'hot_spring', zone: 'western', lat: 53.32, lng: 157.53, tourCount: 2, minTourPrice: 8000 }),
  makePlace({ id: 'p5', title: 'Паратунские источники', locationType: 'hot_spring', zone: 'avachinsky', lat: 52.96, lng: 158.25, tourCount: 0 }),
  makePlace({ id: 'p6', title: 'Дачные источники', locationType: 'hot_spring', zone: 'avachinsky', lat: 52.53, lng: 158.19, tourCount: 0 }),
  // Редкие типы (<3 мест) — должны сгруппироваться в «Другое»
  makePlace({ id: 'p7', title: 'Долина гейзеров', locationType: 'geyser', zone: 'eastern', lat: 54.43, lng: 160.14, tourCount: 4, minTourPrice: 75000 }),
  makePlace({ id: 'p8', title: 'Халактырский пляж', locationType: 'beach', zone: 'avachinsky', lat: 53.00, lng: 158.86, tourCount: 1, minTourPrice: 6000 }),
  makePlace({ id: 'p9', title: 'Остров Беринга', locationType: 'island', zone: 'commander', lat: 55.1, lng: 166.0, tourCount: 0 }),
];

describe('lib/search/places-facets', () => {
  it('строит фасеты без пустой «Сложности», без «Только открытые», без «Проверенный оператор» и без размера группы', () => {
    const specs = buildPlacesFacetSpecs(SAMPLE_PLACES);
    const ids = specs.map((s) => s.id);
    expect(ids).toEqual(['self_guided', 'kids', 'access', 'zone', 'location_type', 'top16', 'has_tours', 'radius']);
    const labels = specs.map((s) => s.label).join(' ');
    expect(labels).not.toMatch(/Сложност|Проверенн|групп|ООПТ|235-ФЗ|Открыт/i);
  });

  it('группирует типы locationType с <3 местами в «Другое» (other)', () => {
    const major = computeMajorLocationTypes(SAMPLE_PLACES);
    expect(major.has('volcano')).toBe(true);
    expect(major.has('hot_spring')).toBe(true);
    expect(major.has('geyser')).toBe(false);
    expect(major.has('beach')).toBe(false);
    expect(major.has('island')).toBe(false);

    expect(normalizedPlaceLocationType('volcano', major)).toBe('volcano');
    expect(normalizedPlaceLocationType('geyser', major)).toBe('other');
    expect(normalizedPlaceLocationType('beach', major)).toBe('other');
    expect(normalizedPlaceLocationType(null, major)).toBe('other');

    const specs = buildPlacesFacetSpecs(SAMPLE_PLACES);
    const ev = evaluateFacets(SAMPLE_PLACES, specs, createEmptyFacetState('recommended'), matchPlaceSearch);
    const locOpts = ev.resolvedOptions.location_type;
    expect(locOpts.map((o) => o.value)).toEqual(['volcano', 'hot_spring', 'other']);
    expect(locOpts.find((o) => o.value === 'other')?.label).toBe('Другое');
    expect(locOpts.find((o) => o.value === 'other')?.count).toBe(3);
  });

  it('корректно считает перекрёстные счётчики и фильтрует по району, типу, турам и радиусу', () => {
    const specs = buildPlacesFacetSpecs(SAMPLE_PLACES, PETROPAVLOVSK_ANCHOR);

    // Фильтр «Авачинская» + «Есть туры»
    const st = createEmptyFacetState('recommended');
    st.multi.zone = ['avachinsky'];
    st.booleans.has_tours = true;
    const ev = evaluateFacets(SAMPLE_PLACES, specs, st, matchPlaceSearch);
    expect(ev.filtered.map((p) => p.id)).toEqual(['p1', 'p2', 'p8']);
    expect(ev.activeCount).toBe(2);
    // Перекрёстный счётчик: в «Северная» с турами есть 1 место (p3)
    expect(ev.optionCounts.zone.northern).toBe(1);
    expect(ev.optionCounts.zone.western).toBe(1);

    // Радиус до 50 км от Петропавловска
    const stRad = createEmptyFacetState('recommended');
    stRad.single.radius = '50';
    const evRad = evaluateFacets(SAMPLE_PLACES, specs, stRad, matchPlaceSearch);
    expect(evRad.filtered.map((p) => p.id)).toContain('p1');
    expect(evRad.filtered.map((p) => p.id)).toContain('p5');
    expect(evRad.filtered.map((p) => p.id)).toContain('p8');
    expect(evRad.filtered.map((p) => p.id)).not.toContain('p3'); // Ключевской далеко
    expect(evRad.filtered.map((p) => p.id)).not.toContain('p9'); // Командоры далеко
  });

  it('быстрые пресеты (Вулканы, Горячие источники, Рядом с Петропавловском, С турами) включаются и выключаются', () => {
    expect(PLACES_QUICK_PRESETS.map((p) => p.label)).toEqual([
      'Популярные (Топ-16 МЧС)',
      'Вулканы',
      'Горячие источники',
      'Рядом с Петропавловском',
      'С турами',
      'Сам, без тура',
      'С детьми',
    ]);
    let st = createEmptyFacetState('recommended');
    for (const preset of PLACES_QUICK_PRESETS) {
      expect(preset.isActive(st)).toBe(false);
      st = preset.toggle(st);
      expect(preset.isActive(st)).toBe(true);
      st = preset.toggle(st);
      expect(preset.isActive(st)).toBe(false);
    }
  });

  it('сортировка: Рекомендуем, С турами, Рядом, По названию', () => {
    expect(PLACES_SORT_OPTIONS.map((o) => o.label)).toEqual([
      'Рекомендуем',
      'С турами',
      'Рядом',
      'По названию',
    ]);

    const byTours = sortPlaces(SAMPLE_PLACES, 'with_tours');
    expect(byTours[0].id).toBe('p1'); // 5 туров
    expect(byTours[1].id).toBe('p7'); // 4 тура

    const byNear = sortPlaces(SAMPLE_PLACES, 'near', PETROPAVLOVSK_ANCHOR);
    expect(byNear[0].id).toBe('p8'); // Халактырский пляж ~14 км
    expect(byNear[byNear.length - 1].id).toBe('p9'); // Командоры дальше всех

    const byTitle = sortPlaces(SAMPLE_PLACES, 'title');
    expect(byTitle[0].title).toBe('Вулкан Авачинский');
  });

  it('поиск по названию, району и типу нормализует ё/е', () => {
    expect(matchPlaceSearch(SAMPLE_PLACES[0], 'авачинская')).toBe(true);
    expect(matchPlaceSearch(SAMPLE_PLACES[1], 'горелый вулкан')).toBe(true);
    expect(matchPlaceSearch(SAMPLE_PLACES[3], 'западная источники')).toBe(true);
    expect(matchPlaceSearch(SAMPLE_PLACES[0], 'командоры')).toBe(false);
  });

  it('URL сериализация/десериализация: чистый сброс даёт пустой query, запрещённые параметры игнорируются', () => {
    const empty = createEmptyFacetState('recommended');
    expect(serializePlacesFacetStateToParams(empty).toString()).toBe('');

    const parsed = parsePlacesFacetStateFromParams({
      q: 'вулкан',
      zone: 'avachinsky,northern',
      location_type: 'volcano',
      has_tours: '1',
      radius: '50',
      sort: 'with_tours',
      difficulty: 'easy',
      verified_only: '1',
    });
    expect(parsed.search).toBe('вулкан');
    expect(parsed.multi.zone).toEqual(['avachinsky', 'northern']);
    expect(parsed.multi.location_type).toEqual(['volcano']);
    expect(parsed.booleans.has_tours).toBe(true);
    expect(parsed.single.radius).toBe('50');
    expect(parsed.sort).toBe('with_tours');
    expect(parsed.multi.difficulty).toBeUndefined();
    expect(parsed.booleans.verified_only).toBeUndefined();

    const qs = serializePlacesFacetStateToParams(parsed).toString();
    expect(qs).toContain('zone=avachinsky%2Cnorthern');
    expect(qs).toContain('has_tours=1');
    expect(qs).not.toContain('difficulty');
    expect(qs).not.toContain('verified_only');
  });

  it('SEO: catalogQueryRobotsMeta для /places закрывает любой query кроме одиночного ?page=N', () => {
    expect(catalogQueryRobotsMeta({})).toEqual({});
    expect(catalogQueryRobotsMeta({ page: '2' })).toEqual({});
    expect(catalogQueryRobotsMeta({ zone: 'avachinsky' })).toEqual({ robots: CATALOG_QUERY_ROBOTS });
    expect(catalogQueryRobotsMeta({ location_type: 'volcano' })).toEqual({ robots: CATALOG_QUERY_ROBOTS });
    expect(catalogQueryRobotsMeta({ page: '2', zone: 'northern' })).toEqual({ robots: CATALOG_QUERY_ROBOTS });
    expect(catalogQueryRobotsMeta({ utm_source: 'vk' })).toEqual({ robots: CATALOG_QUERY_ROBOTS });
  });
});
