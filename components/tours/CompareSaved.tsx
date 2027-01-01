'use client';

import { useEffect } from 'react';
import type { CompareTableData } from '@/lib/tours/compare-page';
import { saveCompareTable } from '@/lib/tours/compare-snapshots';

/** Кладёт показанную таблицу сравнения на устройство: без сети она откроется оттуда. Ничего не рисует. */
export function CompareSaved({ data }: { data: CompareTableData }) {
  useEffect(() => {
    saveCompareTable(data);
  }, [data]);
  return null;
}
