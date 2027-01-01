'use client';

/**
 * Слова поиска мест (#4932) — одни на три списка карты: находки под строкой,
 * шторку телефона и левую панель. Прочли запрос не так, как он набран, — это
 * сказано; не нашли — сказано, где искали.
 */
import Link from 'next/link';
import { Sparkles } from 'lucide-react';
import { matchedParts, type QueryReading } from '@/lib/map/place-search';
import type { MapSearchState } from '@/components/map/MapDesktopPanel';
import type { SheetPlace } from '@/components/map/MobilePlacesSheet';
import { buildKuzmichAreaHref, formatDistanceLabel, mapCategoryLabel } from '@/lib/map/v2-helpers';
import { straightLineFromPetropavlovsk } from '@/lib/places/distance-to-city';
import { placeToursShort } from '@/lib/places/place-tours-line';

const TYPED_IN: Record<'en' | 'ru', string> = { en: 'английской', ru: 'русской' };

export function SearchReadingNote({ query, reading, onAsTyped }: { query: string; reading: QueryReading | null; onAsTyped: () => void }) {
  if (!reading) return null;
  if (reading.kind === 'typo') {
    return (
      <p role="status" className="px-1 py-2 text-xs text-[var(--text-secondary)]">
        Точно так не называется ничего. Похоже, вы имели в виду «{reading.text}».
      </p>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-x-2 px-1">
      <p role="status" className="text-xs text-[var(--text-secondary)]">
        {reading.kind === 'layout' ? `Набрано в ${TYPED_IN[reading.typed]} раскладке. ` : ''}Ищу «{reading.text}».
      </p>
      <button type="button" onClick={onAsTyped} className="min-h-[44px] text-xs font-semibold text-[var(--accent)]">
        Искать «{query.trim()}»
      </button>
    </div>
  );
}

export function PlacesNotFound({ query, search }: { query: string; search: Pick<MapSearchState, 'asTyped' | 'aliasesKnown'> }) {
  const q = query.trim();
  const where = search.aliasesKnown ? 'названиям, другим именам и описаниям' : 'названиям и описаниям';
  return (
    <div className="px-1 py-2 space-y-1 text-sm text-[var(--text-secondary)]">
      <p role="status">
        По запросу «{q}» мест не найдено. {search.asTyped
          ? `Искали как набрано: по ${where} мест карты.`
          : `Искали по ${where} мест карты, с другой раскладкой и с опечатками.`}
      </p>
      <Link href={buildKuzmichAreaHref(q)} className="inline-flex min-h-[44px] items-center gap-2 text-sm font-semibold text-[var(--accent)]">
        <Sparkles className="w-4 h-4 shrink-0" aria-hidden="true" />
        Спросить Кузьмича: «{q}»
      </Link>
    </div>
  );
}

/** Название с совпавшей частью жирным; `query` — как запрос прочитан. */
export function FoundTitle({ title, foundAs, query }: { title: string; foundAs?: string | null; query: string | null }) {
  return (
    <>
      <Marked text={title} query={query} />
      {foundAs && <span className="font-normal text-[var(--text-secondary)]"> · также <Marked text={foundAs} query={query} /></span>}
    </>
  );
}

/**
 * Вид места и записанные о нём факты одной строкой, ниже — предупреждение.
 * Без своей точки — «N км по прямой от Петропавловска», та же функция, что на
 * карточке места. Со своей точкой — метры до туриста, как раньше.
 * `straightLine` — подпись выбранной опорной точки; null значит «не знаем»,
 * и городскую строку вместо неё не подставляем.
 */
export function PlaceFacts({ place, metres, straightLine }: {
  place: SheetPlace;
  metres: number | null;
  straightLine?: string | null;
}) {
  const distance = straightLine !== undefined
    ? straightLine
    : metres === null
      ? straightLineFromPetropavlovsk(place.lat, place.lng)
      : formatDistanceLabel(metres);
  return (
    <>
      <span className="block text-xs text-[var(--text-muted)]">
        {[
          mapCategoryLabel(place.locationType),
          place.onRoute ? 'есть маршрут' : null,
          placeToursShort(place.placeTours),
          distance,
        ].filter(Boolean).join(' · ')}
      </span>
      {place.notice && <span className="block text-xs font-semibold text-[var(--warning)]">{place.notice}</span>}
    </>
  );
}

function Marked({ text, query }: { text: string; query: string | null }) {
  if (!query?.trim()) return <>{text}</>;
  return (
    <span className="font-normal">
      {matchedParts(text, query).map((p, i) => (p.hit ? <span key={i} className="font-semibold">{p.text}</span> : p.text))}
    </span>
  );
}
