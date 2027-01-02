'use client';
import { RecentViews } from '@/components/recent/RecentViews';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Search,
  SlidersHorizontal,
  X,
  Navigation,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { Header } from '@/components/layout/Header';
import PlaceCatalogCard from '@/components/routes/PlaceCatalogCard';
import RouteCard, { type RouteItem } from '@/components/routes/RouteCard';
import ParksStrip from '@/components/routes/ParksStrip';
import CategoriesStrip from '@/components/routes/CategoriesStrip';
import CatalogPagination from '@/components/routes/CatalogPagination';
import { useAnchor } from '@/components/routes/useAnchor';
import {
  ActiveFacetChips,
  FacetDrawer,
  FacetSidebar,
  PlacesTravelerPartyCard,
  QuickPresetStrip,
} from '@/components/search/facets';
import {
  createEmptyFacetState,
  evaluateFacets,
  removeActiveChip,
  type ActiveChip,
  type FacetState,
} from '@/lib/search/facets';
import {
  PLACES_QUICK_PRESETS,
  PLACES_SORT_OPTIONS,
  buildPlacesFacetSpecs,
  matchPlaceSearch,
  serializePlacesFacetStateToParams,
  sortPlaces,
  type PlacesSortValue,
} from '@/lib/search/places-facets';
import { pageContainer } from '@/lib/layout/page-width';
import { MaxPromoCard } from '@/components/shared/MaxPromoCard';
import { plural } from '@/lib/home/data-freshness';
import { clampPage, rememberCatalogReturn, takeCatalogScroll } from '@/lib/routes/catalog-return';
import { ROUTE_FALLBACK_HEADING, showRouteFallback } from '@/lib/search/place-route-fallback';
import { compactPageSlots, narrowPageSlots, type PageSlot } from '@/lib/seo/catalog-paging';
import type { ParkLite } from '@/lib/parks/list';
import type { CategoryLink } from '@/lib/routes/live-categories';

export const PLACES_PAGE_LIMIT = 24;

export interface PlacesPageClientProps {
  allPlaces: RouteItem[];
  totalPlaces: number;
  withToursCount: number;
  initialError: boolean;
  initialState: FacetState;
  initialPage: number;
  initialRouteFallback?: RouteItem[];
  initialParks?: ParkLite[] | null;
  initialCategories?: CategoryLink[] | null;
}

export default function PlacesPageClient({
  allPlaces,
  totalPlaces,
  withToursCount,
  initialError,
  initialState,
  initialPage,
  initialRouteFallback = [],
  initialParks = null,
  initialCategories = null,
}: PlacesPageClientProps) {
  const pathname = usePathname() || '/places';
  const { anchor, label: anchorLabel, requestGeo } = useAnchor();

  const [facetState, setFacetState] = useState<FacetState>(initialState);
  const [searchInput, setSearchInput] = useState<string>(initialState.search);
  const [page, setPage] = useState<number>(initialPage);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const searchInitRef = useRef(false);

  const urlSyncArmedRef = useRef(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const openFilterUi = useCallback(() => {
    if (typeof window !== 'undefined' && window.matchMedia('(min-width: 1024px)').matches) {
      const sidebar = document.getElementById('places-facets-sidebar');
      if (sidebar) {
        sidebar.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        sidebar.focus();
      }
      return;
    }
    setDrawerOpen(true);
  }, []);

  // Подписка на событие open-filters из шапки + обработка ?open_filters=1 на маунте
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const shouldOpen = params.get('open_filters') === '1';

    if (shouldOpen) {
      params.delete('open_filters');
      const qs = params.toString();
      const cleaned = qs ? `${pathname}?${qs}` : pathname;
      window.history.replaceState(null, '', cleaned);
      queueMicrotask(() => openFilterUi());
    }

    const savedScroll = takeCatalogScroll('/places');
    if (savedScroll != null) {
      window.scrollTo(0, savedScroll);
    }

    const onOpenFilters = () => openFilterUi();
    window.addEventListener('open-filters', onOpenFilters);
    return () => window.removeEventListener('open-filters', onOpenFilters);
  }, [pathname, openFilterUi]);

  // Дебаунс поискового поля -> facetState.search
  useEffect(() => {
    if (!searchInitRef.current) {
      searchInitRef.current = true;
      return;
    }
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      setFacetState((prev) => (prev.search === searchInput ? prev : { ...prev, search: searchInput }));
      setPage(1);
    }, 180);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [searchInput]);

  const specs = useMemo(
    () => buildPlacesFacetSpecs(allPlaces, anchor, anchorLabel),
    [allPlaces, anchor, anchorLabel],
  );

  const evaluation = useMemo(
    () => evaluateFacets(allPlaces, specs, facetState, matchPlaceSearch),
    [allPlaces, specs, facetState],
  );

  const sortedPlaces = useMemo(
    () => sortPlaces(evaluation.filtered, facetState.sort, anchor),
    [evaluation.filtered, facetState.sort, anchor],
  );

  const unfiltered =
    evaluation.activeCount === 0 &&
    facetState.search.trim() === '' &&
    facetState.sort === 'recommended';

  const filteredCount = sortedPlaces.length;
  const pageCount = Math.max(1, Math.ceil(filteredCount / PLACES_PAGE_LIMIT));
  const safePage = clampPage(page, pageCount);
  const visiblePlaces = useMemo(() => {
    const start = (safePage - 1) * PLACES_PAGE_LIMIT;
    return sortedPlaces.slice(start, start + PLACES_PAGE_LIMIT);
  }, [sortedPlaces, safePage]);

  // Синхронизация URL без перезагрузки (при сбросе — голый /places)
  useEffect(() => {
    if (!urlSyncArmedRef.current) {
      urlSyncArmedRef.current = true;
      return;
    }
    const params = serializePlacesFacetStateToParams(facetState, 'recommended');
    if (safePage > 1) params.set('page', String(safePage));
    const qs = params.toString();
    const nextUrl = qs ? `${pathname}?${qs}` : pathname;
    window.history.replaceState(null, '', nextUrl);
  }, [facetState, safePage, pathname]);

  const updateFacetState = useCallback(
    (next: FacetState) => {
      if (next.single.radius && next.single.radius !== facetState.single.radius) {
        requestGeo();
      }
      setFacetState(next);
      setPage(1);
    },
    [facetState.single.radius, requestGeo],
  );

  const resetAllFilters = useCallback(() => {
    setFacetState(createEmptyFacetState('recommended'));
    setSearchInput('');
    setPage(1);
    if (typeof window !== 'undefined') {
      window.history.replaceState(null, '', pathname);
    }
  }, [pathname]);

  const handleRemoveChip = useCallback((chip: ActiveChip) => {
    if (chip.kind === 'search') setSearchInput('');
    setFacetState((prev) => removeActiveChip(prev, chip));
    setPage(1);
  }, []);

  const handleSortChange = useCallback(
    (nextSort: PlacesSortValue) => {
      if (nextSort === 'near') requestGeo();
      setFacetState((prev) => ({ ...prev, sort: nextSort }));
      setPage(1);
    },
    [requestGeo],
  );

  const handleNearToggle = useCallback(() => {
    requestGeo();
    setFacetState((prev) => ({
      ...prev,
      sort: prev.sort === 'near' ? 'recommended' : 'near',
    }));
    setPage(1);
  }, [requestGeo]);

  const goToPage = useCallback((target: number) => {
    setPage(target);
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, []);

  const searching = facetState.search.trim().length > 0;
  const applyLabel = `Показать ${filteredCount} ${plural(filteredCount, 'место', 'места', 'мест')}`;
  const effectiveTotal = totalPlaces > 0 ? totalPlaces : allPlaces.length;

  const renderFilteredPagination = () => {
    if (pageCount <= 1) return null;
    const slots = compactPageSlots(safePage, pageCount);
    const narrow = narrowPageSlots(safePage, pageCount);
    const btnBox = 'h-11 min-w-11 flex-none items-center justify-center rounded-lg px-2 text-sm';
    const btn = 'inline-flex ' + btnBox;
    const renderSlots = (list: PageSlot[], visibility: string) =>
      list.map((slot, i) =>
        slot === 'gap' ? (
          <span
            key={`${visibility}-gap-${i}`}
            className={`${visibility} h-11 w-5 flex-none items-center justify-center text-sm text-[var(--text-muted)]`}
            aria-hidden="true"
          >
            …
          </span>
        ) : slot === safePage ? (
          <span
            key={`${visibility}-${slot}`}
            aria-current="page"
            aria-label={`Страница ${slot}, текущая`}
            className={visibility + ' ' + btnBox + ' bg-[var(--accent)] font-semibold text-[var(--on-accent)]'}
          >
            {slot}
          </span>
        ) : (
          <button
            key={`${visibility}-${slot}`}
            type="button"
            onClick={() => goToPage(slot)}
            aria-label={`Страница ${slot}`}
            className={visibility + ' ' + btnBox + ' text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'}
          >
            {slot}
          </button>
        ),
      );

    return (
      <nav
        aria-label="Страницы результатов"
        className="mt-8 flex flex-nowrap items-center justify-center gap-0.5 sm:gap-1"
        data-testid="places-filtered-pagination"
      >
        <button
          type="button"
          disabled={safePage <= 1}
          onClick={() => goToPage(safePage - 1)}
          aria-label="Предыдущая страница"
          className={
            btn +
            (safePage > 1
              ? ' border border-[var(--border-strong)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
              : ' border border-[var(--border)] opacity-40 cursor-not-allowed')
          }
        >
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
        </button>
        {renderSlots(narrow, 'inline-flex sm:hidden')}
        {renderSlots(slots, 'hidden sm:inline-flex')}
        <button
          type="button"
          disabled={safePage >= pageCount}
          onClick={() => goToPage(safePage + 1)}
          aria-label="Следующая страница"
          className={
            btn +
            (safePage < pageCount
              ? ' border border-[var(--border-strong)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
              : ' border border-[var(--border)] opacity-40 cursor-not-allowed')
          }
        >
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </button>
      </nav>
    );
  };

  return (
    <>
      <Header flat />
      <main className="ds-page pb-10 pt-[calc(env(safe-area-inset-top,0px)+52px)]">
        {/* Верхняя полоса заголовка */}
        <div className="border-b border-[var(--border)] bg-[var(--bg-card)]" data-places-top>
          <div className={pageContainer('showcase') + ' pb-3.5 pt-4'}>
            <h1 className="text-2xl font-bold leading-[1.2] tracking-[-0.3px] text-[var(--text-primary)]">
              Места Камчатки
            </h1>
            <p className="mt-1.5 text-sm leading-[1.45] text-[var(--text-secondary)] tabular-nums">
              {effectiveTotal.toLocaleString('ru-RU')} {plural(effectiveTotal, 'место', 'места', 'мест')}: вулканы, озёра, источники и бухты
              {withToursCount > 0 && <> · для {withToursCount.toLocaleString('ru-RU')} есть туры</>}
            </p>
          </div>
        </div>

        {/* Основная раскладка: левая колонка фильтров на десктопе + правая колонка с выдачей */}
        <div className={pageContainer('showcase') + ' pt-4'}>
          <div className="flex items-start gap-6">
            <FacetSidebar
              id="places-facets-sidebar"
              specs={specs}
              state={facetState}
              evaluation={evaluation}
              onChange={updateFacetState}
              onReset={resetAllFilters}
              topSlot={
                <PlacesTravelerPartyCard
                  state={facetState}
                  evaluation={evaluation}
                  onChange={updateFacetState}
                />
              }
            />

            <div className="flex-1 min-w-0">
              {/* Строка поиска */}
              <div className="mb-3">
                <form
                  role="search"
                  action="/places"
                  method="get"
                  className="relative w-full"
                  onSubmit={(e) => {
                    e.preventDefault();
                    setFacetState((prev) => ({ ...prev, search: searchInput }));
                    setPage(1);
                  }}
                >
                  <Search
                    className="w-4 h-4 text-[var(--text-secondary)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    name="q"
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    placeholder="Название или район"
                    aria-label="Поиск места по названию или району"
                    className="ds-input w-full pl-10 pr-9 min-h-[44px] rounded-xl bg-[var(--bg-card)] border-[var(--border)] text-sm"
                  />
                  {searchInput && (
                    <button
                      type="button"
                      aria-label="Очистить поиск"
                      onClick={() => {
                        setSearchInput('');
                        setFacetState((prev) => ({ ...prev, search: '' }));
                        setPage(1);
                      }}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                    >
                      <X size={15} />
                    </button>
                  )}
                </form>
              </div>

              {/* «Недавно смотрели» — под поиском (Эскиз, 01.01.2027). */}
              <RecentViews />

              {/* Быстрые пресеты */}
              <QuickPresetStrip
                presets={PLACES_QUICK_PRESETS}
                state={facetState}
                onChange={updateFacetState}
              />

              {/* Строка управления: мобильная кнопка «Фильтры · N», «Рядом» и сортировка */}
              <div className="flex items-center justify-between gap-2 mb-3">
                <button
                  type="button"
                  onClick={() => setDrawerOpen(true)}
                  aria-expanded={drawerOpen}
                  aria-controls="places-filters"
                  data-open-filters-btn=""
                  className={`inline-flex lg:hidden items-center justify-center gap-2 min-h-[44px] px-4 rounded-xl border text-sm font-semibold transition-colors shrink-0 ${
                    evaluation.activeCount > 0
                      ? 'bg-[var(--accent)] text-[var(--on-accent)] border-[var(--accent)]'
                      : 'bg-[var(--bg-card)] text-[var(--text-primary)] border-[var(--border-strong)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  <SlidersHorizontal size={16} aria-hidden="true" />
                  <span>Фильтры</span>
                  {evaluation.activeCount > 0 && (
                    <span className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[var(--bg-card)] px-1.5 text-xs font-bold text-[var(--accent)] tabular-nums">
                      {evaluation.activeCount}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={handleNearToggle}
                  aria-pressed={facetState.sort === 'near'}
                  className={`hidden sm:inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3.5 rounded-xl border text-sm font-medium transition-colors shrink-0 ${
                    facetState.sort === 'near'
                      ? 'bg-[var(--accent)] text-[var(--on-accent)] border-[var(--accent)]'
                      : 'bg-[var(--bg-card)] text-[var(--text-primary)] border-[var(--border)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  <Navigation size={15} aria-hidden="true" />
                  <span>Рядом со мной</span>
                </button>

                <label className="flex-1 min-w-0 lg:flex-none lg:w-auto lg:ml-auto">
                  <span className="sr-only">Сортировка</span>
                  <select
                    aria-label="Сортировка мест"
                    value={facetState.sort}
                    onChange={(e) => handleSortChange(e.target.value as PlacesSortValue)}
                    className="ds-input w-full min-h-[44px] rounded-xl bg-[var(--bg-card)] border-[var(--border)] px-3 text-sm font-medium text-[var(--text-primary)]"
                  >
                    {PLACES_SORT_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {/* Активные чипы */}
              <ActiveFacetChips
                chips={evaluation.chips}
                onRemove={handleRemoveChip}
                onResetAll={resetAllFilters}
              />

              {/* Живой счётчик при активных фильтрах или поиске */}
              {!unfiltered && !initialError && (
                <p
                  className="mb-3 text-xs font-medium text-[var(--text-secondary)] tabular-nums"
                  aria-live="polite"
                  data-testid="places-filtered-count"
                >
                  Найдено {filteredCount} из {effectiveTotal} {plural(effectiveTotal, 'места', 'мест', 'мест')}
                </p>
              )}

              {/* Ошибка загрузки */}
              {initialError && allPlaces.length === 0 ? (
                <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-6 text-center">
                  <p className="text-base font-semibold text-[var(--text-primary)]">
                    Не удалось загрузить каталог мест
                  </p>
                  <p className="mt-1 text-sm text-[var(--text-secondary)]">
                    Попробуйте обновить страницу через минуту.
                  </p>
                </div>
              ) : visiblePlaces.length === 0 ? (
                <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-6 text-center">
                  <p className="text-base font-semibold text-[var(--text-primary)]">
                    По выбранным параметрам мест не нашлось
                  </p>
                  <p className="mt-1 text-sm text-[var(--text-secondary)]">
                    Попробуйте снять часть фильтров или изменить запрос.
                  </p>
                  <button
                    type="button"
                    onClick={resetAllFilters}
                    className="mt-4 inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[var(--accent)] px-5 text-sm font-semibold text-[var(--on-accent)] hover:bg-[var(--accent-hover)] transition-colors"
                  >
                    Сбросить фильтры
                  </button>

                  {showRouteFallback({ kind: 'place', query: facetState.search, placesCount: visiblePlaces.length, loading: false, error: initialError }) && initialRouteFallback.length > 0 && (
                    <div className="mt-6 text-left border-t border-[var(--border)] pt-5">
                      <h2 className="text-base font-semibold text-[var(--text-primary)] mb-3">
                        {ROUTE_FALLBACK_HEADING}
                      </h2>
                      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-3.5">
                        {initialRouteFallback.map((r) => (
                          <RouteCard key={r.id} route={r} />
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <>
                  <div
                    className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-3.5"
                    data-testid="places-grid"
                    onClick={() => rememberCatalogReturn(window.location.pathname + window.location.search, window.scrollY)}
                  >
                    {visiblePlaces.map((place, i) => (
                      <PlaceCatalogCard key={place.id} route={place} eager={i < 2} />
                    ))}
                  </div>

                  {unfiltered ? (
                    <CatalogPagination
                      page={safePage}
                      pages={pageCount}
                      hrefFor={(n) => (n <= 1 ? '/places' : `/places?page=${n}`)}
                      onPage={goToPage}
                    />
                  ) : (
                    renderFilteredPagination()
                  )}
                </>
              )}

              {/* Нижние SSR-ссылки: парки, категории, переход к маршрутам */}
              {!searching && (
                <div className="mt-8 space-y-5" data-testid="catalog-more-links">
                  <ParksStrip initialParks={initialParks} />
                  <CategoriesStrip categories={initialCategories} />
                  <div className="pt-2">
                    <Link
                      href="/routes"
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-card)] px-4 text-sm font-semibold text-[var(--accent)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] transition-colors"
                    >
                      <span>Смотреть маршруты по Камчатке</span>
                      <span aria-hidden="true">→</span>
                    </Link>
                  </div>
                </div>
              )}

              {/* Карточка MAX — в самом низу каталога, под ссылками; карточки мест и фильтры не тронуты. */}
              {!searching && <MaxPromoCard section="places" className="mt-8" />}
            </div>
          </div>
        </div>
      </main>

      {/* Полноэкранная шторка фильтров на 390 px (z-[120] поверх BottomNav) */}
      <FacetDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        specs={specs}
        state={facetState}
        evaluation={evaluation}
        onChange={updateFacetState}
        onReset={resetAllFilters}
        applyLabel={applyLabel}
        topSlot={
          <PlacesTravelerPartyCard
            state={facetState}
            evaluation={evaluation}
            onChange={updateFacetState}
          />
        }
      />
    </>
  );
}
