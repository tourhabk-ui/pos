'use client';

import { createElement } from 'react';
import Link from 'next/link';
import { photoSrc as variantPhotoSrc } from '@/lib/images/variant';
import { catalogHref } from '@/lib/routes/url-slug';
import { useWishlist, wishlistLabel, WISHLIST_LOCAL_ONLY_HINT } from '@/hooks/use-wishlist';
import { Heart, Clock, Ruler, TrendingUp } from 'lucide-react';
import type { RouteItem } from './RouteCard';
import { formatPhotoPricePill } from '@/lib/places/place-tours-line';
import { placeClosure } from '@/lib/routes/closures';
import { shownElevationGainM } from '@/lib/routes/elevation-gain-display';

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
import { knownActivityLabel } from '@/lib/tours/labels';
import { activityIcon } from '@/lib/tours/activity-icons';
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
  const gain = shownElevationGainM(route.elevationGainM);
  if (gain != null) {
    out.push({ key: 'gain', Icon: TrendingUp, text: `${num(gain, 0)} м` });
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

/** Строка «сложность · длина · набор · время»; не записано ничего — строки нет. */
export function RouteCardFacts({ route }: { route: RouteItem }) {
  const diffKey = difficultyCode(route.difficulty);
  const diffLabel = diffKey ? DIFFICULTY_LABEL[diffKey] : null;
  const facts = routeCardFacts(route);
  if (!diffLabel && facts.length === 0) return null;
  return (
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
  );
}

export default function RoutePathCard({ route, eager = false, compactNoPhoto = false }: {
  route: RouteItem;
  eager?: boolean;
  /**
   * Нет кадра — карточка компактная: строка «значок типа + подпись» и
   * избранное вместо 240-пиксельной пустой коробки со следами ботинок
   * («Похожие маршруты» карточки маршрута, 13.12, #4325).
   */
  compactNoPhoto?: boolean;
}) {
  // Подпись — только из словаря: сырой английский ключ (`wildlife`, `esoteric`)
  // на карточку не попадает; нет в словаре — нейтральное «Маршрут» (13.12).
  const actLabel     = knownActivityLabel(route.activityType) ?? knownActivityLabel(route.category) ?? 'Маршрут';
  // Значок — того же рода, что и подпись: неизвестный activityType уступает
  // известной category, иначе рядом с «Треккинг» стоял бы общий значок (Bugbot 13.12).
  const actType      = knownActivityLabel(route.activityType) !== null ? route.activityType
    : knownActivityLabel(route.category) !== null ? route.category
    : route.activityType ?? route.category;
  const typeIcon     = activityIcon(actType);

  // imageUrl из каталога всегда разрешается: реальное фото маршрута
  // (/api/images/route/id) → подобранное фото → категорийный фолбэк
  // (lib/routes/catalog-query.ts). Раньше карточка его просто не рисовала —
  // отсюда пустые тёмные прямоугольники в каталоге.
  const photoSrc = route.imageUrl ? variantPhotoSrc(route.imageUrl, 640) : null;
  // Подпись автора снимка тура (21.11) на карточке не печатается (владелец
  // 11.12: «Фото:» с карточки убрать), но остаётся доступной: всплывающей
  // подсказкой снимка и текстом для чтения с экрана. Имя со ссылкой на
  // страницу автора — на странице маршрута (data-testid="route-photo-credit").
  const creditLine = photoSrc && route.photoCredit?.name ? `Фото: ${route.photoCredit.name}` : null;

  // Избранное — общий хук: тело запроса, вход гостя и текст ошибки
  // живут в одном месте (диалекты карточек ломали кнопку до 09.08).
  const fav = useWishlist('route', route.id);
  const href = route.href ?? catalogHref(route, '/routes');

  const heart = (
    <button
      type="button"
      onClick={fav.toggle}
      aria-label={wishlistLabel(fav)}
      title={fav.localOnly ? WISHLIST_LOCAL_ONLY_HINT : undefined}
      className="flex h-11 w-11 flex-none items-center justify-center rounded-full border border-[var(--border)] transition-all duration-200"
      style={{ background: fav.on ? 'var(--accent)' : 'var(--bg-card)', opacity: fav.busy ? 0.5 : 1 }}
    >
      <Heart
        className="w-3.5 h-3.5 transition-all"
        style={{ color: fav.on ? 'var(--on-accent)' : 'var(--text-secondary)', fill: fav.on ? 'var(--on-accent)' : 'none' }}
      />
    </button>
  );

  const factsBlock = <RouteCardFacts route={route} />;

  const closed = route.isOpen === false || placeClosure(route.urlSlug)?.closed === true;
  const tourCount = route.tourCount ?? route.tourPrice?.tours ?? 0;
  const minTourPrice = route.minTourPrice ?? route.tourPrice?.priceFrom ?? null;
  const toursBadge = !closed && tourCount > 0 ? formatPhotoPricePill(tourCount, minTourPrice) : null;
  const toursBadgeInlineEl = toursBadge ? (
    <span
      className="inline-flex items-center rounded-full border border-[var(--border)] bg-[#FFFFFF] px-2.5 py-1 text-[13px] font-semibold leading-none text-[#131416] whitespace-nowrap tabular-nums shadow-[0_2px_6px_rgba(15,31,44,0.18)]"
      data-testid="route-card-tours-badge"
    >
      {toursBadge}
    </span>
  ) : null;

  // «Похожие маршруты» просят свой компактный вид (#4325): строка рода и
  // избранное над телом карточки, без пустой коробки.
  if (compactNoPhoto && !photoSrc) {
    return (
      <article className="group flex flex-col rounded-lg border border-[var(--border)] bg-[var(--bg-card)] overflow-hidden transition-all duration-200 hover:border-[var(--accent)]/40 hover:shadow-sm" data-testid="route-card-compact">
        <div className="flex items-center justify-between gap-2 pl-3 pr-1 pt-1">
          <span className="inline-flex min-w-0 items-center gap-1.5 text-xs font-semibold text-[var(--text-secondary)]">
            {createElement(typeIcon, { className: 'w-3.5 h-3.5 shrink-0 text-[var(--text-muted)]', 'aria-hidden': true })}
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
        <Link href={href} className="flex flex-1 flex-col gap-2 p-3">
          <h2
            className="font-semibold text-[var(--text-primary)] leading-snug line-clamp-2 group-hover:text-[var(--accent)] transition-colors"
            style={{ fontFamily: 'var(--font-playfair)', fontSize: '1.0625rem' }}
          >
            {route.title}
          </h2>
          {factsBlock}
          {toursBadgeInlineEl && <div className="mt-auto pt-1">{toursBadgeInlineEl}</div>}
        </Link>
      </article>
    );
  }

  // Маршрут без снимка — компактная карточка: только текст и мини-значок рода
  // (13.12, слово владельца через Эскиза). Прежняя пустая плашка 16:10 с
  // следом ботинка занимала на первой странице 18 карточек из 24 по 240 px.
  // Сердечко — рядом со ссылкой, а не внутри неё.
  if (!photoSrc) {
    return (
      <article className="group flex items-start gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg-card)] p-3 transition-all duration-200 hover:border-[var(--accent)]/40 hover:shadow-sm" data-route-card-compact>
        <Link href={href} className="flex min-w-0 flex-1 items-start gap-3 min-h-[44px]" data-testid="route-card-nophoto">
          <span className="mt-0.5 flex h-8 w-8 flex-none items-center justify-center rounded-lg bg-[var(--bg-hover)] text-[var(--text-secondary)]" aria-hidden="true">
            {createElement(typeIcon, { className: 'h-4 w-4' })}
          </span>
          <span className="flex min-w-0 flex-1 flex-col gap-1.5">
            <h2
              className="font-semibold text-[var(--text-primary)] leading-snug line-clamp-2 group-hover:text-[var(--accent)] transition-colors"
              style={{ fontFamily: 'var(--font-playfair)', fontSize: '1.0625rem' }}
            >
              {route.title}
            </h2>
            <span className="text-xs text-[var(--text-muted)]">{actLabel}</span>
            {factsBlock}
            {toursBadgeInlineEl && <span className="pt-0.5">{toursBadgeInlineEl}</span>}
          </span>
        </Link>
        {heart}
      </article>
    );
  }

  return (
    <article className="group flex flex-col rounded-lg border border-[var(--border)] bg-[var(--bg-card)] overflow-hidden transition-all duration-200 hover:border-[var(--accent)]/40 hover:shadow-sm">
      {/* ── Фото маршрута ─────────────────────────────────── */}
      {/* Одна пропорция у всех карточек (22.11, «по стандартам индустрии»):
          без фото — нейтральная заглушка того же размера, сетка не прыгает. */}
      {/* Рамка 16:10 держит высоту при любом кадре (13.12): вертикальный снимок
          «Горного массива Вачкажец» раздувал карточку на ~520 px, потому что
          `h-full` у картинки в блоке с aspect-ratio считается от содержимого, а
          не от рамки. Снимок — абсолютный, рамка — overflow-hidden, object-cover. */}
      <Link href={href} className="block relative aspect-[16/10] overflow-hidden bg-[var(--bg-hover)]">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={photoSrc}
          alt={route.photoAlt || route.title}
          title={creditLine ?? undefined}
          width={800}
          height={500}
          loading={eager ? 'eager' : 'lazy'}
          {...(eager ? { fetchPriority: 'high' as const } : {})}
          className="absolute inset-0 h-full w-full object-cover"
        />

        {/* Плашки типа («Треккинг», «Дикая природа») на снимке нет: утверждённый
            владельцем макет /routes (12.12, «мне нравиться», 02-routes-stalo)
            показывает снимок без плашки, а под названием — сложность, длину
            и срок. Тип остаётся в фильтрах и у карточек без снимка. Для чтения
            с экрана вид маршрута не теряется. */}
        <span className="sr-only">{actLabel}</span>

        {/* Белая пилюля цены поверх фото (20.12, «на фото просто ценна от») */}
        {toursBadge && (
          <span
            className="absolute top-2 left-2 inline-flex items-center rounded-full bg-[#FFFFFF] px-2.5 py-1 text-[13px] font-semibold leading-none text-[#131416] whitespace-nowrap tabular-nums shadow-[0_2px_6px_rgba(15,31,44,0.18)]"
            data-testid="route-card-tours-badge"
          >
            {toursBadge}
          </span>
        )}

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

      {/* ── Тело ──────────────────────────────────────────── */}
      {/* Карточка каталога — название и цифры пути, как в каталогах
          туристических сервисов (22.11). Пересказ описания — на странице
          маршрута: на карточке он отодвигал цифры, по которым выбирают. */}
      <Link href={href} className="flex flex-1 flex-col gap-2 p-3">
        <h2
          className="font-semibold text-[var(--text-primary)] leading-snug line-clamp-2 group-hover:text-[var(--accent)] transition-colors"
          style={{ fontFamily: 'var(--font-playfair)', fontSize: '1.0625rem' }}
        >
          {route.title}
        </h2>
        {factsBlock}

      </Link>
    </article>
  );
}
