'use client';

/**
 * Какие туры помещаются в дни поездки — один вопрос серверу на все экраны
 * (каталог и избранное). Отвечает сервер: он знает свободные места. Не ответил —
 * `failed`: экран туры не прячет и говорит о сбое словами (§4.0).
 */
import { useCallback, useEffect, useState } from 'react';

/** id тура → дата выезда из календаря или null («дату подтвердит оператор»); нет id — не подходит. */
export type TripAnswer = Record<string, string | null>;
interface Answer { trip: string; tours: TripAnswer | null }

/**
 * Последний ответ на даты поездки. «Назад» из тура собирает экран заново:
 * без него список на миг пустел, и человек терял место, где смотрел. Живёт,
 * пока открыта вкладка; старше TRIP_KEEP_MS — спрашиваем снова: места уходят.
 */
const TRIP_KEEP_MS = 5 * 60_000;
let lastTrip: (Answer & { at: number }) | null = null;
function keptTrip(trip: string): Answer | null {
  return lastTrip && lastTrip.trip === trip && Date.now() - lastTrip.at < TRIP_KEEP_MS ? lastTrip : null;
}

/** `trip` — «2027-07-10_2027-07-20» (`tripParam`); пустая строка — дат нет, запроса тоже. */
export function useTripTours(trip: string): { tours: TripAnswer | null; loading: boolean; failed: boolean; retry: () => void } {
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!trip) { setAnswer(null); return; }
    const kept = keptTrip(trip);
    if (kept) { setAnswer(kept); return; }
    let cancelled = false;
    const [from, to] = trip.split('_');
    setAnswer(null);
    fetch(`/api/hub/marketplace/tours/trip?from=${from}&to=${to}`)
      .then(async (r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const data = (await r.json()) as { tours?: TripAnswer };
        if (!data.tours) throw new Error('ответ без туров');
        if (cancelled) return;
        lastTrip = { trip, tours: data.tours, at: Date.now() };
        setAnswer(lastTrip);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        console.error('[trip-tours] туры на даты поездки не загрузились', e instanceof Error ? e.message : e);
        setAnswer({ trip, tours: null });
      });
    return () => { cancelled = true; };
  }, [trip, attempt]);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  // Сохранённый ответ — сразу в первом кадре, а не после эффекта.
  const current = trip === '' ? null : answer?.trip === trip ? answer : keptTrip(trip);
  return {
    tours: current?.tours ?? null,
    loading: trip !== '' && current === null,
    failed: current !== null && current.tours === null,
    retry,
  };
}
