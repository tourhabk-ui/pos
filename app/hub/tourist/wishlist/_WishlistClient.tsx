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
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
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
          <p role="status" data-testid="wishlist-trip" className="mb-6 text-sm text-[var(--text-primary)]">
            {tripLabel(trip)}:{' '}
            {tripTours.loading && 'проверяем даты…'}
            {tripTours.failed && (
              <>
                даты туров не проверились.{' '}
                <button type="button" onClick={tripTours.retry} className="min-h-[44px] underline">Повторить</button>
              </>
            )}
            {tripDates && (tripOpen + tripAsk > 0 ? (
              <>
                {tripOpen > 0 && `${tripOpen} ${plural(tripOpen, 'тур', 'тура', 'туров')} с открытой датой`}
                {tripOpen > 0 && tripAsk > 0 && '; ещё '}
                {tripAsk > 0 && `${tripAsk} ${plural(tripAsk, 'тур', 'тура', 'туров')} — дату подтвердит оператор`}.
              </>
            ) : (
              <>
                у сохранённых туров выезда не нашли.{' '}
                <Link href={`/catalog?trip=${tripParam(trip)}`} className="inline-flex min-h-[44px] items-center underline">
                  Другие туры на эти даты
                </Link>
              </>
            ))}
          </p>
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
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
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
                  {/* Cover image / placeholder */}
                  <div className="relative h-40 flex flex-col items-center justify-center gap-2 bg-[var(--bg-primary)]">
                    {coverImage ? (
                      <Image
                        src={photoSrc(coverImage, 640)}
                        alt={displayName}
                        fill
                        className="object-cover"
                        sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw"
                      />
                    ) : (
                      <Mountain className="w-10 h-10 text-[var(--text-muted)]" />
                    )}
                    <span className="relative z-10 text-xs font-medium px-2 py-1 rounded-lg bg-[var(--accent)] text-[var(--bg-card)]">
                      {typeLabel}
                    </span>
                  </div>

                  <div className="p-4 space-y-3 flex flex-col flex-1">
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

                    <p className="text-xs text-[var(--text-muted)]">
                      Добавлено: {new Date(item.created_at).toLocaleDateString('ru-RU')}
                    </p>

                    {item.item_type === 'tour' && detail && /^\d+$/.test(item.item_id) && (
                      <CompareToggle tourId={Number(item.item_id)} hint={false} className="mt-auto" />
                    )}

                    <div className="flex gap-2 mt-auto">
                      <Link
                        href={href}
                        className="ds-btn ds-btn-primary flex-1 min-h-[44px] px-4 flex items-center justify-center gap-1"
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
