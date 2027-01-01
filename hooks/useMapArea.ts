'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { MapAreaSource, ViewPlace } from '@/lib/map/places-in-view';

export interface MapArea {
  /** Что человек видит после своего сдвига; null — карту он ещё не двигал. */
  here: ReadonlySet<string> | null;
  /** Выбранная часть карты; null — список по всему краю. */
  chosen: ReadonlySet<string> | null;
  take: () => void;
  clear: () => void;
  /** Сюда карта отдаёт свою ручку, null — карты больше нет. */
  watch: (map: MapAreaSource | null) => void;
}

/** Верх того, что лежит на карте снизу (открытый список); null — ничего не лежит. */
function coverTop(): number | null {
  const rect = document.querySelector('[data-map-cover]')?.getBoundingClientRect();
  return rect && rect.height > 0 ? rect.top : null;
}

/**
 * Список мест по видимой части карты (#5020). Сам список не меняется, пока
 * человек не нажал «Показать места здесь»: иначе он прыгал бы под пальцем.
 */
export function useMapArea(places: readonly ViewPlace[]): MapArea {
  const [here, setHere] = useState<ReadonlySet<string> | null>(null);
  const [chosen, setChosen] = useState<ReadonlySet<string> | null>(null);
  const placesRef = useRef(places);
  useEffect(() => { placesRef.current = places; });
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);
  const watch = useCallback((map: MapAreaSource | null) => {
    stop.current?.();
    stop.current = map?.onHandMove?.(() => setHere(map.placesInView?.(placesRef.current, coverTop()) ?? null)) ?? null;
  }, []);
  const take = useCallback(() => { setChosen(here); setHere(null); }, [here]);
  const clear = useCallback(() => setChosen(null), []);
  return { here, chosen, take, clear, watch };
}
