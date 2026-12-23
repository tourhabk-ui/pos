'use client';

import React, { useMemo } from 'react';
import AvailabilityCalendar from '@/components/routes/AvailabilityCalendar';

/**
 * Полная сетка дат — подгружается через next/dynamic при первом открытии
 * «Весь календарь»; запрос /api/tours/[id]/slots идёт отсюда и только тогда.
 * Ни чисел мест, ни «осталось мало»: день либо доступен, либо нет.
 */
export default function TourDatesFull({
  tourId, tourTitle, value, days, onPick, onRange, onClear,
}: {
  tourId: number;
  tourTitle: string;
  value: string;
  days?: number;
  onPick: (date: string) => void;
  /** Есть — срок выбирает турист: первый и последний день (lib/tours/trip-days). */
  onRange?: (date: string, days: number) => void;
  onClear: () => void;
}) {
  // Новый массив на каждый рендер зациклил бы перезапрос слотов.
  const offers = useMemo(() => [{ tourId, tourName: tourTitle, nextDeparture: null, nextSlots: null }], [tourId, tourTitle]);
  return (
    <AvailabilityCalendar offers={offers} value={value} onDateSelect={(d) => onPick(d)} onDateClear={onClear} onRangeSelect={onRange} days={days} />
  );
}
