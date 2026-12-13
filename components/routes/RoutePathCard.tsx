'use client';

import { createElement } from 'react';
import Link from 'next/link';
import { catalogHref } from '@/lib/routes/url-slug';
import { useWishlist, wishlistLabel, WISHLIST_LOCAL_ONLY_HINT } from '@/hooks/use-wishlist';
import { Heart, Clock, Footprints, Ruler, TrendingUp } from 'lucide-react';
import { activityIcon } from '@/lib/tours/activity-icons';
import type { RouteItem } from './RouteCard';
import RouteTourPriceLine from './RouteTourPriceLine';

/**
 * Ступени сложности — только слово, без цвета (владелец 11.12, «остальное да»:
 * цветной чип сложности убран с карточки). Неизвестной ступени нет намеренно
 * (22.11): прежде карточка подставляла «Лёгкий» и на незаписанную сложность, и
 * на `extreme` — которого в словаре не было. Не знаем — слова нет. Сложность —
 * сведение о безопасности, поэтому слово остаётся на карточке, а красится она
 * только на странице маршрута.
 */
const DIFFICULTY_LABEL = {
  easy:    'Лёгкий',
  medium:  'Средний',
  hard:    'Сложный',
  extreme: 'Экстремальный',
} as const;

/**
 * Подписи — из единого словаря. Здесь `boat_trip` назывался «Сплав», хотя
 * сплав — это `rafting`: морская прогулка выдавалась за сплав по реке.
 */
import { routeKindLabel } from '@/lib/tours/labels';
import { difficultyCode } from '@/lib/routes/difficulty-scale';

function daysLabel(n: number) {
  const m10 = n % 10, m100 = n % 100;
  if (m100 >= 11 && m100 <= 14) return `${n} дней`;
  if (m10 === 1) return `${n} день`;
  if (m10 >= 2 && m10 <= 4) return `${n} дня`;
  return `${n} дней`;
}

const num = (n: number, max = 1) => n.toLocaleString('ru-RU', { maximumFractionDigits: max });

/**
 * Цифры пути для карточки: длина, набор, время — только записанные (22.11).
 * Время: больше суток — днями (из duration_days, иначе из часов), меньше —
 * часами. Пометка дистанции («в одну сторону») — как на карточке маршрута.
 */
export function routeCardFacts(route: Pick<RouteItem, 'distanceKm' | 'distanceNote' | 'elevationGainM' | 'durationHours' | 'durationDays'>): Array<{ key: string; Icon: React.ElementType; text: string }> {
  const out: Array<{ key: string; Icon: React.ElementType; text: string }> = [];
  if (route.distanceKm != null && route.distanceKm > 0) {
    out.push({ key: 'km', Icon: Ruler, text: `${num(route.distanceKm)} км${route.distanceNote ? ` ${route.distanceNote}` : ''}` });
  }
  if (route.elevationGainM != null && route.elevationGainM > 0) {
    out.push({ key: 'gain', Icon: TrendingUp, text: `${num(route.elevationGainM, 0)} м` });
  }
  const days = route.durationDays != null && route.durationDays > 1 ? route.durationDays : null;
  if (days != null) {
    out.push({ key: 'time', Icon: Clock, text: daysLabel(days) });
  } else if (route.durationHours != null && route.durationHours > 0) {
    out.push({ key: 'time', Icon: Clock, text: route.durationHours >= 24 ? daysLabel(Math.ceil(route.durationHours / 24)) : `${num(route.durationHours)} ч` });
  } else if (route.durationDays === 1) {
    out.push({ key: 'time', Icon: Clock, text: daysLabel(1) });
  }
  return out;
}

export default function RoutePathCard({ route, eager = false, compactNoPhoto = false }: {
  route: RouteItem;
  eager?: boolean;
  /**
   * Нет кадра — карточка компактная: строка «значок типа + подпись» и
   * избранное вместо 240-пиксельной пустой коробки со следами ботинок
   * («Похожие маршруты» карточки маршрута, 13.12). По умолчанию — как было:
   * у каталога своя заглушка с той же пропорцией, сетка не прыгает.
   */
  compactNoPhoto?: boolean;
}) {
  const diffKey      = difficultyCode(route.difficulty);
  const diffLabel    = diffKey ? DIFFICULTY_LABEL[diffKey] : null;
  const actLabel     = routeKindLabel(route.activityType ?? route.category);
  const kindIcon     = activityIcon(route.activityType ?? route.category);

  // imageUrl из каталога всегда разрешается: реальное фото маршрута
  // (/api/images/route/id) → подобранное фото → категорийный фолбэк
  // (lib/routes/catalog-query.ts). Раньше карточка его просто не рисовала —
  // отсюда пустые тёмные прямоугольники в каталоге.
  const photoSrc = route.imageUrl ?? null;
  const facts = routeCardFacts(route);
  // Подпись автора снимка тура (21.11) на карточке не печатается (владелец
  // 11.12: «Фото:» с карточки убрать), но остаётся доступной: всплывающей
  // подсказкой снимка и текстом для чтения с экрана. Имя со ссылкой на
  // страницу автора — на странице маршрута (data-testid="route-photo-credit").
  const creditLine = photoSrc && route.photoCredit?.name ? `Фото: ${route.photoCredit.name}` : null;

  // Избранное — общий хук: тело запроса, вход гостя и текст ошибки
  // живут в одном месте (диалекты карточек ломали кнопку до 09.08).
  const fav = useWishlist('route', route.id);
  const compact = compactNoPhoto && !photoSrc;
  return (
    <article className="group flex flex-col rounded-lg border border-[var(--border)] bg-[var(--bg-card)] overflow-hidden transition-all duration-200 hover:border-[var(--accent)]/40 hover:shadow-sm" data-testid={compact ? 'route-card-compact' : undefined}>
      {compact ? (
        <div className="flex items-center justify-between gap-2 pl-3 pr-1 pt-1">
          <span className="inline-flex min-w-0 items-center gap-1.5 text-xs font-semibold text-[var(--text-secondary)]">
            {createElement(kindIcon, { className: 'w-3.5 h-3.5 shrink-0 text-[var(--text-muted)]', 'aria-hidden': true })}
            <span className="truncate">{actLabel}</span>
          </span>
          <button
            type="button"
            onClick={fav.toggle}
            aria-label={wishlistLabel(fav)}
            title={fav.localOnly ? WISHLIST_LOCAL_ONLY_HINT : undefined}
            className="w-11 h-11 shrink-0 rounded-full flex items-center justify-center transition-all duration-200"
            style={{ opacity: fav.busy ? 0.5 : 1 }}
          >
            <Heart
              className="w-3.5 h-3.5 transition-all"
              style={{ color: fav.on ? 'var(--accent)' : 'var(--text-secondary)', fill: fav.on ? 'var(--accent)' : 'none' }}
            />
          </button>
        </div>
      ) : (
      <>
      {/* ── Фото маршрута ─────────────────────────────────── */}
      {/* Одна пропорция у всех карточек (22.11, «по стандартам индустрии»):
          без фото — нейтральная заглушка того же размера, сетка не прыгает. */}
      <Link href={route.href ?? catalogHref(route, '/routes')} className="block relative aspect-[16/10]" data-testid={photoSrc ? undefined : 'route-card-nophoto'}>
        {photoSrc ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={photoSrc}
            alt={route.photoAlt || route.title}
            title={creditLine ?? undefined}
            width={800}
            height={500}
            loading={eager ? 'eager' : 'lazy'}
            {...(eager ? { fetchPriority: 'high' as const } : {})}
            className="w-full h-full object-cover"
          />
        ) : (
          <div
            className="w-full h-full flex items-center justify-center"
            style={{ background: 'var(--bg-hover)' }}
          >
            <Footprints className="w-8 h-8 text-[var(--text-muted)] opacity-40" aria-hidden="true" />
          </div>
        )}

        {/* Тип активности — сплошная плашка, без стекла и подложки (11.12) */}
        <span className="absolute bottom-2 left-2 inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-full bg-[var(--bg-card)] border border-[var(--border)] text-[var(--text-secondary)]">
          <Footprints className="w-3 h-3" aria-hidden="true" />
          {actLabel}
        </span>

        {/* Избранное — сплошной круг (без стекла, 11.12) */}
        <button
          type="button"
          onClick={fav.toggle}
          aria-label={wishlistLabel(fav)}
            title={fav.localOnly ? WISHLIST_LOCAL_ONLY_HINT : undefined}
          className="absolute top-2 right-2 w-11 h-11 rounded-full flex items-center justify-center transition-all duration-200 border border-[var(--border)]"
          style={{ background: fav.on ? 'var(--accent)' : 'var(--bg-card)', opacity: fav.busy ? 0.5 : 1 }}
        >
          <Heart
            className="w-3.5 h-3.5 transition-all"
            style={{ color: fav.on ? 'var(--on-accent)' : 'var(--text-secondary)', fill: fav.on ? 'var(--on-accent)' : 'none' }}
          />
        </button>
      </Link>

      {/* Подпись снимка тура — только для чтения с экрана (см. creditLine). */}
      {creditLine && route.photoCredit && (
        <span className="sr-only" data-testid="route-card-photo-credit">{creditLine}</span>
      )}
      </>
      )}

      {/* ── Тело ──────────────────────────────────────────── */}
      {/* Карточка каталога — название и цифры пути, как в каталогах
          туристических сервисов (22.11). Пересказ описания — на странице
          маршрута: на карточке он отодвигал цифры, по которым выбирают. */}
      <Link href={route.href ?? catalogHref(route, '/routes')} className="flex flex-1 flex-col gap-2 p-3">
        <h2
          className="font-semibold text-[var(--text-primary)] leading-snug line-clamp-2 group-hover:text-[var(--accent)] transition-colors"
          style={{ fontFamily: 'var(--font-playfair)', fontSize: '1.0625rem' }}
        >
          {route.title}
        </h2>
        {diffLabel || facts.length > 0 ? (
          <div className="flex items-center gap-x-3 gap-y-1.5 flex-wrap text-[13px] text-[var(--text-secondary)]" data-testid="route-card-facts">
            {diffLabel ? (
              <span className="inline-flex items-center font-semibold" data-testid="route-card-difficulty">{diffLabel}</span>
            ) : null}
            {facts.map(({ key, Icon, text }) => (
              <span key={key} className="inline-flex items-center gap-1 tabular-nums">
                <Icon className="w-3.5 h-3.5 text-[var(--text-muted)]" aria-hidden="true" />
                {text}
              </span>
            ))}
          </div>
        ) : null}
        {/* Цена маршрута — из его туров (18.11 «1», lib/routes/route-tour-price). */}
        <div className="mt-auto">
          <RouteTourPriceLine price={route.tourPrice} />
        </div>
      </Link>
    </article>
  );
}
