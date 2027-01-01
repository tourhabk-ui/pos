'use client';

/**
 * Находки под строкой поиска на мобильной /map. До 27.12 запрос менял только
 * число на пилюле «Список · N» внизу экрана, и поиск выглядел неработающим.
 * Нажатие на находку ведёт карту к месту; пустой исход назван словами, и
 * «список не загрузился» не выдаётся за «ничего не нашлось» (§4.0).
 *
 * Список закрывает верх карты, поэтому уходит по нажатию мимо поиска и по
 * Escape — через общую стопку слоёв. `useOverlayEscape` здесь не подходит: он
 * вернул бы фокус в строку поиска, и на телефоне поверх карты снова выехала бы
 * клавиатура. Фокус возвращается только по Escape с самой находки.
 */
import { useEffect, useRef, type RefObject } from 'react';
import { MapPin } from 'lucide-react';
import { PlaceWantButton } from '@/components/places/PlaceWantButton';
import { FoundTitle, PlaceFacts, PlacesNotFound, SearchReadingNote } from '@/components/map/MapSearchText';
import { MapSearchCatalog } from '@/components/map/MapSearchCatalog';
import { MapSearchStart, type MapSearchStartProps } from '@/components/map/MapSearchStart';
import type { MapPanelPlace, MapSearchState } from '@/components/map/MapDesktopPanel';
import type { SheetPlace } from '@/components/map/MobilePlacesSheet';
import { PLACE_KIND_COLOR } from '@/lib/map/place-marker-icons';
import { pushOverlay } from '@/lib/ui/overlay-stack';

/** Мест под строкой — немного: ниже должны быть видны туры и маршруты. */
export const MAP_SEARCH_SHOWN = 4;

export interface MapSearchResultsProps {
  query: string;
  places: readonly SheetPlace[];
  distanceTo: ((p: MapPanelPlace) => number) | null;
  /** Мест в списке карты до поиска: ноль после загрузки — список не пришёл. */
  total: number;
  loading: boolean;
  search: MapSearchState;
  /** Пустое поле: недавние, виды, ближайшие. */
  start: MapSearchStartProps;
  onPick: (place: MapPanelPlace) => void;
  onShowAll: () => void;
  onClose: () => void;
  /** Блок поиска целиком: нажатие внутри него список не закрывает. */
  searchRef: RefObject<HTMLElement | null>;
}

export function MapSearchResults({ query, places, distanceTo, total, loading, search, start, onPick, onShowAll, onClose, searchRef }: MapSearchResultsProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => { onCloseRef.current = onClose; });

  useEffect(() => {
    const pop = pushOverlay({
      onEscape: () => {
        if (listRef.current?.contains(document.activeElement)) searchRef.current?.querySelector('input')?.focus();
        onCloseRef.current();
      },
    });
    // Захват: карта забирает нажатия себе, до документа они могут не дойти.
    const onPointerDown = (e: PointerEvent) => {
      if (!(e.target instanceof Node) || !searchRef.current?.contains(e.target)) onCloseRef.current();
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      pop();
      document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [searchRef]);

  const empty = !query.trim();
  const message = places.length > 0 || (empty && total > 0) ? null
    : loading ? 'Загружаем места…'
    : total === 0 ? 'Список мест не загрузился. Проверьте связь и обновите страницу.'
    : null;

  return (
    <div
      ref={listRef}
      data-testid="map-search-results"
      className="mt-2 max-h-[45dvh] overflow-y-auto rounded-xl border border-[var(--border)] bg-[var(--bg-card)] shadow-lg"
    >
      {message ? (
        <p role="status" className="px-4 py-3 text-sm text-[var(--text-secondary)]">{message}</p>
      ) : empty ? (
        <div className="p-3"><MapSearchStart {...start} /></div>
      ) : places.length === 0 ? (
        <div className="px-3 py-1"><PlacesNotFound query={query} search={search} /><MapSearchCatalog catalog={search.catalog} /></div>
      ) : (
        <>
        {search.reading && <div className="px-3 pt-2"><SearchReadingNote query={query} reading={search.reading} onAsTyped={search.onAsTyped} /></div>}
        <ul className="divide-y divide-[var(--border)]">
          {places.slice(0, MAP_SEARCH_SHOWN).map((place) => (
            <li key={place.id}>
              <div className="flex w-full items-center hover:bg-[var(--bg-hover)]">
                <button
                  type="button"
                  onClick={() => onPick(place)}
                  className="flex min-h-[44px] min-w-0 flex-1 items-center gap-3 px-4 py-2 text-left"
                >
                  <MapPin className="w-4 h-4 shrink-0" style={{ color: PLACE_KIND_COLOR[place.locationType ?? 'other'] ?? PLACE_KIND_COLOR.other }} aria-hidden="true" />
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-[var(--text-primary)]"><FoundTitle title={place.title} foundAs={place.foundAs} query={search.mark} /></span>
                    <PlaceFacts place={place} metres={distanceTo ? distanceTo(place) : null} />
                  </span>
                </button>
                <PlaceWantButton placeId={place.id} name={place.title} />
              </div>
            </li>
          ))}
          {places.length > MAP_SEARCH_SHOWN && (
            <li>
              <button
                type="button"
                onClick={onShowAll}
                className="w-full min-h-[44px] px-4 text-left text-sm font-semibold text-[var(--accent)] tabular-nums"
              >
                Все найденные · {places.length}
              </button>
            </li>
          )}
        </ul>
        <div className="px-3"><MapSearchCatalog catalog={search.catalog} /></div>
        </>
      )}
    </div>
  );
}
