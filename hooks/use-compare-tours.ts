'use client';

import { useSyncExternalStore } from 'react';
import { compareSelection, subscribeCompareSelection } from '@/lib/tours/compare-selection';

const NONE: readonly number[] = [];
const onServer = () => NONE;

/** Туры, отмеченные для сравнения; на сервере и при гидрации — пусто. */
export function useCompareTours(): readonly number[] {
  return useSyncExternalStore(subscribeCompareSelection, compareSelection, onServer);
}
