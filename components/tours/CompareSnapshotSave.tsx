'use client';

import { useEffect } from 'react';
import { saveCompareSnapshot, type CompareSnapshot } from '@/lib/tours/compare-snapshots';

/** Страница тура при связи сохраняет снимок тура для сравнения без сети. Ничего не рисует. */
export function CompareSnapshotSave({ snapshot }: { snapshot: CompareSnapshot | null }) {
  useEffect(() => {
    if (snapshot) saveCompareSnapshot({ ...snapshot, savedAt: new Date().toISOString() });
  }, [snapshot]);
  return null;
}
