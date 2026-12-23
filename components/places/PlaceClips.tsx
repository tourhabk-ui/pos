'use client';

import { LazyClip } from '@/components/media/LazyClip';
import type { PlaceClip } from '@/lib/places/place-clips';

/**
 * Короткие клипы места (миграция 1570) — петли без звука под фактами первого
 * экрана: снимок, закрытие и предупреждения дня остаются выше видео. LazyClip
 * не качает файл, пока клип не подошёл к экрану, и не играет без связи.
 *
 * Подпись — что видно в кадре. Автора здесь нет: ролики снял владелец, а его
 * кадры идут без имени. Появится чужой ролик — автор обязателен, как у клипов
 * тура (components/tours/TourClips).
 */
export default function PlaceClips({ clips }: { clips: PlaceClip[] | undefined }) {
  if (!clips || clips.length === 0) return null;
  return (
    <ul className="mx-4 mt-3 space-y-3" aria-label="Видео места" data-place-clips>
      {clips.map((c) => (
        <li key={c.url}>
          <LazyClip url={c.url} poster={c.poster} label={c.label} className="aspect-video" />
          <p className="mt-1 text-xs text-[var(--text-secondary)]">{c.label}</p>
        </li>
      ))}
    </ul>
  );
}
