'use client';

import { useEffect } from 'react';
import { removeCompareTours } from '@/lib/tours/compare-selection';

/** Снятые с витрины туры уходят из выбора на устройстве: иначе плашка считала бы их и дальше. */
export function CompareForget({ ids }: { ids: readonly number[] }) {
  const gone = ids.join(',');
  useEffect(() => {
    if (gone) removeCompareTours(gone.split(',').map(Number));
  }, [gone]);
  return null;
}
