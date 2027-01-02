'use client';

import { useMemo } from 'react';
import Link from 'next/link';
import type { RouteItem } from './RouteCard';
import { LOCATION_TYPE_LABELS } from '@/components/places/types';
import { catalogHref } from '@/lib/routes/url-slug';
import { distanceKm } from './place-horizons';
import { useAnchor } from './useAnchor';
import { formatPhotoPricePill } from '@/lib/places/place-tours-line';
import { photoSrc as variantPhotoSrc } from '@/lib/images/variant';
import { ownCardPhotoUrl } from '@/lib/routes/card-image';
import { placeClosure } from '@/lib/routes/closures';

/*
 * Чистая карточка места в каталоге /places (макет Эскиза v2 «03-places-stalo»,
 * утверждён владельцем 12.12): снимок 140 px без наложенных кнопок и красного
 * ярлыка типа, под ним название и одна строка «тип · расстояние · туры к
 * месту», стрелка справа.
 *
 * Правила (в том числе Сыщика, SEO):
 *  - вся карточка — ОДНА ссылка на страницу места; вложенных <a> нет. «1 тур»
 *    (13.12: без хвоста «к месту», он висел на второй строке) и подпись автора
 *    снимка — текст внутри этой ссылки, а не отдельные ссылки (блок «Туры к
 *    этому месту» открывается на странице места);
 *  - сердечка избранного на снимке нет (избранное — на странице места);
 *  - «Закрыто» — только на карточке самого места и только по его собственной
 *    записи isOpen === false либо по подтверждённому закрытию самого места
 *    (placeClosure(urlSlug)?.closed === true, как у Мутновского: в живой базе
 *    у него is_open = true, а закрытие записано в lib/routes/closures). Список
 *    закрытий — статичный модуль без обращений к базе, поэтому сервер и
 *    клиент считают одно и то же. Статус-совет без closed (Ключевская Сопка)
 *    бейджа не даёт. TRUE — умолчание у всех мест («никто не закрыл»,
 *    а не «проверили — открыто»), поэтому об открытости карточка молчит
 *    (15.10, §0); чужие и общие ограничения сюда не попадают. Бейдж —
 *    сплошная непрозрачная заливка --danger с --on-danger (≥ 4.5:1 в обеих
 *    темах: 6.47 в светлой, 5.65 в тёмной), без стекла и прозрачности: это
 *    знак закрытия, а не украшение;
 *  - маршруты парка закрыты (#4807, 29.12) — строка с янтарной полосой, а не
 *    «Закрыто»: закрыт проход по маршрутам парка, а не само место. Слова даёт
 *    lib/safety/park-closure-mark; нет строки — закрытия не знаем, об
 *    открытости карточка молчит;
 *  - нет снимка — нет и пустой рамки под него.
 * Карточка общая для каталога только с lockedKind="place"; PlaceCard
 * (подборки, планировщик) не тронута.
 */
export default function PlaceCatalogCard({ route, eager = false }: { route: RouteItem; eager?: boolean }) {
  const locType = route.locationType ?? 'other';
  const label = LOCATION_TYPE_LABELS[locType] ?? 'Место';
  const rawPhoto = route.hasRealImage ? ownCardPhotoUrl(route.id) : (route.imageUrl ?? null);
  const photoSrc = rawPhoto ? variantPhotoSrc(rawPhoto, 640) : null;

  const { anchor, label: anchorLabel } = useAnchor();
  const km = useMemo(() => {
    if (route.lat == null || route.lng == null) return null;
    return distanceKm(anchor, { lat: route.lat, lng: route.lng });
  }, [anchor, route.lat, route.lng]);

  const href = route.href ?? catalogHref(route, '/places');
  const closed = route.isOpen === false || placeClosure(route.urlSlug)?.closed === true;
  const tourCount = route.tourCount ?? route.placeTours ?? 0;
  const toursBadge = !closed && tourCount > 0 ? formatPhotoPricePill(tourCount, route.minTourPrice) : null;

  return (
    <article className="overflow-hidden rounded-[14px] border border-[var(--border)] bg-[var(--bg-card)]" data-place-card>
      <Link href={href} className="block">
        {photoSrc && (
          <div className="relative h-[140px] overflow-hidden bg-[var(--bg-hover)] sm:h-[168px]">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={photoSrc}
              alt={route.photoAlt || route.title}
              width={800}
              height={600}
              loading={eager ? 'eager' : 'lazy'}
              fetchPriority={eager ? 'high' : undefined}
              decoding="async"
              className="h-full w-full object-cover"
            />
            {route.photoCredit && (
              <span
                className={
                  'absolute bottom-2 left-2 truncate rounded-md bg-[rgba(15,23,42,0.6)] px-[7px] py-0.5 text-[11px] text-white ' +
                  (toursBadge ? 'max-w-[calc(100%-150px)]' : 'max-w-[calc(100%-16px)]')
                }
                data-testid="place-card-photo-credit"
              >
                Фото: {route.photoCredit.name}
              </span>
            )}
            {toursBadge && (
              <span
                className="absolute bottom-2.5 right-2.5 inline-flex items-center rounded-full bg-[#FFFFFF] px-3 py-1.5 text-[13px] font-semibold leading-none text-[#131416] whitespace-nowrap tabular-nums shadow-[0_2px_6px_rgba(15,31,44,0.18)]"
                data-testid="place-card-tours-badge"
              >
                {toursBadge}
              </span>
            )}
          </div>
        )}
        <div className="flex min-h-[44px] items-center justify-between gap-3 px-4 py-3.5">
          <div className="min-w-0">
            <h2 className="text-[17px] font-semibold leading-[1.25] text-[var(--text-primary)]">{route.title}</h2>
            <p className="mt-1 text-sm text-[var(--text-secondary)] tabular-nums">
              {label}
              {km != null && <> · {km.toLocaleString('ru-RU')} км {anchorLabel}</>}
            </p>
            {closed && (
              <span
                className="mt-2 inline-block rounded-md bg-[var(--danger)] px-2 py-[3px] text-[13px] font-bold text-[var(--on-danger)]"
                data-testid="place-card-closed"
              >
                Закрыто
              </span>
            )}
            {!closed && route.parkClosure && (
              <p
                className="mt-2 border-l-[3px] border-[var(--warning)] pl-2 text-sm text-[var(--text-primary)]"
                data-testid="place-card-park-closed"
              >
                {route.parkClosure}
              </p>
            )}
            {!photoSrc && toursBadge && (
              <span
                className="mt-2 inline-flex items-center rounded-full border border-[var(--border)] bg-[#FFFFFF] px-3 py-1.5 text-[13px] font-semibold leading-none text-[#131416] whitespace-nowrap tabular-nums shadow-[0_2px_6px_rgba(15,31,44,0.18)]"
                data-testid="place-card-tours-badge"
              >
                {toursBadge}
              </span>
            )}
          </div>
          <span aria-hidden="true" className="shrink-0 text-2xl leading-none text-[var(--text-muted)]">›</span>
        </div>
      </Link>
    </article>
  );
}
