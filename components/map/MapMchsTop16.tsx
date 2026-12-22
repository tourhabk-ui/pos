'use client';

import { MCHS_TOP16_PLACES } from '@/lib/mchs-top16';

export interface MapMchsTop16Point {
  id: string;
  title: string;
  locationType: string | null;
  lat: number;
  lng: number;
  urlSlug?: string | null;
}

/**
 * Список «Топ-16 МЧС» на /map (T-346, слово владельца 22.12 «и на карте тоже
 * добавил бы список»).
 *
 * Кнопка стоит в строке фильтров НАД картой, а список раскрывается там же,
 * в потоке страницы, и сдвигает карту вниз — поэтому он ничего не кладёт
 * поверх масштаба «+»/«−», компаса и нижнего листа места. Выбор места
 * закрывает список и открывает то же место, что тап по карте.
 */
export function MapMchsTop16Toggle({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      aria-controls="map-mchs-top16"
      data-testid="map-mchs-top16-toggle"
      className={
        'min-h-[44px] px-3 py-2 rounded-lg text-sm font-semibold transition-all whitespace-nowrap shrink-0 border ' +
        (open
          ? 'bg-[var(--accent)] text-[var(--on-accent)] border-[var(--accent)]'
          : 'bg-[var(--bg-card)] text-[var(--text-primary)] border-[var(--border-strong)] hover:bg-[var(--bg-hover)]')
      }
    >
      Топ-16 МЧС
    </button>
  );
}

export function MapMchsTop16List<T extends MapMchsTop16Point>({
  points,
  loading,
  onPick,
  onClose,
}: {
  points: readonly T[];
  loading: boolean;
  onPick: (point: T) => void;
  onClose: () => void;
}) {
  const bySlug = new Map<string, T>();
  for (const p of points) {
    if (p.urlSlug) bySlug.set(p.urlSlug, p);
  }
  const rows = MCHS_TOP16_PLACES.map((m) => ({ ...m, point: bySlug.get(m.slug) ?? null }));
  const found = rows.filter((r) => r.point).length;

  return (
    <section
      id="map-mchs-top16"
      aria-label="Топ-16 популярных маршрутов Камчатки по данным МЧС за 2026 год"
      data-testid="map-mchs-top16-list"
      className="relative z-[600] mx-4 mb-3 rounded-xl border border-[var(--border)] bg-[var(--bg-card)] p-3"
    >
      <div className="flex items-start justify-between gap-2">
        <p className="text-sm text-[var(--text-secondary)]">
          <b className="text-[var(--text-primary)]">Топ-16 МЧС</b> — популярные маршруты Камчатки по данным МЧС за 2026 год. Нажмите место — карта покажет его.
        </p>
        <button
          type="button"
          onClick={onClose}
          aria-label="Закрыть список Топ-16 МЧС"
          className="min-h-[44px] min-w-[44px] shrink-0 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
        >
          ✕
        </button>
      </div>
      {loading && found === 0 ? (
        <p className="mt-2 text-sm text-[var(--text-muted)]">Загружаем места…</p>
      ) : (
        <ol className="mt-2 grid grid-cols-1 gap-1 sm:grid-cols-2 lg:grid-cols-3">
          {rows.map((r, i) => (
            <li key={r.slug}>
              {r.point ? (
                <button
                  type="button"
                  onClick={() => onPick(r.point as T)}
                  data-mchs-slug={r.slug}
                  className="flex min-h-[44px] w-full items-center gap-2 rounded-lg px-2 text-left text-sm text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                >
                  <span className="w-5 shrink-0 text-xs tabular-nums text-[var(--text-muted)]">{i + 1}</span>
                  <span className="min-w-0 truncate">{r.point.title || r.label}</span>
                </button>
              ) : (
                <a
                  href={'/places/' + r.slug}
                  data-mchs-slug={r.slug}
                  className="flex min-h-[44px] w-full items-center gap-2 rounded-lg px-2 text-sm text-[var(--ocean)] hover:bg-[var(--bg-hover)]"
                >
                  <span className="w-5 shrink-0 text-xs tabular-nums text-[var(--text-muted)]">{i + 1}</span>
                  <span className="min-w-0 truncate">{r.label}</span>
                </a>
              )}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
