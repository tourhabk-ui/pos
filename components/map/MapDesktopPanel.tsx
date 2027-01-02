'use client';

/**
 * Левая панель десктопа (380 px) для /map v2 (PR 1):
 * - сворачивающий ярлык ◀ / ▶ (при сворачивании карта занимает всю ширину);
 * - поиск, 3 быстрых пресета, селектор категорий, кнопка Кузьмича;
 * - карточки мест — настоящие <Link href="/places/..."> с порционной подгрузкой;
 * - якорь «Все N мест списком ↓» к #map-places-index в самом низу панели.
 */
import { Fragment, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ChevronLeft, ChevronRight, MapPin, Search, Sparkles, X } from 'lucide-react';
import {
  MAP_LIST_BATCH_SIZE,
  MAP_PLACES_INDEX_ANCHOR,
  MCHS_TOP16_CAPTION,
  buildKuzmichAreaHref,
  formatAllPlacesAnchorLabel,
  formatPresetLabels,
  formatShowMoreLabel,
  mapCategoryLabel,
} from '@/lib/map/v2-helpers';
import { MapCategoryOptions } from '@/components/map/MapCategoryOptions';
import { FoundTitle, PlacesNotFound, SearchReadingNote } from '@/components/map/MapSearchText';
import { PlaceWantButton } from '@/components/places/PlaceWantButton';
import { AREA_EMPTY, AREA_WORDS, MapAreaChips, type MapAreaState } from '@/components/map/MapAreaChips';
import { MapSearchCatalog } from '@/components/map/MapSearchCatalog';
import { MapToursToggle } from '@/components/map/MapToursToggle';
import type { CatalogSearch } from '@/hooks/use-map-catalog-search';
import type { QueryReading } from '@/lib/map/place-search';
import { ON_ROUTE_FILTER } from '@/lib/places/on-route';

export interface MapPanelPlace {
  id: string;
  title: string;
  locationType: string | null;
  lat: number;
  lng: number;
  urlSlug?: string | null;
  description?: string;
  /** Другое имя, по которому место нашлось. */
  foundAs?: string | null;
}

export interface MapCategoryOption {
  id: string;
  label: string;
  /** null — не прочиталось. */
  count: number | null;
  /** Данные ещё идут — число пока не известно. */
  pending?: boolean;
  /** Слой обстановки, а не вид места. */
  layer?: boolean;
}

/** Как прочитан запрос — одно на все списки карты. */
export interface MapSearchState {
  reading: QueryReading | null;
  asTyped: boolean;
  /** Другие имена мест пришли; в старом пакете и при сбое их нет — и искать по ним нечем. */
  aliasesKnown: boolean;
  onAsTyped: () => void;
  /** Что выделять в названиях; null — нечего. */
  mark: string | null;
  /** Туры и маршруты к тому же запросу. */
  catalog: CatalogSearch;
}

/** Столько мест стоит в списке до туров и маршрутов: ниже — остальные места. */
export const PLACES_BEFORE_CATALOG = 5;

export interface MapDesktopPanelProps {
  /** Часть карты (#5020): `places` приходят уже отобранными; при запросе не действует. */
  area?: MapAreaState;
  /** Список мест одной группы (#5065): `places` уже только они. «Сбросить» — общий список. */
  group?: { heading: string; note: string; onClear: () => void } | null;
  collapsed: boolean;
  onToggleCollapse: () => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  activeFilter: string;
  top16Active: boolean;
  /** «С турами» (#4941): `places` приходят уже отобранными. */
  withTours?: boolean;
  toursCount?: number;
  onWithTours?: (on: boolean) => void;
  onSelectPreset: (preset: 'on_route' | 'all' | 'top16') => void;
  onSelectCategory: (categoryId: string) => void;
  categoryOptions: readonly MapCategoryOption[];
  onRouteCount: number;
  allCount: number;
  loading: boolean;
  places: readonly MapPanelPlace[];
  search: MapSearchState;
  selectedPlaceId: string | null;
  onFocusPlace: (place: MapPanelPlace) => void;
  onHoverPlace?: (placeId: string | null) => void;
  /** Место, на маркер которого навели курсор на карте, — подсветка его карточки. */
  hoveredPlaceId?: string | null;
}

export function MapDesktopPanel({
  area,
  group = null,
  collapsed,
  onToggleCollapse,
  searchQuery,
  onSearchChange,
  activeFilter,
  top16Active,
  withTours = false,
  toursCount = 0,
  onWithTours,
  onSelectPreset,
  onSelectCategory,
  categoryOptions,
  onRouteCount,
  allCount,
  loading,
  places,
  search,
  selectedPlaceId,
  onFocusPlace,
  onHoverPlace,
  hoveredPlaceId = null,
}: MapDesktopPanelProps) {
  const filterKey = `${activeFilter}|${top16Active ? '1' : '0'}|${withTours ? '1' : '0'}|${searchQuery}|${area?.on ? places.length : ''}|${group ? places.length : ''}`;
  const [batchState, setBatchState] = useState<{ key: string; count: number }>({
    key: filterKey,
    count: MAP_LIST_BATCH_SIZE,
  });
  const visibleCount = batchState.key === filterKey ? batchState.count : MAP_LIST_BATCH_SIZE;
  const loadMore = () => {
    setBatchState((prev) => {
      const base = prev.key === filterKey ? prev.count : MAP_LIST_BATCH_SIZE;
      return { key: filterKey, count: Math.min(base + MAP_LIST_BATCH_SIZE, places.length) };
    });
  };
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  // Автоподгрузка следующей порции при прокрутке списка
  useEffect(() => {
    if (collapsed || visibleCount >= places.length) return;
    const node = sentinelRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setBatchState((prev) => {
            const base = prev.key === filterKey ? prev.count : MAP_LIST_BATCH_SIZE;
            return { key: filterKey, count: Math.min(base + MAP_LIST_BATCH_SIZE, places.length) };
          });
        }
      },
      { rootMargin: '120px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [collapsed, visibleCount, places.length, filterKey]);

  const presets = formatPresetLabels({ onRoute: onRouteCount, all: allCount, loading });
  const visiblePlaces = places.slice(0, visibleCount);
  const remaining = Math.max(0, places.length - visiblePlaces.length);

  const selectedCategoryValue =
    !top16Active && activeFilter !== ON_ROUTE_FILTER && activeFilter !== 'all'
      ? activeFilter
      : 'all';

  const kuzmichHref = buildKuzmichAreaHref(
    searchQuery.trim()
      || (top16Active ? 'Топ-16 маршрутов МЧС' : null)
      || (categoryOptions.find((c) => c.id === selectedCategoryValue)?.label ?? null),
  );

  return (
    <div className="relative hidden lg:flex h-full shrink-0 z-[610]">
      <aside
        data-testid="map-desktop-panel"
        aria-label="Поиск и список мест на карте"
        className={`h-full flex flex-col bg-[var(--bg-primary)] border-r border-[var(--border)] transition-[width] duration-200 overflow-hidden ${
          collapsed ? 'w-0 border-r-0' : 'w-[380px]'
        }`}
      >
        {!collapsed && (
          <>
            {/* Верх панели: поиск, пресеты, категории, Кузьмич */}
            <div className="p-3 space-y-2.5 border-b border-[var(--border)] shrink-0">
              {/* Поиск */}
              <div className="relative flex items-center">
                <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3 pointer-events-none" aria-hidden="true" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => onSearchChange(e.target.value)}
                  placeholder="Место, вулкан или вопрос Кузьмичу…"
                  aria-label="Поиск места на карте"
                  className="[&::-webkit-search-cancel-button]:hidden w-full min-h-[44px] pl-9 pr-9 rounded-xl border border-[var(--border)] bg-[var(--bg-card)] text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)]"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => onSearchChange('')}
                    aria-label="Очистить поиск"
                    className="absolute right-2 p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>

              {/* 3 быстрых пресета */}
              <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Быстрые фильтры">
                <button
                  type="button"
                  onClick={() => onSelectPreset('on_route')}
                  className={`min-h-[40px] px-1 py-1.5 rounded-lg text-[11px] font-semibold transition-colors whitespace-nowrap tabular-nums border ${
                    !top16Active && activeFilter === ON_ROUTE_FILTER
                      ? 'bg-[var(--accent)] text-[var(--on-accent)] border-[var(--accent)]'
                      : 'bg-[var(--bg-card)] text-[var(--text-primary)] border-[var(--border)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  {presets.onRoute}
                </button>
                <button
                  type="button"
                  onClick={() => onSelectPreset('all')}
                  className={`min-h-[40px] px-1 py-1.5 rounded-lg text-[11px] font-semibold transition-colors whitespace-nowrap tabular-nums border ${
                    !top16Active && activeFilter === 'all' && !withTours && !area?.on
                      ? 'bg-[var(--accent)] text-[var(--on-accent)] border-[var(--accent)]'
                      : 'bg-[var(--bg-card)] text-[var(--text-primary)] border-[var(--border)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  {presets.all}
                </button>
                <button
                  type="button"
                  data-testid="map-mchs-top16-toggle"
                  aria-expanded={top16Active}
                  onClick={() => onSelectPreset('top16')}
                  className={`min-h-[40px] px-1 py-1.5 rounded-lg text-[11px] font-semibold transition-colors whitespace-nowrap border ${
                    top16Active
                      ? 'bg-[var(--accent)] text-[var(--on-accent)] border-[var(--accent)]'
                      : 'bg-[var(--bg-card)] text-[var(--text-primary)] border-[var(--border)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  {presets.top16}
                </button>
              </div>
              <p className="text-xs leading-snug text-[var(--text-muted)]">{MCHS_TOP16_CAPTION}</p>

              {/* Селектор категорий */}
              <div>
                <label htmlFor="map-desktop-category" className="sr-only">Категория мест</label>
                <select
                  id="map-desktop-category"
                  value={selectedCategoryValue}
                  onChange={(e) => onSelectCategory(e.target.value)}
                  className="w-full min-h-[40px] px-3 rounded-lg border border-[var(--border)] bg-[var(--bg-card)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
                >
                  <MapCategoryOptions options={categoryOptions} loading={loading} />
                </select>
              </div>

              {onWithTours && (toursCount > 0 || withTours) && (
                <MapToursToggle on={withTours} count={toursCount} onChange={onWithTours} />
              )}

              {area && (area.hereCount !== null || area.on) && (
                <div role="group" aria-label="Места по видимой части карты" className="flex flex-wrap items-center gap-1.5">
                  <MapAreaChips area={area} />
                  {area.on && <p role="status" className="text-xs text-[var(--text-secondary)] tabular-nums">{`${AREA_WORDS}: ${places.length}`}</p>}
                </div>
              )}

              {/* Кнопка «Спросить Кузьмича про этот район» */}
              <Link
                href={kuzmichHref}
                data-testid="kuzmich-area-link"
                className="flex items-center justify-center gap-2 w-full min-h-[44px] px-3 rounded-xl border border-[var(--accent)] bg-[var(--bg-card)] text-sm font-semibold text-[var(--accent)] no-underline hover:bg-[var(--bg-hover)] transition-colors"
              >
                <Sparkles className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Спросить Кузьмича про этот район</span>
              </Link>
            </div>

            {/* Прокручиваемый список карточек мест (настоящие <Link href="/places/...">) */}
            <div className="flex-1 overflow-y-auto p-3 space-y-2" data-testid="map-desktop-places-list">
              {group && (
                <div className="flex items-start gap-1">
                  <div className="flex-1 min-w-0 py-1">
                    <p className="text-sm font-semibold text-[var(--text-primary)] tabular-nums">{group.heading}</p>
                    {places.length > 1 && <p className="text-xs text-[var(--text-secondary)]">{group.note}</p>}
                  </div>
                  <button type="button" onClick={group.onClear} className="shrink-0 min-h-[44px] px-2 text-xs font-semibold text-[var(--accent)]">Сбросить</button>
                </div>
              )}
              {loading && places.length === 0 ? (
                <p className="text-sm text-[var(--text-muted)] py-4 text-center">Загружаем места…</p>
              ) : places.length === 0 && searchQuery.trim() && allCount > 0 ? (
                <>
                  <PlacesNotFound query={searchQuery} search={search} />
                  <MapSearchCatalog catalog={search.catalog} />
                </>
              ) : places.length === 0 ? (
                <p className="text-sm text-[var(--text-muted)] py-4 text-center">
                  {area?.on ? AREA_EMPTY : allCount > 0
                      ? 'По этому фильтру мест не найдено. Попробуйте выбрать «Все».'
                      : 'Список мест не загрузился. Проверьте связь и обновите страницу.'}
                </p>
              ) : (
                <>
                  <SearchReadingNote query={searchQuery} reading={search.reading} onAsTyped={search.onAsTyped} />
                  {visiblePlaces.map((place, i) => {
                    const href = `/places/${place.urlSlug ?? place.id}`;
                    const isSelected = selectedPlaceId === place.id;
                    const isHovered = !isSelected && hoveredPlaceId === place.id;
                    return (
                      <Fragment key={place.id}>
                      <div
                        data-hovered={isHovered ? 'true' : undefined}
                        onMouseEnter={() => onHoverPlace?.(place.id)}
                        onMouseLeave={() => onHoverPlace?.(null)}
                        className={`flex items-stretch rounded-xl border bg-[var(--bg-card)] transition-colors ${
                          isSelected
                            ? 'border-[var(--accent)] bg-[var(--bg-secondary)]'
                            : isHovered
                              ? 'border-[var(--accent)] bg-[var(--bg-hover)]'
                              : 'border-[var(--border)] hover:border-[var(--accent)]'
                        }`}
                      >
                        <Link
                          href={href}
                          prefetch={false}
                          className="flex-1 min-w-0 px-3 py-2.5 no-underline"
                        >
                          <div className="text-sm font-semibold text-[var(--text-primary)] leading-snug truncate">
                            <FoundTitle title={place.title} foundAs={place.foundAs} query={search.mark} />
                          </div>
                          <div className="text-xs text-[var(--text-muted)] mt-0.5 truncate">
                            {mapCategoryLabel(place.locationType)}
                          </div>
                        </Link>
                        <PlaceWantButton placeId={place.id} name={place.title} />
                        <button
                          type="button"
                          onClick={() => onFocusPlace(place)}
                          aria-label={`Показать на карте: ${place.title}`}
                          title="Показать на карте"
                          className="w-11 shrink-0 flex items-center justify-center border-l border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--accent)] hover:bg-[var(--bg-hover)] rounded-r-xl transition-colors"
                        >
                          <MapPin className="w-4 h-4" />
                        </button>
                      </div>
                      {searchQuery.trim() && i === Math.min(PLACES_BEFORE_CATALOG, places.length) - 1 && <MapSearchCatalog catalog={search.catalog} />}
                      </Fragment>
                    );
                  })}

                  {remaining > 0 && (
                    <div ref={sentinelRef} className="pt-1">
                      <button
                        type="button"
                        onClick={loadMore}
                        className="w-full min-h-[44px] rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)] text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
                      >
                        {formatShowMoreLabel(remaining)}
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Нижний якорь на SSR-указатель всех мест #map-places-index */}
            <div className="px-3 py-2.5 border-t border-[var(--border)] bg-[var(--bg-secondary)] shrink-0">
              <a
                href={MAP_PLACES_INDEX_ANCHOR}
                data-testid="map-all-places-anchor"
                className="flex items-center justify-center w-full min-h-[40px] rounded-lg text-xs font-semibold text-[var(--accent)] no-underline hover:underline"
              >
                {formatAllPlacesAnchorLabel(allCount > 0 ? allCount : places.length)}
              </a>
            </div>
          </>
        )}
      </aside>

      {/* Сворачивающий ярлык ◀ / ▶ */}
      <button
        type="button"
        data-testid="map-panel-collapse-toggle"
        onClick={onToggleCollapse}
        aria-label={collapsed ? 'Развернуть панель мест' : 'Свернуть панель мест'}
        aria-expanded={!collapsed}
        className="absolute top-1/2 -translate-y-1/2 -right-8 z-[620] w-8 h-12 min-h-[44px] flex items-center justify-center rounded-r-xl border border-l-0 border-[var(--border)] bg-[var(--bg-card)] text-[var(--text-primary)] shadow-md hover:bg-[var(--bg-hover)] transition-colors"
      >
        {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
      </button>
    </div>
  );
}
