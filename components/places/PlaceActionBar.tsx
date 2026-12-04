'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Navigation, Bookmark, Share2, Compass } from 'lucide-react';
import { useWishlist, wishlistLabel, WISHLIST_LOCAL_ONLY_HINT } from '@/hooks/use-wishlist';
import { shareLink, shareOutcomeMessage } from '@/lib/share';
import { OWN_ROUTE_EVENT, OWN_ROUTE_ANCHOR } from '@/components/places/PlaceOwnRoute';

interface Props {
  lat?: number;
  lng?: number;
  placeId: string;
  name: string;
  /** Пеший путь с компасом: на телефоне — квадрат рядом с «Проложить путь»,
   *  на широком экране ссылка живёт в столбце «как добраться» (lg:hidden). */
  trailHref?: string;
  /** Вкладки разделов (PR 3): висят под строкой, внутри этой же липкой шапки. */
  children?: React.ReactNode;
}

export function PlaceActionBar({ placeId, name, trailHref, children }: Props) {
  // Раньше отметка жила только в localStorage этого устройства: в личный
  // кабинет она не попадала и на втором устройстве исчезала — снаружи это
  // «избранное не работает» (владелец 09.08). Теперь тот же контракт, что у
  // витрины, с локальным зеркалом на случай офлайна.
  const fav = useWishlist('place', placeId);
  const [tempText, setTempText] = useState<string | null>(null);

  // Единственная из четырёх копий, где фолбэк и подтверждение были сделаны
  // верно. Поведение сохранено, реализация — общая.
  async function handleShare() {
    const outcome = await shareLink({ title: name, url: window.location.href });
    const message = shareOutcomeMessage(outcome);
    if (message) {
      setTempText(message);
      setTimeout(() => setTempText(null), 2500);
    }
  }

  // Своя навигация вместо чужой (владелец 13.09). Здесь стоял `geo:` —
  // системный выбор приложения: «Навигация» на карточке НАШЕГО места
  // открывала список чужих карт. Теперь тап будит свой расчёт по дорожному
  // графу Камчатки (PlaceOwnRoute на этой же странице) и прокручивает к нему.
  //
  // Через событие, а не через проп: шапка липкая и живёт в другом поддереве —
  // поднимать состояние расчёта в клиент страницы ради одного тапа значило бы
  // протащить его через половину дерева.
  function askOwnRoute() {
    window.dispatchEvent(new Event(OWN_ROUTE_EVENT));
    document.getElementById(OWN_ROUTE_ANCHOR)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  return (
    // Липнет под шапкой сайта: её высота — `--header-h` (64px + safe-area).
    // До PR 3 здесь стояло 56px: верхние 8px строки уходили под шапку, и
    // «Маршрут» выглядел обрезанным, без своего фона. Фон — сплошной токен
    // `--bg-card`: без прозрачности, blur и стекла.
    <div className="sticky z-30 border-b border-[var(--border)] bg-[var(--bg-card)]" style={{ top: 'var(--header-h)' }}>
      <div className="max-w-3xl mx-auto px-4 py-2 flex items-center gap-2">
        <button
          type="button"
          onClick={askOwnRoute}
          aria-label="Проложить путь"
          className="flex min-w-0 flex-1 flex-nowrap items-center justify-center gap-1.5 whitespace-nowrap text-sm font-semibold py-2.5 px-2.5 rounded-xl text-white transition-opacity hover:opacity-90"
          style={{ background: 'var(--accent)' }}
        >
          <Navigation className="w-4 h-4 shrink-0" aria-hidden />
          <span className="sm:hidden">Маршрут</span>
          <span className="hidden sm:inline">Проложить путь</span>
        </button>

        {trailHref && (
          <Link
            href={trailHref}
            aria-label="Пройти сюда с компасом и GPS"
            className="lg:hidden shrink-0 p-2 rounded-xl border border-[var(--border)] bg-[var(--bg-hover)] text-[var(--accent)] transition-colors hover:bg-[var(--bg-card)]"
          >
            <Compass className="w-4 h-4" aria-hidden />
          </Link>
        )}

        <button
          onClick={fav.toggle}
          aria-label={wishlistLabel(fav)}
          title={fav.localOnly ? WISHLIST_LOCAL_ONLY_HINT : undefined}
          className="shrink-0 p-2 rounded-xl border transition-colors"
          style={{
            background: fav.on ? 'color-mix(in srgb, var(--accent) 12%, var(--bg-card))' : 'var(--bg-hover)',
            borderColor: fav.on ? 'color-mix(in srgb, var(--accent) 30%, transparent)' : 'var(--border)',
            color: fav.on ? 'var(--accent)' : 'var(--text-secondary)',
          }}
        >
          <Bookmark className="w-4 h-4" fill={fav.on ? 'currentColor' : 'none'} />
        </button>

        <button
          onClick={handleShare}
          aria-label="Поделиться"
          className="shrink-0 p-2 rounded-xl border border-[var(--border)] bg-[var(--bg-hover)] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-card)]"
        >
          {tempText
            ? <span className="text-[10px] font-bold text-[var(--success)] px-0.5">{tempText}</span>
            : <Share2 className="w-4 h-4" />
          }
        </button>

        {fav.localOnly && (
          <span className="text-[10px] leading-tight text-[var(--warning)] max-w-[8rem]" aria-live="polite">
            {WISHLIST_LOCAL_ONLY_HINT}
          </span>
        )}
      </div>
      {children}
    </div>
  );
}
