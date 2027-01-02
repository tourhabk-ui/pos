'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Protected } from '@/components/auth/Protected';
import { Heart, Loader2, ExternalLink, Mountain } from 'lucide-react';
import { useApiFetch } from '@/hooks/use-api-fetch';
import { WISHLIST_TYPE_LABELS, wishlistHref, isWishlistType } from '@/lib/wishlist/contract';
import { photoSrc } from '@/lib/images/variant';
import { CompareToggle } from '@/components/tours/CompareToggle';
import { CompareBar } from '@/components/tours/CompareBar';
import { DepartureNotice } from '@/components/tours/DepartureNotice';
import { TripDates } from '@/components/marketplace/TripDates';
import { useTripTours } from '@/hooks/use-trip-tours';
import { kamchatkaDate } from '@/lib/analytics/kamchatka-day';
import { plural } from '@/lib/home/data-freshness';
import { rememberedTrip, rememberTrip } from '@/lib/tours/trip-memory';
import { tripLabel, tripParam, type TripWindow } from '@/lib/tours/trip-window';

interface WishlistItem {
  id: string;
  item_type: string;
  item_id: string;
  priority: string;
  notes: string | null;
  created_at: string;
  /** Дни поездки, на которые просили сообщить о выезде (#5034); нет просьбы — null. */
  notify_from?: string | null;
  notify_to?: string | null;
}

interface TourDetail {
  name: string;
  images: string[];
  price: number;
  difficulty: 'easy' | 'medium' | 'hard';
  category: string;
}

interface TourApiResponse {
  success: boolean;
  data?: TourDetail;
}

interface FetchedTour {
  id: string;
  detail: TourDetail;
}

const DIFFICULTY_LABELS: Record<string, string> = {
  easy: 'Лёгкий',
  medium: 'Средний',
  hard: 'Сложный',
};

/** Тур, о датах которого можно спросить: сервер отвечает по номерам, чужой адрес записи — не «выезда нет». */
const isCheckedTour = (item: WishlistItem): boolean => item.item_type === 'tour' && /^\d+$/.test(item.item_id);

/** Все роли аккаунта: страница /wishlist открыта любой вошедшей роли (09.10). */
const ANY_ROLE = ['tourist', 'operator', 'guide', 'transfer', 'agent', 'stay', 'gear', 'cars', 'admin'];

export default function WishlistClient({ anyRole = false }: { anyRole?: boolean } = {}) {
  const { data, loading, error, setData } = useApiFetch<WishlistItem[], WishlistItem[]>(
    '/api/tourist/wishlist',
    (d) => d ?? [],
    { errorMessage: 'Не удалось загрузить избранное' },
  );

  const [tourDetails, setTourDetails] = useState<Map<string, TourDetail>>(new Map());
  const fetchedIdsRef = useRef<Set<string>>(new Set());

  // Дни поездки (#5034): какой из сохранённых туров идёт в эти дни — тем же
  // ответом сервера, что у каталога. Чисел мест в нём нет.
  const [trip, setTrip] = useState<TripWindow | null>(null);
  useEffect(() => { setTrip(rememberedTrip(kamchatkaDate(new Date()))); }, []);
  const changeTrip = (next: TripWindow | null) => { rememberTrip(next); setTrip(next); };
  const hasTours = (data ?? []).some(isCheckedTour);
  const tripTours = useTripTours(trip && hasTours ? tripParam(trip) : '');
  const tripDates = tripTours.tours;

  // С датами: сначала туры с выездом, затем «подтвердит оператор», затем без
  // выезда; места и маршруты — после туров. Внутри части порядок прежний.
  const items = useMemo(() => {
    const list = data ?? [];
    if (!tripDates) return list;
    const rank = (item: WishlistItem): number => {
      if (!isCheckedTour(item)) return 3;
      const date = tripDates[item.item_id];
      return date === undefined ? 2 : date === null ? 1 : 0;
    };
    return [...list].sort((a, b) => rank(a) - rank(b));
  }, [data, tripDates]);
  const tourFits = tripDates ? items.filter(isCheckedTour).map((i) => tripDates[i.item_id]) : [];
  const tripOpen = tourFits.filter((d) => typeof d === 'string').length;
  const tripAsk = tourFits.filter((d) => d === null).length;

  useEffect(() => {
    if (!data) return;

    const tourItems = data.filter((item) => item.item_type === 'tour');
    if (tourItems.length === 0) return;

    const missingIds = tourItems
      .map((item) => item.item_id)
      .filter((id) => !fetchedIdsRef.current.has(id));

    if (missingIds.length === 0) return;

    missingIds.forEach((id) => fetchedIdsRef.current.add(id));

    Promise.allSettled(
      missingIds.map((tourId) =>
        fetch(`/api/tours/${tourId}`)
          .then<TourApiResponse>((res) => res.json())
          .then((json): FetchedTour | null => {
            if (json.success && json.data) {
              return { id: tourId, detail: json.data };
            }
            return null;
          })
          .catch((): null => null),
      ),
    ).then((results) => {
      setTourDetails((prev) => {
        const next = new Map(prev);
        for (const result of results) {
          if (result.status === 'fulfilled' && result.value) {
            next.set(result.value.id, result.value.detail);
          }
        }
        return next;
      });
    });
  }, [data]);

  const handleRemove = async (itemId: string) => {
    const before = data;
    setData((prev) => (prev ?? []).filter((t) => t.id !== itemId));
    // Оптимистично убираем, но отказ возвращает карточку и говорит об этом:
    // прежде она исчезала молча и воскресала после перезагрузки.
    const res = await fetch(`/api/tourist/wishlist?id=${itemId}`, { method: 'DELETE' }).catch(() => null);
    if (!res?.ok) {
      setData(before);
      alert('Не удалось убрать из избранного. Попробуйте ещё раз.');
    }
  };

  return (
    <Protected roles={anyRole ? ANY_ROLE : ['tourist', 'admin']}>
      <div className="max-w-5xl mx-auto px-4 py-6 lg:py-8">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 sm:mb-6">
          <h1 className="font-playfair text-2xl sm:text-3xl font-bold text-[var(--text-primary)]">
            Избранное
          </h1>
          {hasTours && (
            <TripDates
              trip={trip}
              onChange={changeTrip}
              hint="Проверим, какие из сохранённых туров идут в дни вашей поездки."
              applyLabel="Проверить"
            />
          )}
        </div>

        {trip && hasTours && (
          <div role="status" data-testid="wishlist-trip" className="mb-4 text-sm text-[var(--text-primary)] sm:mb-6">
            <p className="font-semibold">{tripLabel(trip)}</p>
            {tripTours.loading && <p className="mt-1 text-[var(--text-secondary)]">Проверяем даты…</p>}
            {tripTours.failed && (
              <p className="mt-1">
                Даты туров не проверились.{' '}
                <button type="button" onClick={tripTours.retry} className="min-h-[44px] underline">Повторить</button>
              </p>
            )}
            {tripDates && (tripOpen + tripAsk > 0 ? (
              // Короткие отдельные строки вместо одной длинной: что с выездом
              // и что уточнит оператор, видно сразу.
              <ul className="mt-2 flex flex-wrap gap-2">
                {tripOpen > 0 && (
                  <li className="rounded-lg border border-[var(--border)] bg-[var(--bg-card)] px-2.5 py-1 font-semibold">
                    {tripOpen} {plural(tripOpen, 'тур', 'тура', 'туров')} с выездом в эти дни
                  </li>
                )}
                {tripAsk > 0 && (
                  <li className="rounded-lg border border-[var(--border)] bg-[var(--bg-card)] px-2.5 py-1 text-[var(--text-secondary)]">
                    {tripAsk} {plural(tripAsk, 'тур', 'тура', 'туров')} — дату подтвердит оператор
                  </li>
                )}
              </ul>
            ) : (
              // Ссылка отдельной строкой: внутри фразы её высота 44 px
              // растягивала межстрочный интервал.
              <div className="mt-1">
                <p>У сохранённых туров выезда в эти дни нет.</p>
                <Link href={`/catalog?trip=${tripParam(trip)}`} className="inline-flex min-h-[44px] items-center underline">
                  Другие туры на эти даты
                </Link>
              </div>
            ))}
          </div>
        )}

        {loading ? (
          <div className="flex items-center justify-center py-20">
            <Loader2 className="w-8 h-8 animate-spin text-[var(--accent)]" />
          </div>
        ) : error ? (
          <div className="flex flex-col items-center justify-center py-20">
            <Heart className="w-16 h-16 mb-4 text-[var(--text-muted)]" />
            <p className="text-lg text-[var(--text-muted)]">{error}</p>
          </div>
        ) : items.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20">
            <Heart className="w-16 h-16 mb-4 text-[var(--text-muted)]" />
            <p className="text-lg text-[var(--text-muted)]">
              Сохраните понравившиеся туры
            </p>
            <Link
              href="/catalog"
              className="ds-btn ds-btn-primary mt-4 px-6 py-3"
            >
              Смотреть туры
            </Link>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-6 lg:grid-cols-3">
            {items.map((item) => {
              const typeLabel = isWishlistType(item.item_type)
                ? WISHLIST_TYPE_LABELS[item.item_type]
                : item.item_type;
              // undefined — в эти дни не идёт, null — дату подтвердит оператор.
              const tripDate = tripDates && isCheckedTour(item) ? tripDates[item.item_id] : undefined;
              const href = wishlistHref(item.item_type, item.item_id) + (tripDate ? `?date=${tripDate}` : '');
              const detail = item.item_type === 'tour'
                ? tourDetails.get(item.item_id)
                : undefined;
              const coverImage = detail?.images?.[0] ?? null;
              const displayName =
                detail?.name ?? item.notes ?? `${typeLabel} #${item.item_id.slice(0, 8)}`;

              return (
                <div
                  key={item.id}
                  className="bg-[var(--bg-card)] border border-[var(--border)] rounded-lg overflow-hidden flex flex-col"
                >
                  {/* На телефоне фото слева, текст справа: карточка ниже, на экран
                      помещается больше сохранённого. С планшета — как раньше, фото сверху. */}
                  <div className="flex flex-1 sm:flex-col">
                  {/* Cover image / placeholder */}
                  <div className="relative flex w-28 shrink-0 flex-col items-center justify-center gap-2 bg-[var(--bg-primary)] sm:h-40 sm:w-full">
                    {coverImage ? (
                      <Image
                        src={photoSrc(coverImage, 640)}
                        alt={displayName}
                        fill
                        className="object-cover"
                        sizes="(max-width: 640px) 112px, (max-width: 1024px) 50vw, 33vw"
                      />
                    ) : (
                      <Mountain className="w-10 h-10 text-[var(--text-muted)]" />
                    )}
                    <span className="relative z-10 text-xs font-medium px-2 py-1 rounded-lg bg-[var(--accent)] text-[var(--bg-card)]">
                      {typeLabel}
                    </span>
                  </div>

                  <div className="flex min-w-0 flex-1 flex-col space-y-1.5 p-3 sm:space-y-3 sm:p-4">
                    <h3
                      className="font-semibold text-base text-[var(--text-primary)] line-clamp-2"
                      title={displayName}
                    >
                      {displayName}
                    </h3>

                    {detail && (
                      <div className="flex items-center gap-2 flex-wrap">
                        {detail.price > 0 && (
                          <span className="text-sm font-semibold text-[var(--accent)]">
                            от {detail.price.toLocaleString('ru-RU')} ₽
                          </span>
                        )}
                        {detail.difficulty && (
                          <span className="text-xs px-2 py-0.5 rounded-lg border border-[var(--border)] text-[var(--text-secondary)]">
                            {DIFFICULTY_LABELS[detail.difficulty] ?? detail.difficulty}
                          </span>
                        )}
                      </div>
                    )}

                    {tripDates && isCheckedTour(item) && (
                      <p
                        data-testid="wishlist-tour-trip"
                        className={`text-sm ${tripDate ? 'font-semibold text-[var(--text-primary)]' : 'text-[var(--text-secondary)]'}`}
                      >
                        {tripDate
                          ? `Выезд ${tripLabel({ from: tripDate, to: tripDate })} — в дни вашей поездки`
                          : tripDate === null ? 'Дату в эти дни подтвердит оператор' : 'На эти даты выезда не нашли'}
                      </p>
                    )}

                    {isCheckedTour(item) && (
                      <DepartureNotice
                        tourId={item.item_id}
                        trip={trip}
                        noDeparture={tripDates !== null && tripDate === undefined}
                        waiting={item.notify_from && item.notify_to ? { from: item.notify_from, to: item.notify_to } : null}
                        onChange={(w) => setData((prev) => (prev ?? []).map((i) => (
                          i.id === item.id ? { ...i, notify_from: w?.from ?? null, notify_to: w?.to ?? null } : i
                        )))}
                      />
                    )}

                    <p className="text-xs text-[var(--text-muted)]">
                      Добавлено: {new Date(item.created_at).toLocaleDateString('ru-RU')}
                    </p>

                  </div>
                  </div>

                  {/* Телефон: «Открыть» и удаление в строке под фото и текстом, «Сравнение» —
                      строкой ниже во всю ширину, чтобы подпись не ломалась. С планшета — столбиком, как раньше. */}
                  <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 px-3 pb-3 sm:flex sm:flex-col sm:px-4 sm:pb-4">
                    {item.item_type === 'tour' && detail && /^\d+$/.test(item.item_id) && (
                      <CompareToggle tourId={Number(item.item_id)} hint={false} className="order-last col-span-2 min-w-0 sm:order-none" />
                    )}
                    <Link
                      href={href}
                      className="ds-btn ds-btn-primary min-h-[44px] flex-1 px-3 flex items-center justify-center gap-1"
                    >
                      <ExternalLink className="w-4 h-4" />
                      Открыть
                    </Link>

                    <button
                      onClick={() => handleRemove(item.id)}
                      className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg border border-[var(--border)] hover:bg-[var(--bg-hover)] transition-colors"
                      aria-label="Удалить из избранного"
                    >
                      <Heart
                        className="w-5 h-5 text-[var(--danger)]"
                        fill="currentColor"
                      />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
      <CompareBar />
    </Protected>
  );
}
