'use client';

/**
 * Янтарная строка «данные могли устареть»: на сервере — если снимок старше
 * 15 минут; в открытой вкладке — сама появляется, когда порог наступает.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { BOARD_STALE_MIN, isBoardStale } from '@/lib/flights/pkc-board';

export function FlightBoardStale({ fetchedAt, children }: { fetchedAt: string; children: ReactNode }) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const due = Date.parse(fetchedAt) + BOARD_STALE_MIN * 60_000 - Date.now();
    if (due <= 0) return;
    const t = window.setTimeout(() => setNow(Date.now()), due);
    return () => window.clearTimeout(t);
  }, [fetchedAt]);

  if (!isBoardStale(fetchedAt, new Date(now))) return null;
  return children;
}
