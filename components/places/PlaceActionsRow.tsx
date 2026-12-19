'use client';

import { useState } from 'react';
import { Navigation, Heart, Share2 } from 'lucide-react';
import { useWishlist, WISHLIST_LOCAL_ONLY_HINT } from '@/hooks/use-wishlist';
import { shareLink, shareOutcomeMessage } from '@/lib/share';
import { OWN_ROUTE_EVENT, OWN_ROUTE_ANCHOR } from '@/components/places/PlaceOwnRoute';

/**
 * Строка из трёх кнопок первого экрана (макет Эскиза v2, слово владельца
 * 12.12 и 19.12): «Навигатор · Хочу сюда · Поделиться», каждая ≥44 px,
 * сплошные, без стекла. Не липнет: на карточке нет второй фиксированной
 * полосы, SOS — в шапке.
 *
 * «Навигатор» — наш расчёт пути по дорожному графу (PlaceOwnRoute на этой же
 * странице), а не чужие карты (решение владельца 13.09): тап будит расчёт и
 * прокручивает к нему, как прежняя «Проложить путь».
 *
 * «Хочу сюда» сохраняет место в `tourist_wishlist` аккаунта, чтобы отметка
 * дальше учитывалась при планировании и в горячих предложениях (19.12).
 */
export default function PlaceActionsRow({ placeId, name }: { placeId: string; name: string }) {
  const fav = useWishlist('place', placeId);
  const [tempText, setTempText] = useState<string | null>(null);
  // Доступное имя начинается с видимой надписи («Хочу сюда»): голосовое управление и
  // скринридер слышат то же слово, что и видят; без связи — с пометкой.
  const bookmarkText = 'Хочу сюда';
  const bookmarkLabel = fav.localOnly ? bookmarkText + ' — сохранено на этом устройстве, ждёт связи' : bookmarkText;

  async function handleShare() {
    const outcome = await shareLink({ title: name, url: window.location.href });
    const message = shareOutcomeMessage(outcome);
    if (message) {
      setTempText(message);
      setTimeout(() => setTempText(null), 2500);
    }
  }

  function askOwnRoute() {
    window.dispatchEvent(new Event(OWN_ROUTE_EVENT));
    document.getElementById(OWN_ROUTE_ANCHOR)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  const btn = 'flex min-h-[44px] min-w-0 flex-1 flex-col items-center justify-center gap-0.5 whitespace-nowrap rounded-[10px] border border-[var(--border)] bg-[var(--bg-card)] px-1 py-1 text-[11px] font-semibold leading-tight text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)] sm:h-11 sm:flex-row sm:gap-[5px] sm:py-0 sm:text-[12.5px]';
  const ic = 'h-4 w-4 shrink-0 text-[var(--ocean)] sm:h-[17px] sm:w-[17px]';

  return (
    <div data-place-actions>
      <div className="flex gap-2">
        <button type="button" onClick={askOwnRoute} className={btn}>
          <Navigation className={ic} aria-hidden />
          Навигатор
        </button>
        <button
          type="button"
          onClick={fav.toggle}
          aria-pressed={fav.on}
          aria-label={bookmarkLabel}
          title={fav.localOnly ? WISHLIST_LOCAL_ONLY_HINT : undefined}
          className={fav.on ? btn + ' border-[var(--ocean)]' : btn}
        >
          <Heart className={ic} fill={fav.on ? 'currentColor' : 'none'} aria-hidden />
          {bookmarkText}
        </button>
        <button type="button" onClick={handleShare} className={btn} aria-live="polite">
          <Share2 className={ic} aria-hidden />
          {tempText ?? 'Поделиться'}
        </button>
      </div>
      {fav.localOnly && (
        <p className="mt-1 text-[11px] leading-tight text-[var(--warning)]" aria-live="polite">{WISHLIST_LOCAL_ONLY_HINT}</p>
      )}
    </div>
  );
}
