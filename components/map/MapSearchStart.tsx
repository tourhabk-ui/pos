'use client';

/**
 * Пустое поле поиска на карте (#4932): недавние места, виды с числами и три
 * ближайших. «Рядом» есть, только когда карта знает, где человек.
 */
import { Clock, MapPin, X } from 'lucide-react';
import { PlaceWantButton } from '@/components/places/PlaceWantButton';
import type { MapPanelPlace } from '@/components/map/MapDesktopPanel';
import type { RecentPlace } from '@/lib/map/recent-places';
import { mapCategoryLabel } from '@/lib/map/v2-helpers';

export interface MapSearchStartProps {
  recent: readonly RecentPlace[];
  kinds: ReadonlyArray<{ id: string; label: string; count: number }>;
  /** null — своей точки у карты нет. */
  near: ReadonlyArray<{ place: MapPanelPlace; distance: string }> | null;
  onPickRecent: (id: string) => void;
  onRemoveRecent: (id: string) => void;
  onPickKind: (id: string) => void;
  onPick: (place: MapPanelPlace) => void;
}

const HEAD = 'px-1 text-xs font-semibold text-[var(--text-secondary)]';
const ROW = 'flex min-h-[44px] w-full min-w-0 items-center gap-3 px-1 text-left text-sm text-[var(--text-primary)]';

export function MapSearchStart({ recent, kinds, near, onPickRecent, onRemoveRecent, onPickKind, onPick }: MapSearchStartProps) {
  return (
    <div data-testid="map-search-start" className="space-y-3">
      {recent.length > 0 && (
        <section aria-label="Недавние места">
          <h3 className={HEAD}>Недавние</h3>
          <ul>
            {recent.map((r) => (
              <li key={r.id} className="flex items-center">
                <button type="button" onClick={() => onPickRecent(r.id)} className={ROW}>
                  <Clock className="w-4 h-4 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
                  <span className="min-w-0 truncate">{r.title}</span>
                </button>
                <PlaceWantButton placeId={r.id} name={r.title} />
                <button
                  type="button"
                  onClick={() => onRemoveRecent(r.id)}
                  aria-label={`Убрать из недавних: ${r.title}`}
                  className="w-11 h-11 shrink-0 flex items-center justify-center text-[var(--text-muted)]"
                >
                  <X className="w-4 h-4" />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {kinds.length > 0 && (
        <section aria-label="Виды мест">
          <h3 className={HEAD}>Что ищем</h3>
          <div className="mt-1 flex flex-wrap gap-1.5">
            {kinds.map((k) => (
              <button
                key={k.id}
                type="button"
                onClick={() => onPickKind(k.id)}
                className="min-h-[44px] px-3 rounded-full border border-[var(--border)] bg-[var(--bg-primary)] text-xs font-semibold text-[var(--text-primary)] tabular-nums"
              >
                {k.label} · {k.count}
              </button>
            ))}
          </div>
        </section>
      )}
      {near && near.length > 0 && (
        <section aria-label="Рядом с вами">
          <h3 className={HEAD}>Рядом с вами</h3>
          <ul>
            {near.map(({ place, distance }) => (
              <li key={place.id} className="flex items-center">
                <button type="button" onClick={() => onPick(place)} className={ROW}>
                  <MapPin className="w-4 h-4 shrink-0 text-[var(--accent)]" aria-hidden="true" />
                  <span className="min-w-0">
                    <span className="block">{place.title}</span>
                    <span className="block text-xs text-[var(--text-muted)]">{mapCategoryLabel(place.locationType)} · {distance}</span>
                  </span>
                </button>
                <PlaceWantButton placeId={place.id} name={place.title} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
