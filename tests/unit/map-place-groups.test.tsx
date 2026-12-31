// @vitest-environment jsdom
/**
 * Группы мест карты (31.12, #4920): 47 из 369 мест нельзя было выбрать
 * фильтром, одна группа звалась «Океан» в фильтре и «Бухта» в указателе,
 * землетрясения стояли среди видов мест.
 */
import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { featureFilter } from '@maplibre/maplibre-gl-style-spec';
import { PLACE_GROUPS, placeKindFilterExpr, placeMatchesFilter } from '@/lib/map/place-filter';
import { filterPlaceCollection, type PlaceCollection } from '@/lib/map/place-clusters';
import { groupPlaces } from '@/lib/map/places-index';
import { LOCATION_TYPES } from '@/lib/places/location-types';
import { formatShowMoreLabel } from '@/lib/map/v2-helpers';
import { MapDesktopPanel, type MapCategoryOption } from '@/components/map/MapDesktopPanel';

afterEach(cleanup);

const KINDS: Array<string | null> = [...Object.keys(LOCATION_TYPES), 'неизвестный', null];
const layerShows = (filter: string, kind: string | null) =>
  featureFilter(placeKindFilterExpr(filter) as never, 'layers[0].filter')
    .filter({ zoom: 10 } as never, { type: 1, properties: kind === null ? {} : { kind } } as never);

describe('каждое место — ровно в одной группе', () => {
  it.each(KINDS)('род %s: список, слой карты, кластеры и указатель согласны', (kind) => {
    const inList = PLACE_GROUPS.filter((g) => placeMatchesFilter(kind, g.id)).map((g) => g.id);
    expect(inList).toHaveLength(1);
    expect(PLACE_GROUPS.filter((g) => layerShows(g.id, kind)).map((g) => g.id)).toEqual(inList);
    const data = { type: 'FeatureCollection', features: [{ type: 'Feature', geometry: { type: 'Point', coordinates: [158, 53] }, properties: kind === null ? {} : { kind } }] } as unknown as PlaceCollection;
    expect(PLACE_GROUPS.filter((g) => filterPlaceCollection(data, g.id).features.length === 1).map((g) => g.id)).toEqual(inList);
    const index = groupPlaces([{ ark_id: 'a', slug: 's', name: 'Место', location_type: kind }]);
    expect(index.groups.map((g) => [g.type, g.label])).toEqual([[inList[0], PLACE_GROUPS.find((g) => g.id === inList[0])!.label]]);
  });

  it('долины, мысы, перевалы и пещеры — свои группы, а не «Другие места»', () => {
    for (const kind of ['valley', 'cape', 'pass', 'cave']) expect(placeMatchesFilter(kind, 'other'), kind).toBe(false);
  });
});

describe('левая панель', () => {
  const show = (options: MapCategoryOption[], activeFilter = 'all') => render(
    <MapDesktopPanel collapsed={false} onToggleCollapse={() => {}} searchQuery="" onSearchChange={() => {}}
      activeFilter={activeFilter} top16Active={false} onSelectPreset={() => {}} onSelectCategory={() => {}}
      categoryOptions={options} onRouteCount={1} allCount={369} loading={false} places={[]} search={{ reading: null, asTyped: false, aliasesKnown: true, onAsTyped: () => {}, mark: null, catalog: { state: 'idle' } }} selectedPlaceId={null} onFocusPlace={() => {}} />,
  );
  const BAYS = { id: 'bay', label: 'Бухты', count: 8 };

  it('толчки — отдельной группой «Обстановка», а не среди видов мест', () => {
    show([BAYS, { id: 'quakes', label: 'Землетрясения за сутки', count: 1, layer: true }]);
    const kinds = screen.getByRole('group', { name: 'Виды мест' });
    expect(within(kinds).getAllByRole('option').map((o) => o.textContent)).toEqual(['Бухты (8)']);
    expect(within(screen.getByRole('group', { name: 'Обстановка' })).getByRole('option').textContent).toBe('Землетрясения за сутки (1)');
  });

  it('толчки ещё грузятся — многоточие, а не ноль', () => {
    show([{ id: 'quakes', label: 'Землетрясения за сутки', count: 0, layer: true, pending: true }]);
    expect(screen.getByRole('option', { name: /Землетрясения/ }).textContent).toBe('Землетрясения за сутки (…)');
  });

  it('толчки не прочитались — «не прочитаны», а не ноль', () => {
    show([{ id: 'quakes', label: 'Землетрясения за сутки', count: null, layer: true }]);
    expect(screen.getByRole('option', { name: /Землетрясения/ }).textContent).toBe('Землетрясения за сутки (не прочитаны)');
  });

  it('«Топ-16 МЧС» объяснён словами; Кузьмичу уходит название группы, а не её код', () => {
    show([BAYS], 'bay');
    expect(screen.getByText('Топ-16 МЧС — популярные маршруты Камчатки по данным МЧС за 2026 год')).toBeTruthy();
    expect(decodeURIComponent(screen.getByTestId('kuzmich-area-link').getAttribute('href')!)).toContain('«Бухты»');
  });

  it('«Показать ещё» называет, сколько добавится и сколько осталось', () => {
    expect(formatShowMoreLabel(345)).toBe('Показать ещё 24 · осталось 345');
    expect(formatShowMoreLabel(5)).toBe('Показать ещё 5 · осталось 5');
  });
});
