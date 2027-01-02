// @vitest-environment jsdom
/**
 * Сторожа PR 1 пересборки /map v2:
 *  - перевод monument → «Памятники» (LOCATION_TYPES, MapPlacesIndex, mapCategoryLabel);
 *  - форматирование статуса в шторке (строго без слова «проверенным»,
 *    спокойное состояние при 0 предупреждений, динамическое N, статус + источник + дата);
 *  - динамические подписи «Сводка МЧС · N» и спокойное состояние при 0;
 *  - 3 пресета с динамическими числами и якорь «Все N мест списком ↓» на #map-places-index;
 *  - MapSafetyStrip (48 px, «Сводка МЧС · N», «Я вернулся» всегда) и MapDesktopPanel
 *    (настоящие <a href="/places/..."> с порционной подгрузкой);
 *  - один <h1> в /map и строгий alternates.canonical = '/map'.
 */
import React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { locationTypeLabel } from '@/lib/places/location-types';
import { groupPlaces } from '@/lib/map/places-index';
import {
  MAP_LIST_BATCH_SIZE,
  MAP_PLACES_INDEX_ANCHOR,
  buildKuzmichAreaHref,
  buildKuzmichPlaceHref,
  formatAllPlacesAnchorLabel,
  formatMchsSummaryLabel,
  formatPlaceSheetStatus,
  formatPresetLabels,
  mapCategoryLabel,
} from '@/lib/map/v2-helpers';
import { MapSafetyStrip } from '@/components/map/MapSafetyStrip';
import { MapDesktopPanel, type MapPanelPlace } from '@/components/map/MapDesktopPanel';
import { metadata as mapMetadata } from '@/app/map/page';

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) =>
    React.createElement('a', { href, ...rest }, children),
}));

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('monument → «Памятники»', () => {
  it('переводит monument в справочнике, хелпере карты и MapPlacesIndex', () => {
    expect(locationTypeLabel('monument')).toBe('Памятники');
    expect(mapCategoryLabel('monument')).toBe('Памятники');

    const index = groupPlaces([
      { ark_id: 'm1', slug: 'pamyatnik-beringu', name: 'Памятник Берингу', location_type: 'monument' },
    ]);
    expect(index.groups).toHaveLength(1);
    expect(index.groups[0]?.label).toBe('Памятники');
    expect(index.groups[0]?.label).not.toBe('monument');
  });
});

describe('форматирование статуса в шторке места (без слова «проверенным»)', () => {
  it('без отдельных ограничений и при N > 0 выдаёт точный текст Гло с динамическим N', () => {
    const text = formatPlaceSheetStatus({ regionalAlertCount: 38, checked: 'ok' });
    expect(text).toBe(
      'По этому месту отдельные ограничения не зафиксированы. По краю сейчас 38 предупреждений МЧС — подробности в сводке сверху.',
    );
    expect(text.toLowerCase()).not.toContain('проверенн');
  });

  it('при N === 0 выдаёт спокойную формулировку без тревог и без «проверенным»', () => {
    const text = formatPlaceSheetStatus({ regionalAlertCount: 0, checked: 'ok' });
    expect(text).toContain('отдельные ограничения не зафиксированы');
    expect(text).toContain('действующих предупреждений МЧС сейчас нет');
    expect(text.toLowerCase()).not.toContain('проверенн');
  });

  it('при наличии ограничения по месту выводит статус, источник и дату', () => {
    const text = formatPlaceSheetStatus({
      placeStatus: 'Тропа закрыта из-за лавинной опасности',
      source: 'МЧС',
      updatedAt: '2026-12-26T08:00:00Z',
      regionalAlertCount: 12,
      checked: 'ok',
    });
    expect(text).toBe('Тропа закрыта из-за лавинной опасности (МЧС, 26.12.2026)');
    expect(text.toLowerCase()).not.toContain('проверенн');
  });
});

describe('динамические подписи полосы безопасности, пресетов, якоря и Кузьмича', () => {
  it('«Сводка МЧС · N» при N > 0 и спокойное состояние при 0', () => {
    expect(formatMchsSummaryLabel(38)).toEqual({ label: 'Сводка МЧС · 38', isCalm: false });
    expect(formatMchsSummaryLabel(0)).toEqual({ label: 'Сводка МЧС · спокойно', isCalm: true });
    expect(formatMchsSummaryLabel(null, 'unavailable')).toEqual({ label: 'Сводка МЧС · нет данных', isCalm: true });
  });

  it('пресеты и якорь #map-places-index динамические', () => {
    expect(formatPresetLabels({ onRoute: 183, all: 386 })).toEqual({
      onRoute: 'С маршрутом · 183',
      all: 'Все · 386',
      top16: 'Топ-16 МЧС',
    });
    expect(MAP_PLACES_INDEX_ANCHOR).toBe('#map-places-index');
    expect(formatAllPlacesAnchorLabel(386)).toBe('Все 386 мест списком ↓');
  });

  it('ссылки Кузьмича ведут в /ai-assistant с контекстом и не меняют canonical /map', () => {
    expect(buildKuzmichPlaceHref('Вулкан Горелый')).toMatch(/^\/ai-assistant\?q=/);
    expect(buildKuzmichAreaHref('Вулканы')).toMatch(/^\/ai-assistant\?q=/);
    expect(mapMetadata.alternates?.canonical).toBe('/map');
  });
});

describe('MapSafetyStrip (48 px)', () => {
  it('показывает «Сводка МЧС · N» и всегда показывает кнопку «Я вернулся» (/return)', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (String(url).includes('safety-status')) {
        return new Response(JSON.stringify({
          success: true,
          data: { hasAlert: true, activeCount: 7, topTitle: 'Лавинная опасность', alerts: [] },
        }));
      }
      return new Response(JSON.stringify({ ok: true, zones: [] }));
    }));

    render(<MapSafetyStrip />);
    await waitFor(() => {
      expect(screen.getByTestId('mchs-summary-toggle').textContent).toContain('Сводка МЧС · 7');
    });
    const returnLink = screen.getByTestId('map-return-link');
    expect(returnLink.getAttribute('href')).toBe('/return');
    expect(returnLink.textContent).toBe('Я вернулся');

    // Раскрытие выпадающей карточки с фильтром «Весь край / Район»
    fireEvent.click(screen.getByTestId('mchs-summary-toggle'));
    expect(screen.getByTestId('mchs-summary-dropdown')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Весь край' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Район' })).toBeTruthy();
  });
});

describe('MapDesktopPanel (380 px, настоящие <a href="/places/..."> и батчинг)', () => {
  const manyPlaces: MapPanelPlace[] = Array.from({ length: 50 }, (_, i) => ({
    id: `p-${i + 1}`,
    urlSlug: `place-${i + 1}`,
    title: `Место ${i + 1}`,
    locationType: i === 0 ? 'monument' : 'volcano',
    lat: 53 + i * 0.01,
    lng: 158.5,
  }));

  it('монтирует карточки порцией (не все 50 сразу), ссылки — настоящие <a href="/places/...">, якорь ведёт на #map-places-index', () => {
    render(
      <MapDesktopPanel
        collapsed={false}
        onToggleCollapse={() => {}}
        searchQuery=""
        onSearchChange={() => {}}
        activeFilter="on_route"
        top16Active={false}
        onSelectPreset={() => {}}
        onSelectCategory={() => {}}
        categoryOptions={[{ id: 'monument', label: 'Памятники', count: 1 }]}
        onRouteCount={50}
        allCount={386}
        loading={false}
        places={manyPlaces} search={{ reading: null, asTyped: false, aliasesKnown: true, onAsTyped: () => {}, mark: null, catalog: { state: 'idle' } }}
        selectedPlaceId={null}
        onFocusPlace={() => {}}
      />,
    );

    const list = screen.getByTestId('map-desktop-places-list');
    const links = list.querySelectorAll('a[href^="/places/"]');
    expect(links.length).toBe(MAP_LIST_BATCH_SIZE);
    expect(links[0]?.getAttribute('href')).toBe('/places/place-1');
    expect(list.textContent).toContain('Памятники');

    const anchor = screen.getByTestId('map-all-places-anchor');
    expect(anchor.getAttribute('href')).toBe('#map-places-index');
    expect(anchor.textContent).toBe('Все 386 мест списком ↓');

    // Кнопка «Показать ещё» подгружает следующую порцию
    fireEvent.click(screen.getByRole('button', { name: /Показать ещё/ }));
    expect(list.querySelectorAll('a[href^="/places/"]').length).toBe(MAP_LIST_BATCH_SIZE * 2);
  });
});
