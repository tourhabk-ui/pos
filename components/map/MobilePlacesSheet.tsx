'use client';

/**
 * Список мест карты на телефоне — с поиском и фильтрами в самой шторке (#4926,
 * слово владельца 31.12: «список на карте должен быть с поиском и фильтрами
 * а не списком»). До этого дня шторка накрывала собой и поле поиска, и кнопку
 * «Фильтры», а что из них действует, по ней не было видно.
 *
 * Запрос и фильтр — те же, что у карты: набрал здесь — видно там. «С турами»
 * и «Ближе ко мне» живут только в списке: в слое карты числа туров нет.
 * Нажатие на строку ведёт карту к месту и открывает его карточку, страница
 * не меняется.
 */
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { ChevronDown, ChevronUp, Search, X } from 'lucide-react';
import { PLACES_BEFORE_CATALOG, type MapCategoryOption, type MapPanelPlace, type MapSearchState } from '@/components/map/MapDesktopPanel';
import { MapSearchCatalog } from '@/components/map/MapSearchCatalog';
import { MapSearchStart, type MapSearchStartProps } from '@/components/map/MapSearchStart';
import { MapVoiceButton } from '@/components/map/MapVoiceButton';
import { MapCategoryOptions } from '@/components/map/MapCategoryOptions';
import { FoundTitle, PlaceFacts, PlacesNotFound, SearchReadingNote } from '@/components/map/MapSearchText';
import { useModalDialog } from '@/hooks/use-modal-dialog';
import {
  MAP_LIST_BATCH_SIZE, MAP_PLACES_INDEX_ANCHOR, MCHS_TOP16_CAPTION,
  buildKuzmichAreaHref, formatAllPlacesAnchorLabel, formatPresetLabels, formatShowMoreLabel,
} from '@/lib/map/v2-helpers';
import { ON_ROUTE_FILTER } from '@/lib/places/on-route';

export interface SheetPlace extends MapPanelPlace {
  /** Туров к месту; null — не прочиталось или офлайн-список. */
  placeTours?: number | null;
  /** Через место идёт живой маршрут; null — не знаем. */
  onRoute?: boolean | null;
  /** Закрытие или предупреждение места — готовыми словами. */
  notice?: string | null;
}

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
  categoryOptions: readonly MapCategoryOption[];
  onSelectPreset: (preset: 'on_route' | 'all' | 'top16') => void;
  onSelectCategory: (id: string) => void;
  /** Метры до места; null — своей точки у карты нет, и «Ближе ко мне» не предлагается. */
  distanceTo: ((p: MapPanelPlace) => number) | null;
  onPick: (p: MapPanelPlace) => void;
  onClose: () => void;
}

const SWIPE_PX = 60;

function chipClass(on: boolean): string {
  return `shrink-0 min-h-[44px] px-3 rounded-full border text-xs font-semibold whitespace-nowrap tabular-nums ${
    on
      ? 'bg-[var(--accent)] text-[var(--on-accent)] border-[var(--accent)]'
      : 'bg-[var(--bg-primary)] text-[var(--text-primary)] border-[var(--border)]'
  }`;
}

export function MobilePlacesSheet({
  places, allCount, onRouteCount, loading, search, start, onSearchFocus, routesKnown, anyWidth = false, searchQuery, onSearchChange, activeFilter, top16Active,
  categoryOptions, onSelectPreset, onSelectCategory, distanceTo, onPick, onClose,
}: MobilePlacesSheetProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  useModalDialog(rootRef, onClose);
  // На широком экране шторка скрыта стилем (lg:hidden), а замок прокрутки и
  // фокуса остался бы: планшет повернули — и страница не отвечает. Закрываем.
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
  const [tall, setTall] = useState(false);
  // Курсор в пустом поле: вместо списка — недавние, виды и ближайшие.
  const [starting, setStarting] = useState(false);
  const [withTours, setWithTours] = useState(false);
  const [nearest, setNearest] = useState(false);

  const query = searchQuery.trim();
  const category = query ? null : categoryOptions.find((c) => c.id === activeFilter && !top16Active) ?? null;
  const sortNear = nearest && distanceTo !== null;
  const listKey = `${query}|${activeFilter}|${top16Active}|${withTours}|${sortNear}`;
  const [batch, setBatch] = useState({ key: listKey, count: MAP_LIST_BATCH_SIZE });
  const shown = batch.key === listKey ? batch.count : MAP_LIST_BATCH_SIZE;

  const toursCount = useMemo(() => places.filter((p) => (p.placeTours ?? 0) > 0).length, [places]);
  const list = useMemo(() => {
    const kept = withTours ? places.filter((p) => (p.placeTours ?? 0) > 0) : places;
    if (!sortNear || !distanceTo) return kept;
    return kept.map((p) => ({ p, d: distanceTo(p) })).sort((a, b) => a.d - b.d).map((x) => x.p);
  }, [places, withTours, sortNear, distanceTo]);

  const presets = formatPresetLabels({ onRoute: onRouteCount, all: allCount, loading });
  // При запросе фильтр не действует: поиск идёт по всем местам. Нажатый фильтр
  // снимает запрос — иначе кнопка нажалась бы, а список не изменился.
  const isOn = (id: 'on_route' | 'all' | 'top16') => !query && (
    id === 'top16' ? top16Active : !top16Active && activeFilter === (id === 'on_route' ? ON_ROUTE_FILTER : 'all')
  );
  const pickPreset = (id: 'on_route' | 'top16') => {
    setStarting(false);
    if (query) onSearchChange('');
    const already = id === 'top16' && top16Active;
    if (!query || !already) onSelectPreset(id);
  };
  const reset = () => {
    setStarting(false);
    onSearchChange('');
    setWithTours(false);
    onSelectPreset('all');
  };

  const scope = query ? `Поиск «${query}» по всем местам`
    : top16Active ? MCHS_TOP16_CAPTION
    : category ? category.label
    : activeFilter === ON_ROUTE_FILTER ? 'Места, через которые идёт маршрут'
    : null;
  const active = withTours ? (scope ? `${scope} · только с турами` : 'Только места с турами') : scope;

  const empty = loading && allCount === 0 ? 'Загружаем места…'
    : allCount === 0 ? 'Список мест не загрузился. Проверьте связь и обновите страницу.'
    : category?.layer ? `${category.pending ? 'Загружаем толчки за сутки…'
      : category.count === null ? 'Свежая сводка о толчках не загрузилась.'
      : category.count === 0 ? 'Толчков за сутки в сводке нет.'
      : 'На карте сейчас толчки, а не места.'} Чтобы вернуть список мест, нажмите «Сбросить».`
    : withTours && places.length > 0 ? 'Среди этих мест нет мест с турами.'
    : query ? null
    : 'По этому фильтру мест не найдено.';

  const dragFrom = useRef<number | null>(null);
  const onTouchEnd = (y: number) => {
    const from = dragFrom.current;
    dragFrom.current = null;
    if (from === null) return;
    if (y - from > SWIPE_PX) { if (tall) setTall(false); else onClose(); }
    else if (from - y > SWIPE_PX) setTall(true);
  };

  return (
    <>
      <div className={`${anyWidth ? '' : 'lg:hidden '}fixed inset-0 z-[675] bg-black/25`} onClick={onClose} />
      <div
        ref={rootRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="mobile-places-title"
        data-testid="mobile-places-sheet"
        data-size={tall ? 'full' : 'half'}
        className={`${anyWidth ? 'lg:left-4 lg:right-auto lg:w-[420px]' : 'lg:hidden'} fixed left-0 right-0 z-[680] rounded-t-2xl border border-[var(--border)] bg-[var(--bg-card)] shadow-2xl flex flex-col`}
        style={{
          bottom: 'var(--bottom-nav-h, 0px)',
          height: tall ? 'calc(100dvh - var(--bottom-nav-h, 0px) - 132px)' : '62dvh',
        }}
      >
        <div
          className="shrink-0"
          onTouchStart={(e) => { dragFrom.current = e.touches[0].clientY; }}
          onTouchEnd={(e) => onTouchEnd(e.changedTouches[0].clientY)}
        >
          <div className="flex items-center justify-between pl-4 pr-2 pt-1">
            <h2 id="mobile-places-title" className="text-sm font-semibold text-[var(--text-primary)] tabular-nums">
              {loading && allCount === 0 ? 'Места на карте' : `Места на карте · ${list.length}`}
            </h2>
            <div className="flex items-center">
              <button
                type="button"
                onClick={() => setTall((v) => !v)}
                aria-expanded={tall}
                aria-label={tall ? 'Уменьшить список' : 'Развернуть список'}
                className="w-11 h-11 flex items-center justify-center rounded-lg text-[var(--text-secondary)]"
              >
                {tall ? <ChevronDown className="w-5 h-5" /> : <ChevronUp className="w-5 h-5" />}
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Закрыть список мест"
                className="w-11 h-11 flex items-center justify-center rounded-lg text-[var(--text-secondary)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
          <div className="px-3 relative flex items-center">
            <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-6 pointer-events-none" aria-hidden="true" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              // Клавиатура закрывает низ экрана — список уходит вверх.
              onFocus={() => { setTall(true); setStarting(true); onSearchFocus(); }}
              placeholder="Место или вулкан"
              aria-label="Поиск в списке мест"
              className="[&::-webkit-search-cancel-button]:hidden w-full min-h-[44px] pl-9 pr-11 rounded-lg border border-[var(--border)] bg-[var(--bg-primary)] text-base text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)]"
            />
            {!searchQuery && <MapVoiceButton onText={(t) => { onSearchChange(t); }} className="absolute right-3" />}
            {searchQuery && (
              <button
                type="button"
                onClick={() => onSearchChange('')}
                aria-label="Очистить поиск"
                className="absolute right-3 w-11 h-11 flex items-center justify-center text-[var(--text-muted)]"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
        <div role="group" aria-label="Фильтры списка" className="shrink-0 flex gap-1.5 overflow-x-auto px-3 py-2">
          <button type="button" aria-pressed={isOn('all') && !withTours} onClick={reset} className={chipClass(isOn('all') && !withTours)}>{presets.all}</button>
          {(toursCount > 0 || withTours) && (
            <button type="button" aria-pressed={withTours} onClick={() => { setStarting(false); setWithTours((v) => !v); }} className={chipClass(withTours)}>
              {`С турами · ${toursCount}`}
            </button>
          )}
          <select
            aria-label="Категория мест"
            value={category ? category.id : 'all'}
            onChange={(e) => { setStarting(false); if (query) onSearchChange(''); onSelectCategory(e.target.value); }}
            className={`${chipClass(category !== null)} max-w-[46vw]`}
          >
            <MapCategoryOptions options={categoryOptions} loading={loading} />
          </select>
          {distanceTo !== null && (
            <button type="button" aria-pressed={sortNear} onClick={() => { setStarting(false); setNearest((v) => !v); }} className={chipClass(sortNear)}>Ближе ко мне</button>
          )}
          {routesKnown && <>
          <button type="button" aria-pressed={isOn('on_route')} onClick={() => pickPreset('on_route')} className={chipClass(isOn('on_route'))}>{presets.onRoute}</button>
          <button type="button" aria-pressed={isOn('top16')} onClick={() => pickPreset('top16')} className={chipClass(isOn('top16'))}>{presets.top16}</button>
          </>}
        </div>
        {active && (
          <div className="shrink-0 flex items-center justify-between gap-2 pl-4 pr-2 border-b border-[var(--border)]">
            <p role="status" className="min-w-0 text-xs text-[var(--text-secondary)]">{active}</p>
            <button type="button" onClick={reset} className="shrink-0 min-h-[44px] px-2 text-xs font-semibold text-[var(--accent)]">Сбросить</button>
          </div>
        )}

        <div className="flex-1 overflow-y-auto overscroll-contain p-3 space-y-2">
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
            <button
              type="button"
              onClick={() => onPick(place)}
              className="block w-full min-h-[44px] rounded-lg border border-[var(--border)] bg-[var(--bg-primary)] px-3 py-2 text-left"
            >
              <span className="block text-sm font-semibold text-[var(--text-primary)]"><FoundTitle title={place.title} foundAs={place.foundAs} query={search.mark} /></span>
              <PlaceFacts place={place} metres={distanceTo ? distanceTo(place) : null} />
            </button>
            {query && i === Math.min(PLACES_BEFORE_CATALOG, list.length) - 1 && <MapSearchCatalog catalog={search.catalog} />}
            </Fragment>
          ))}
          {list.length > shown && (
            <button
              type="button"
              onClick={() => setBatch({ key: listKey, count: shown + MAP_LIST_BATCH_SIZE })}
              className="w-full min-h-[44px] rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)] text-xs font-semibold text-[var(--text-primary)]"
            >
              {formatShowMoreLabel(list.length - shown)}
            </button>
          )}
          </>
          )}
          <div className="flex flex-wrap items-center justify-between gap-x-3">
            <Link
              href={buildKuzmichAreaHref(query || category?.label || null)}
              className="inline-flex min-h-[44px] items-center text-xs font-semibold text-[var(--accent)] hover:underline"
            >
              Спросить Кузьмича про этот район
            </Link>
            {/* Указателя под картой на экране без сети нет. */}
            {routesKnown && <a
              href={MAP_PLACES_INDEX_ANCHOR}
              onClick={onClose}
              className="inline-flex min-h-[44px] items-center text-xs font-semibold text-[var(--text-secondary)] hover:underline"
            >
              {formatAllPlacesAnchorLabel(allCount)}
            </a>}
          </div>
        </div>
      </div>
    </>
  );
}
