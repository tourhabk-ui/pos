import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  createEmptyFacetState,
  evaluateFacets,
  parseFacetStateFromParams,
  serializeFacetStateToParams,
} from '@/lib/search/facets';
import {
  CATALOG_QUICK_PRESETS,
  buildCatalogFacetSpecs,
  computeTourPartyBuckets,
  isTourKidsFriendly,
  type CatalogFacetTour,
} from '@/lib/search/catalog-facets';
import {
  PLACES_QUICK_PRESETS,
  buildPlacesFacetSpecs,
  isPlaceKidsFriendly,
  isPlaceSelfGuided,
  parsePlacesFacetStateFromParams,
  placeAccessModes,
  serializePlacesFacetStateToParams,
  type PlaceFacetItem,
} from '@/lib/search/places-facets';
import {
  CatalogTravelerPartyCard,
  PlacesTravelerPartyCard,
} from '@/components/search/facets/TravelerPartyCard';
import { CATALOG_QUERY_ROBOTS, catalogQueryRobotsMeta } from '@/lib/seo/catalog-query-robots';

const SAMPLE_TOURS: CatalogFacetTour[] = [
  {
    id: 1,
    title: 'Прогулка по Авачинской бухте',
    description: 'Лёгкий морской маршрут для всей семьи.',
    short_description: 'Подходит для отдыха с детьми',
    base_price: 9000,
    activity_type: 'boat_trip',
    location_type: 'bay',
    location_name: 'Авачинская бухта',
    duration_hours: 5,
    duration_type: 'day',
    multi_day_count: null,
    difficulty: 'easy',
    included: ['Гид', 'Питание'],
    season_start: '2026-06-01',
    season_end: '2026-09-30',
    operator_id: 'op-1',
    operator_name: 'Камчатка Море',
    has_availability: true,
    party_buckets: computeTourPartyBuckets({ minParticipants: 1, maxParticipants: 12 }),
  },
  {
    id: 2,
    title: 'Джип-тур на Мутновский на 4 места',
    description: 'Малая группа на внедорожнике.',
    short_description: 'Средняя сложность',
    base_price: 18000,
    activity_type: 'jeep_safari',
    location_type: 'volcano',
    location_name: 'Мутновский',
    duration_hours: 10,
    duration_type: 'day',
    multi_day_count: null,
    difficulty: 'medium',
    included: ['Трансфер'],
    season_start: '2026-07-01',
    season_end: '2026-10-01',
    operator_id: 'op-2',
    operator_name: 'Вулкан Драйв',
    has_availability: true,
    party_buckets: computeTourPartyBuckets({ minParticipants: 1, maxParticipants: 4 }),
  },
  {
    id: 3,
    title: 'Восхождение на Ключевскую сопку',
    description: 'Экстремальный маршрут, строго 18+, без детей.',
    short_description: 'Только для опытных',
    base_price: 95000,
    activity_type: 'trekking',
    location_type: 'volcano',
    location_name: 'Ключевская сопка',
    duration_hours: null,
    duration_type: 'multi_day',
    multi_day_count: 8,
    difficulty: 'hard',
    included: ['Гид', 'Снаряжение'],
    season_start: '2026-07-15',
    season_end: '2026-08-31',
    operator_id: 'op-3',
    operator_name: 'АльпКамчатка',
    has_availability: false,
    party_buckets: computeTourPartyBuckets({ minParticipants: 2, maxParticipants: 10 }),
  },
];

const SAMPLE_PLACES: PlaceFacetItem[] = [
  {
    id: 'p-beach',
    title: 'Халактырский пляж',
    description: 'Чёрный вулканический песок у Тихого океана, удобно приехать с детьми.',
    category: 'nature',
    locationType: 'beach',
    zone: 'avachinsky',
    lat: 53.02,
    lng: 158.85,
    isOpen: true,
    difficulty: 'easy',
    accessInfo: 'Асфальтовая и грунтовая автодорога от Петропавловска, есть парковка.',
  },
  {
    id: 'p-vachkazhets',
    title: 'Горный массив Вачкажец',
    description: 'Живописный цирк и озеро Тахколоч.',
    category: 'nature',
    locationType: 'mountain',
    zone: 'avachinsky',
    lat: 53.07,
    lng: 157.92,
    isOpen: true,
    difficulty: 'medium',
    accessInfo: 'Дорога идёт технологическим проездом для внедорожников 4×4; обычная машина не пройдёт, далее пешая тропа.',
  },
  {
    id: 'p-nalychevo',
    title: 'Долина Налычево',
    description: 'Термальные источники в природном парке.',
    category: 'nature',
    locationType: 'hot_spring',
    zone: 'avachinsky',
    lat: 53.52,
    lng: 159.01,
    isOpen: true,
    difficulty: 'medium',
    accessInfo: 'С запада в парк ведёт пешая тропа от посёлка Пиначево (44 км).',
  },
  {
    id: 'p-geyser',
    title: 'Долина гейзеров',
    description: 'Кроноцкий заповедник.',
    category: 'nature',
    locationType: 'geyser',
    zone: 'eastern',
    lat: 54.43,
    lng: 160.14,
    isOpen: true,
    difficulty: 'easy',
    accessInfo: 'Посещение — только в сопровождении сотрудника заповедника, добраться можно только на вертолёте.',
  },
  {
    id: 'p-closed',
    title: 'Закрытый перевал',
    description: 'Временно закрыто МЧС.',
    category: 'nature',
    locationType: 'pass',
    zone: 'avachinsky',
    lat: 53.2,
    lng: 158.5,
    isOpen: false,
    difficulty: 'easy',
    accessInfo: 'Асфальтовая дорога до перевала.',
  },
];

describe('computeTourPartyBuckets (обезличенные серверные бакеты)', () => {
  it('корректно раскладывает вместимость по бакетам без возврата сырых чисел', () => {
    expect(computeTourPartyBuckets({ minParticipants: 1, maxParticipants: 4 })).toEqual(['1', '2', '3-4']);
    expect(computeTourPartyBuckets({ minParticipants: 1, maxParticipants: 12 })).toEqual(['1', '2', '3-4', '5+']);
    expect(computeTourPartyBuckets({ minParticipants: 2, maxParticipants: 8 })).toEqual(['2', '3-4', '5+']);
    expect(computeTourPartyBuckets({ minParticipants: 4, maxParticipants: 10 })).toEqual(['3-4', '5+']);
  });

  it('учитывает реальный максимум свободных мест при ведущемся календаре', () => {
    expect(
      computeTourPartyBuckets({
        minParticipants: 1,
        maxParticipants: 15,
        maxFreeSpots: 2,
        keepsSchedule: true,
        hasAvailability: true,
        anyDayOpen: false,
      }),
    ).toEqual(['1', '2']);

    // Для туров «в любой день сезона» свободные слоты не режут бакеты
    expect(
      computeTourPartyBuckets({
        minParticipants: 1,
        maxParticipants: 15,
        maxFreeSpots: 2,
        keepsSchedule: true,
        hasAvailability: true,
        anyDayOpen: true,
      }),
    ).toEqual(['1', '2', '3-4', '5+']);
  });
});

describe('Запрет утечки сырых полей вместимости в клиентский payload и DOM', () => {
  it('MarketplaceTourRow и клиентские компоненты не содержат max_participants / maxGroupSize / minGroupSize', () => {
    const tourSearchSrc = readFileSync(resolve(process.cwd(), 'lib/search/tour-search.ts'), 'utf8');
    const rowBlock = tourSearchSrc.slice(
      tourSearchSrc.indexOf('export interface MarketplaceTourRow'),
      tourSearchSrc.indexOf('export interface MarketplaceToursResult'),
    );
    expect(rowBlock).not.toMatch(/max_participants|min_participants|maxGroupSize|minGroupSize/);
    expect(rowBlock).toContain('party_buckets');

    const cardSrc = readFileSync(resolve(process.cwd(), 'components/search/facets/TravelerPartyCard.tsx'), 'utf8');
    expect(cardSrc).not.toMatch(/max_participants|min_participants|maxGroupSize|minGroupSize|verified_only/);
  });

  it('CatalogTravelerPartyCard рендерит бакеты, «С детьми», честную подпись и мостик без сырых чисел вместимости', () => {
    const specs = buildCatalogFacetSpecs(SAMPLE_TOURS);
    const state = createEmptyFacetState();
    const evaluation = evaluateFacets(SAMPLE_TOURS, specs, state);
    const onChange = vi.fn();

    const { container } = render(
      <CatalogTravelerPartyCard state={state} evaluation={evaluation} onChange={onChange} />,
    );

    expect(screen.getByText('Кто и как едет')).toBeTruthy();
    expect(screen.getByRole('button', { name: '1' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '2' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '3–4' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '5+' })).toBeTruthy();
    expect(screen.getByText('возраст уточнит оператор')).toBeTruthy();

    const bridge = screen.getByRole('link', { name: /Еду сам, без тура/i });
    expect(bridge.getAttribute('href')).toBe('/places?self_guided=1');
    expect(container.textContent).not.toMatch(/max_participants|до 12 человек|min_age/i);

    fireEvent.click(screen.getByRole('button', { name: '5+' }));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ single: { party: '5+' } }));
  });
});

describe('/catalog фасеты «Кто и как едет» (party + kids)', () => {
  it('фильтрует туры по party_buckets и kids, синхронизируется с URL', () => {
    const specs = buildCatalogFacetSpecs(SAMPLE_TOURS);

    const state5 = parseFacetStateFromParams(new URLSearchParams('party=5%2B&max_participants=12&verified_only=1'));
    expect(state5.single.party).toBe('5+');
    const eval5 = evaluateFacets(SAMPLE_TOURS, specs, state5);
    expect(eval5.filtered.map((t) => t.id)).toEqual([1, 3]);
    expect(eval5.chips.map((c) => c.label)).toContain('5+ человек');

    const stateKids = parseFacetStateFromParams(new URLSearchParams('kids=1'));
    const evalKids = evaluateFacets(SAMPLE_TOURS, specs, stateKids);
    expect(evalKids.filtered.map((t) => t.id)).toEqual([1]);
    expect(isTourKidsFriendly(SAMPLE_TOURS[2])).toBe(false);

    const qs = serializeFacetStateToParams({ ...state5, booleans: { kids: true } }).toString();
    expect(qs).toContain('party=5%2B');
    expect(qs).toContain('kids=1');

    // Невалидный party игнорируется
    expect(parseFacetStateFromParams(new URLSearchParams('party=99')).single.party).toBeUndefined();
    expect(CATALOG_QUICK_PRESETS.some((p) => p.id === 'kids')).toBe(true);
  });
});

describe('/places классификация accessInfo, «Сам, без тура», «С детьми» и «Как добраться»', () => {
  it('честно классифицирует способы добраться, исключает вертолёт/сопровождение и закрытые места', () => {
    expect(placeAccessModes(SAMPLE_PLACES[0])).toEqual(['car']);
    expect(placeAccessModes(SAMPLE_PLACES[1])).toEqual(['4x4', 'walk']);
    expect(placeAccessModes(SAMPLE_PLACES[2])).toEqual(['walk']);
    expect(placeAccessModes(SAMPLE_PLACES[3])).toEqual([]);
    expect(
      placeAccessModes({
        accessInfo: 'Обычная машина не проедет, нужен внедорожник 4×4.',
        description: '',
      }),
    ).toEqual(['4x4']);
    expect(
      placeAccessModes({
        accessInfo: 'На обычной машине не проехать — дорога только для вахтовки.',
        description: '',
      }),
    ).toEqual(['4x4']);

    expect(isPlaceSelfGuided(SAMPLE_PLACES[0])).toBe(true);
    expect(isPlaceSelfGuided(SAMPLE_PLACES[1])).toBe(true);
    expect(isPlaceSelfGuided(SAMPLE_PLACES[2])).toBe(true);
    expect(isPlaceSelfGuided(SAMPLE_PLACES[3])).toBe(false);
    expect(isPlaceSelfGuided(SAMPLE_PLACES[4])).toBe(false);

    expect(isPlaceKidsFriendly(SAMPLE_PLACES[0])).toBe(true);
    expect(isPlaceKidsFriendly(SAMPLE_PLACES[4])).toBe(false);
  });

  it('показывает в «Как добраться» только непустые варианты и синхронизирует URL', () => {
    const onlyCarPlaces = [SAMPLE_PLACES[0]];
    const specs = buildPlacesFacetSpecs(onlyCarPlaces);
    const state = createEmptyFacetState();
    const evaluation = evaluateFacets(onlyCarPlaces, specs, state);

    render(<PlacesTravelerPartyCard state={state} evaluation={evaluation} onChange={vi.fn()} />);
    expect(screen.getByRole('button', { name: /Обычная машина/i })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /4×4/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /Пешком/i })).toBeNull();

    const parsed = parsePlacesFacetStateFromParams(
      new URLSearchParams('self_guided=1&kids=1&access=car,walk,helicopter'),
    );
    expect(parsed.booleans.self_guided).toBe(true);
    expect(parsed.booleans.kids).toBe(true);
    expect(parsed.multi.access).toEqual(['car', 'walk']);

    const serialized = serializePlacesFacetStateToParams(parsed).toString();
    expect(serialized).toBe('self_guided=1&kids=1&access=car%2Cwalk');

    expect(PLACES_QUICK_PRESETS.some((p) => p.id === 'self_guided')).toBe(true);
    expect(PLACES_QUICK_PRESETS.some((p) => p.id === 'kids')).toBe(true);
    expect(PLACES_QUICK_PRESETS.some((p) => p.id === 'has_tours')).toBe(true);
  });
});

describe('SEO: noindex, follow на новых query-параметрах фильтров', () => {
  it('catalogQueryRobotsMeta возвращает noindex, follow для party, kids, self_guided, access', () => {
    expect(catalogQueryRobotsMeta({ party: '2' })).toEqual({ robots: CATALOG_QUERY_ROBOTS });
    expect(catalogQueryRobotsMeta({ kids: '1' })).toEqual({ robots: CATALOG_QUERY_ROBOTS });
    expect(catalogQueryRobotsMeta({ self_guided: '1' })).toEqual({ robots: CATALOG_QUERY_ROBOTS });
    expect(catalogQueryRobotsMeta({ access: 'car,4x4' })).toEqual({ robots: CATALOG_QUERY_ROBOTS });
  });
});
