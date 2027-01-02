'use client';

/**
 * Список мест карты на телефоне — с поиском и фильтрами в самой шторке (#4926,
 * слово владельца 31.12: «список на карте должен быть с поиском и фильтрами
 * а не списком»). До этого дня шторка накрывала собой и поле поиска, и кнопку
 * «Фильтры», а что из них действует, по ней не было видно.
 *
 * Запрос и фильтр — те же, что у карты: набрал здесь — видно там. «С турами»
 * — тоже (#4941); «Ближе ко мне» — порядок списка, карту он не меняет.
 * Нажатие на строку ведёт карту к месту и открывает его карточку, страница
 * не меняется.
 *
 * Карта под шторкой живая (#4938): затемнения и захвата фокуса нет, высот три —
 * низкая (поиск, фильтры, счётчик), половина экрана и почти весь. Закрывают
 * крестиком, «Назад», Escape и смахиванием вниз с низкой высоты.
 */
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { ChevronDown, ChevronUp, Navigation, Search, Share2, X } from 'lucide-react';
import { PLACES_BEFORE_CATALOG, type MapCategoryOption, type MapPanelPlace, type MapSearchState } from '@/components/map/MapDesktopPanel';
import { AREA_EMPTY, AREA_WORDS, MapAreaChips, type MapAreaState } from '@/components/map/MapAreaChips';
import { MapSearchCatalog } from '@/components/map/MapSearchCatalog';
import { MapSearchStart, type MapSearchStartProps } from '@/components/map/MapSearchStart';
import { MapVoiceButton } from '@/components/map/MapVoiceButton';
import { PlaceThumb } from '@/components/map/PlaceThumb';
import { PlaceWantButton } from '@/components/places/PlaceWantButton';
import { FoundTitle, PlaceFacts, PlacesNotFound, SearchReadingNote } from '@/components/map/MapSearchText';
import { useOverlayEscape } from '@/hooks/use-modal-dialog';
import { useLocalWishlistIds } from '@/hooks/use-wishlist';
import { plural } from '@/lib/home/data-freshness';
import { hasTours, offersFirst } from '@/lib/map/place-list-order';
import type { PlaceReach } from '@/lib/map/place-reach';
import { clusterGroupHeading } from '@/lib/map/cluster-sheet';
import {
  MAP_LIST_BATCH_SIZE, MCHS_TOP16_CAPTION,
  buildKuzmichAreaHref, formatPresetLabels, formatShowMoreLabel,
} from '@/lib/map/v2-helpers';
import { OTHER_PLACES } from '@/lib/map/place-filter';
import { ON_ROUTE_FILTER } from '@/lib/places/on-route';

export interface SheetPlace extends MapPanelPlace {
  /** Туров к месту; null — не прочиталось или офлайн-список. */
  placeTours?: number | null;
  /** Через место идёт живой маршрут; null — не знаем. */
  onRoute?: boolean | null;
  /** Закрытие или предупреждение места — готовыми словами. */
  notice?: string | null;
  /** Уменьшенный снимок места; null — снимка нет или список офлайн. */
  thumbUrl?: string | null;
}

export type SheetSize = 'low' | 'half' | 'full';

export interface MobilePlacesSheetProps {
  /** Места под общим запросом и фильтром карты. */
  places: readonly SheetPlace[];
  allCount: number;
  onRouteCount: number;
  loading: boolean;
  search: MapSearchState;
  /** Что показать в пустом поле, пока в нём стоит курсор. */
  start: MapSearchStartProps;
  onSearchFocus: () => void;
  /** Знаем, какие места на маршрутах; в скачанном пакете этого нет — фильтров по маршрутам тоже. */
  routesKnown: boolean;
  /** Экран без сети: левой панели там нет, и список нужен и на широком экране. */
  anyWidth?: boolean;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  activeFilter: string;
  top16Active: boolean;
  /** «С турами» — общий отбор страницы; `places` приходят до него. */
  withTours: boolean;
  onWithTours: (on: boolean) => void;
  /** Часть карты (#5020): `places` приходят уже отобранными; при запросе не действует. */
  area: MapAreaState;
  /**
   * Список мест одной группы (#5065): `places` — только они.
   * «Сбросить» возвращает общий список.
   */
  group?: { onClear: () => void } | null;
  categoryOptions: readonly MapCategoryOption[];
  onSelectPreset: (preset: 'on_route' | 'all' | 'top16') => void;
  onSelectCategory: (id: string) => void;
  /**
   * Все загруженные места, без фильтра вида. Фильтр «Отложенные» показывает
   * ровно отмеченные из этого списка, а не пересечение с текущим видом.
   * Нет — берётся `places`.
   */
  catalog?: readonly SheetPlace[];
  /** От чего меряем: от человека, а если его точки на Камчатке нет — от города. */
  reach: PlaceReach;
  onPick: (p: MapPanelPlace) => void;
  onClose: () => void;
  /** Скопировать адрес карты с текущим запросом и фильтрами. Нет — кнопки нет. */
  onShare?: () => void;
  size: SheetSize;
  onSize: (size: SheetSize) => void;
  /** Высота шторки: на неё карта поднимает кнопки и подпись источника. */
  onHeight?: (px: number) => void;
}

const SWIPE_PX = 60;
/** Видов мест кнопками сразу; остальные — под «Ещё». */
const CATEGORY_CHIPS = 4;
const SIZES: readonly SheetSize[] = ['low', 'half', 'full'];
const SHEET_HEIGHT: Record<SheetSize, string> = {
  low: 'auto',
  half: '50dvh',
  // Сверху остаётся полоска карты под шапкой.
  full: 'calc(100dvh - var(--bottom-nav-h, 0px) - 132px)',
};

function chipClass(on: boolean): string {
  return `shrink-0 min-h-[44px] px-3 rounded-full border text-xs font-semibold whitespace-nowrap tabular-nums ${
    on
      ? 'bg-[var(--accent)] text-[var(--on-accent)] border-[var(--accent)]'
      : 'bg-[var(--bg-primary)] text-[var(--text-primary)] border-[var(--border)]'
  }`;
}

export function MobilePlacesSheet({
  places, allCount, onRouteCount, loading, search, start, onSearchFocus, routesKnown, anyWidth = false, searchQuery, onSearchChange, activeFilter, top16Active, withTours, onWithTours,
  area, group = null, categoryOptions, onSelectPreset, onSelectCategory, catalog, reach, onPick, onClose, onShare, size, onSize, onHeight,
}: MobilePlacesSheetProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  useOverlayEscape(true, onClose, rootRef);
  // Диктор читает открывшийся список; Tab после него свободен — карта живая.
  useEffect(() => { rootRef.current?.focus({ preventScroll: true }); }, []);
  const onHeightRef = useRef(onHeight);
  useEffect(() => { onHeightRef.current = onHeight; });
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const tell = () => onHeightRef.current?.(el.offsetHeight);
    tell();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(tell);
    ro.observe(el);
    return () => ro.disconnect();
  }, [size]);
  // На широком экране шторка скрыта стилем (lg:hidden): планшет повернули —
  // закрываем, иначе «Назад» и Escape доставались бы невидимому списку.
  const onCloseRef = useRef(onClose);
  useEffect(() => { onCloseRef.current = onClose; });
  useEffect(() => {
    if (anyWidth || typeof window.matchMedia !== 'function') return;
    const wide = window.matchMedia('(min-width: 1024px)');
    const check = () => { if (wide.matches) onCloseRef.current(); };
    check();
    wide.addEventListener?.('change', check);
    return () => wide.removeEventListener?.('change', check);
  }, [anyWidth]);
  const [moreOpen, setMoreOpen] = useState(false);
  // Кнопка появилась в начале ряда — ряд, прокрученный вбок, показывает его начало.
  const chipsRef = useRef<HTMLDivElement>(null);
  const canTakeArea = area.hereCount !== null;
  useEffect(() => { if (canTakeArea && chipsRef.current) chipsRef.current.scrollLeft = 0; }, [canTakeArea]);
  // Курсор в пустом поле: вместо списка — недавние, виды и ближайшие.
  const [starting, setStarting] = useState(false);
  // Порядок выбран для своей точки отсчёта: её сменили — он больше не действует.
  const origin = reach.fromMe ? 'me' : 'city';
  const [sortedFrom, setSortedFrom] = useState<'me' | 'city' | null>(null);
  const nearest = sortedFrom === origin;
  const [savedOnly, setSavedOnly] = useState(false);
  const savedIds = useLocalWishlistIds('place');
  const savedSet = useMemo(() => new Set(savedIds), [savedIds]);
  const savedPlaces = useMemo(
    () => (catalog ?? places).filter((p) => savedSet.has(p.id)),
    [catalog, places, savedSet],
  );
  if (savedOnly && savedPlaces.length === 0) setSavedOnly(false);

  const query = searchQuery.trim();
  const category = query ? null : categoryOptions.find((c) => c.id === activeFilter && !top16Active) ?? null;
  const listKey = `${query}|${activeFilter}|${top16Active}|${withTours}|${nearest}|${savedOnly}|${area.on ? places.length : ''}|${group ? places.length : ''}`;
  const [batch, setBatch] = useState({ key: listKey, count: MAP_LIST_BATCH_SIZE });
  const shown = batch.key === listKey ? batch.count : MAP_LIST_BATCH_SIZE;

  const toursCount = useMemo(() => places.filter(hasTours).length, [places]);
  const { list, order } = useMemo<{ list: readonly SheetPlace[]; order: string }>(() => {
    const kept = savedOnly ? savedPlaces : withTours ? places.filter(hasTours) : places;
    if (nearest) {
      return { list: kept.map((p) => ({ p, d: reach.metres(p) })).sort((a, b) => a.d - b.d).map((x) => x.p), order: reach.fromMe ? 'Ближайшие к вам — первыми' : 'Сначала ближе к Петропавловску' };
    }
    if (savedOnly) return { list: kept, order: 'Только отмеченные «Хочу сюда»' };
    if (query) return { list: kept, order: 'По совпадению с запросом' };
    if (top16Active) return { list: kept, order: 'В порядке отчёта МЧС' };
    const { list: ordered, note } = offersFirst(kept);
    return { list: ordered, order: note };
  }, [places, withTours, nearest, reach, query, top16Active, savedOnly, savedPlaces]);

  const presets = formatPresetLabels({ onRoute: onRouteCount, all: allCount, loading });
  // При запросе фильтр не действует: поиск идёт по всем местам. Нажатый фильтр
  // снимает запрос — иначе кнопка нажалась бы, а список не изменился.
  const isOn = (id: 'on_route' | 'all' | 'top16') => !savedOnly && !query && (
    id === 'top16' ? top16Active : !top16Active && activeFilter === (id === 'on_route' ? ON_ROUTE_FILTER : 'all')
  );
  const pickPreset = (id: 'on_route' | 'top16') => {
    setSavedOnly(false);
    setStarting(false);
    if (query) onSearchChange('');
    const already = id === 'top16' && top16Active;
    if (!query || !already) onSelectPreset(id);
  };
  // Виды мест — кнопками, самые частые сразу. Выбранный из-под «Ещё» остаётся на виду.
  const { chips, rest } = useMemo(() => {
    // «Другие места» — не вид, а остаток; толчки — обстановка: оба в конце.
    const tail = (c: MapCategoryOption) => (c.layer ? 2 : c.id === OTHER_PLACES ? 1 : 0);
    const all = [...categoryOptions].sort((a, b) => tail(a) - tail(b) || (b.count ?? 0) - (a.count ?? 0));
    const top = all.filter((c, i) => (i < CATEGORY_CHIPS && tail(c) === 0) || c.id === category?.id);
    return { chips: top, rest: all.filter((c) => !top.includes(c)) };
  }, [categoryOptions, category]);
  const pickCategory = (id: string) => {
    setSavedOnly(false);
    setStarting(false);
    setMoreOpen(false);
    if (query) onSearchChange('');
    // Второе нажатие снимает вид — но только если он сейчас действует.
    onSelectCategory(category?.id === id ? 'all' : id);
  };
  const categoryChip = (c: MapCategoryOption) => (
    <button key={c.id} type="button" aria-pressed={!savedOnly && category?.id === c.id} onClick={() => pickCategory(c.id)} className={chipClass(!savedOnly && category?.id === c.id)}>
      {`${c.label} · ${c.count === null ? 'не прочитаны' : (c.layer ? c.pending : loading) ? '…' : c.count}`}
    </button>
  );
  const reset = () => {
    setSavedOnly(false);
    setMoreOpen(false);
    setStarting(false);
    onSearchChange('');
    onWithTours(false);
    onSelectPreset('all');
  };

  const scope = savedOnly ? 'Отложенные'
    : query ? `Поиск «${query}» по всем местам`
    : top16Active ? MCHS_TOP16_CAPTION
    : category ? category.label
    : activeFilter === ON_ROUTE_FILTER ? 'Места, через которые идёт маршрут'
    : null;
  const kept = withTours && !savedOnly ? (scope ? `${scope} · только с турами` : 'Только места с турами') : scope;
  const active = area.on && !query && !savedOnly ? (kept ? `${kept} · в выбранной части карты` : AREA_WORDS) : kept;
  const wholeKrai = isOn('all') && !withTours && !area.on && !group && !savedOnly;

  const empty = loading && allCount === 0 ? 'Загружаем места…'
    : allCount === 0 ? 'Список мест не загрузился. Проверьте связь и обновите страницу.'
    : category?.layer ? `${category.pending ? 'Загружаем толчки за сутки…'
      : category.count === null ? 'Свежая сводка о толчках не загрузилась.'
      : category.count === 0 ? 'Толчков за сутки в сводке нет.'
      : 'На карте сейчас толчки, а не места.'} Чтобы вернуть список мест, нажмите «Сбросить».`
    : area.on && !query ? AREA_EMPTY
    : withTours && places.length > 0 ? 'Среди этих мест нет мест с турами.'
    : query ? null
    : 'По этому фильтру мест не найдено.';

  const dragFrom = useRef<number | null>(null);
  const onTouchEnd = (y: number) => {
    const from = dragFrom.current;
    dragFrom.current = null;
    if (from === null) return;
    const at = SIZES.indexOf(size);
    if (y - from > SWIPE_PX) { if (at === 0) onClose(); else onSize(SIZES[at - 1]!); }
    else if (from - y > SWIPE_PX && at < SIZES.length - 1) onSize(SIZES[at + 1]!);
  };
  const placesWord = `${list.length} ${plural(list.length, 'место', 'места', 'мест')}`;

  return (
    <div
      ref={rootRef}
      role="region"
      tabIndex={-1}
      aria-labelledby="mobile-places-title"
      data-testid="mobile-places-sheet"
      data-map-cover
      data-size={size}
      className={`${anyWidth ? 'lg:left-4 lg:right-auto lg:w-[420px]' : 'lg:hidden'} fixed left-0 right-0 z-[680] rounded-t-2xl border border-[var(--border)] bg-[var(--bg-card)] shadow-2xl flex flex-col outline-none`}
      style={{ bottom: 'var(--bottom-nav-h, 0px)', height: SHEET_HEIGHT[size] }}
    >
      <div
        data-testid="mobile-places-grip"
        className="shrink-0 pt-2"
        style={{ touchAction: 'pan-x' }}
        onTouchStart={(e) => { dragFrom.current = e.touches[0].clientY; }}
        onTouchEnd={(e) => onTouchEnd(e.changedTouches[0].clientY)}
      >
        <span aria-hidden="true" className="block mx-auto mb-1 h-1 w-9 rounded-full bg-[var(--border-strong,var(--border))]" />
        <div className="flex items-center pl-3 pr-1">
          <div className="relative flex-1 min-w-0 flex items-center">
            <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3 pointer-events-none" aria-hidden="true" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => { setSavedOnly(false); onSearchChange(e.target.value); }}
              // Клавиатура закрывает низ экрана — список уходит вверх.
              onFocus={() => { onSize('full'); setMoreOpen(false); setStarting(true); onSearchFocus(); }}
              placeholder="Место или вулкан"
              aria-label="Поиск в списке мест"
              className="[&::-webkit-search-cancel-button]:hidden w-full min-h-[44px] pl-9 pr-11 rounded-lg border border-[var(--border)] bg-[var(--bg-primary)] text-base text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)]"
            />
            {!searchQuery && <MapVoiceButton onText={(t) => { setSavedOnly(false); onSearchChange(t); }} className="absolute right-0" />}
            {searchQuery && (
              <button
                type="button"
                onClick={() => onSearchChange('')}
                aria-label="Очистить поиск"
                className="absolute right-0 w-11 h-11 flex items-center justify-center text-[var(--text-muted)]"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
          {onShare && (
            <button
              type="button"
              onClick={onShare}
              aria-label="Поделиться картой"
              className="shrink-0 w-11 h-11 flex items-center justify-center rounded-lg text-[var(--text-secondary)]"
            >
              <Share2 className="w-5 h-5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => onSize(size === 'half' ? 'full' : 'half')}
            aria-label={size === 'full' ? 'Уменьшить список' : 'Развернуть список'}
            className="shrink-0 w-11 h-11 flex items-center justify-center rounded-lg text-[var(--text-secondary)]"
          >
            {size === 'full' ? <ChevronDown className="w-5 h-5" /> : <ChevronUp className="w-5 h-5" />}
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть список мест"
            className="shrink-0 w-11 h-11 flex items-center justify-center rounded-lg text-[var(--text-secondary)]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <div ref={chipsRef} role="group" aria-label="Фильтры списка" className="flex gap-1.5 overflow-x-auto scrollbar-hide px-3 py-2">
          <MapAreaChips area={{ ...area, onTake: () => { setStarting(false); area.onTake(); } }} />
          <button type="button" aria-pressed={wholeKrai} onClick={reset} className={chipClass(wholeKrai)}>{presets.all}</button>
          {savedPlaces.length > 0 && (
            <button
              type="button"
              aria-pressed={savedOnly}
              onClick={() => { setStarting(false); setSavedOnly((v) => !v); }}
              className={chipClass(savedOnly)}
            >
              {`Отложенные · ${savedPlaces.length}`}
            </button>
          )}
          {routesKnown && <button type="button" aria-pressed={isOn('on_route')} onClick={() => pickPreset('on_route')} className={chipClass(isOn('on_route'))}>{presets.onRoute}</button>}
          {(toursCount > 0 || withTours) && (
            <button type="button" aria-pressed={withTours && !savedOnly} onClick={() => { setSavedOnly(false); setStarting(false); onWithTours(!withTours); }} className={chipClass(withTours && !savedOnly)}>
              {`С турами · ${toursCount}`}
            </button>
          )}
          {chips.map(categoryChip)}
          {routesKnown && <button type="button" aria-pressed={isOn('top16')} onClick={() => pickPreset('top16')} className={chipClass(isOn('top16'))}>{`${presets.top16} · популярные маршруты`}</button>}
          {rest.length > 0 && (
            <button type="button" aria-expanded={moreOpen} onClick={() => { if (!moreOpen && size === 'low') onSize('half'); setMoreOpen((v) => !v); }} className={chipClass(false)}>Ещё</button>
          )}
        </div>
        <div className="flex items-center gap-1 min-h-[44px] pl-4 pr-1 border-b border-[var(--border)]">
          <div role="status" className="flex-1 min-w-0 py-1">
            <h2 id="mobile-places-title" className="text-sm font-semibold text-[var(--text-primary)] tabular-nums">
              {group && !savedOnly ? clusterGroupHeading(list.length) : loading && allCount === 0 ? 'Места на карте' : active ? `${active} · ${placesWord}` : placesWord}
            </h2>
            {list.length > 1 && <p className="text-xs text-[var(--text-secondary)]">{order}</p>}
          </div>
          {(active || group) && (
            <button type="button" onClick={() => { group?.onClear(); reset(); }} className="shrink-0 min-h-[44px] px-2 text-xs font-semibold text-[var(--accent)]">Сбросить</button>
          )}
          <button
            type="button"
            aria-pressed={nearest}
            onClick={() => { setStarting(false); setSortedFrom(nearest ? null : origin); }}
            className={`shrink-0 inline-flex items-center gap-1 min-h-[44px] px-2 rounded-lg text-xs font-semibold ${nearest ? 'text-[var(--accent)] bg-[var(--bg-secondary)]' : 'text-[var(--text-secondary)]'}`}
          >
            <Navigation className="w-3.5 h-3.5" aria-hidden="true" />
            {reach.fromMe ? 'Ближе ко мне' : 'Ближе к городу'}
          </button>
        </div>
      </div>

      {size !== 'low' && (
        <div className="flex-1 overflow-y-auto overscroll-contain px-4 pb-3">
          {moreOpen && (
            <div role="group" aria-label="Другие виды мест" className="flex flex-wrap gap-1.5 py-3 border-b border-[var(--border)]">
              {rest.map(categoryChip)}
            </div>
          )}
          {starting && !query ? (
            <MapSearchStart {...start} onPickKind={(id) => { setStarting(false); start.onPickKind(id); }} />
          ) : (
          <>
          <SearchReadingNote query={searchQuery} reading={search.reading} onAsTyped={search.onAsTyped} />
          {list.length === 0 && (empty === null
            ? <><PlacesNotFound query={searchQuery} search={search} /><MapSearchCatalog catalog={search.catalog} /></>
            : <p role="status" className="py-4 text-center text-sm text-[var(--text-secondary)]">{empty}</p>)}
          {list.slice(0, shown).map((place, i) => (
            <Fragment key={place.id}>
            <div className="flex w-full items-center gap-1 border-b border-[var(--border)]">
              <button
                type="button"
                onClick={() => onPick(place)}
                className="flex min-h-[44px] min-w-0 flex-1 items-center gap-3 py-2 text-left"
              >
                <PlaceThumb src={routesKnown ? place.thumbUrl ?? null : null} kind={place.locationType} />
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-[var(--text-primary)]"><FoundTitle title={place.title} foundAs={place.foundAs} query={search.mark} /></span>
                  <PlaceFacts place={place} reach={reach} />
                </span>
              </button>
              <PlaceWantButton placeId={place.id} name={place.title} />
            </div>
            {query && i === Math.min(PLACES_BEFORE_CATALOG, list.length) - 1 && <MapSearchCatalog catalog={search.catalog} />}
            </Fragment>
          ))}
          {list.length > shown && (
            <button
              type="button"
              onClick={() => setBatch({ key: listKey, count: shown + MAP_LIST_BATCH_SIZE })}
              className="mt-3 w-full min-h-[44px] rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)] text-xs font-semibold text-[var(--text-primary)]"
            >
              {formatShowMoreLabel(list.length - shown)}
            </button>
          )}
          </>
          )}
          <Link
            href={buildKuzmichAreaHref(query || category?.label || null)}
            className="inline-flex min-h-[44px] items-center text-xs font-semibold text-[var(--accent)] hover:underline"
          >
            Спросить Кузьмича про этот район
          </Link>
        </div>
      )}
    </div>
  );
}
