'use client';

import React, { useMemo } from 'react';
import AvailabilityCalendar from '@/components/routes/AvailabilityCalendar';

/**
 * Полная сетка дат — подгружается через next/dynamic при первом открытии
 * «Весь календарь»; запрос /api/tours/[id]/slots идёт отсюда и только тогда.
 * Ни чисел мест, ни «осталось мало»: день либо доступен, либо нет.
 */
export default function TourDatesFull({
  tourId, tourTitle, value, values, onPick, onToggle, onClear, perDay, selectionHint,
}: {
  tourId: number;
  tourTitle: string;
  value?: string;
  values?: readonly string[];
  onPick?: (date: string) => void;
  onToggle?: (date: string) => void;
  onClear: () => void;
  perDay?: boolean;
  selectionHint?: string | null;
}) {
  // Новый массив на каждый рендер зациклил бы перезапрос слотов.
  const offers = useMemo(() => [{ tourId, tourName: tourTitle, nextDeparture: null, nextSlots: null }], [tourId, tourTitle]);
  return (
    <AvailabilityCalendar
      offers={offers}
      value={values ? undefined : (value ?? '')}
      values={values}
      onDateSelect={onPick ? (d) => onPick(d) : undefined}
      onDateToggle={onToggle ? (d) => onToggle(d) : undefined}
      onDateClear={onClear}
      perDay={perDay}
      selectionHint={selectionHint}
    />
  );
}
