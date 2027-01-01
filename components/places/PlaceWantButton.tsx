'use client';

import { Heart } from 'lucide-react';
import { useWishlist, WISHLIST_LOCAL_ONLY_HINT } from '@/hooks/use-wishlist';

/**
 * «Хочу сюда» в строке списка и в подсказке поиска (#5066).
 * Та же отметка, что на странице места: `useWishlist('place', id)`, без своей
 * копии правила. Нажатие не выбирает строку — событие не всплывает.
 */
export function PlaceWantButton({ placeId, name }: { placeId: string | number; name: string }) {
  const fav = useWishlist('place', placeId);
  const label = fav.localOnly
    ? `Хочу сюда: ${name} — сохранено на этом устройстве, ждёт связи`
    : `Хочу сюда: ${name}`;

  return (
    <button
      type="button"
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        void fav.toggle(e);
      }}
      aria-pressed={fav.on}
      aria-label={label}
      title={fav.localOnly ? WISHLIST_LOCAL_ONLY_HINT : undefined}
      disabled={fav.busy}
      className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-[var(--ocean)] hover:bg-[var(--bg-hover)] disabled:opacity-60"
    >
      <Heart className="h-4 w-4" fill={fav.on ? 'currentColor' : 'none'} aria-hidden />
    </button>
  );
}
