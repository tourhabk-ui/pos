'use client';

import { useEffect } from 'react';
import { addRecentView, type RecentView } from '@/lib/recent/recent-views';

/** Записывает открытый тур или место в «Недавно смотрели». Ничего не рисует. */
export function RecentViewRecorder({ view }: { view: Omit<RecentView, 'at'> | null }) {
  const key = view ? JSON.stringify(view) : '';
  useEffect(() => {
    if (key) addRecentView(JSON.parse(key) as Omit<RecentView, 'at'>);
  }, [key]);
  return null;
}
