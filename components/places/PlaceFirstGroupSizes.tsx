'use client';

/**
 * Образец «место и сравнение туров» (Авачинский перевал): размер группы туров
 * передаётся карточке через контекст, а не новым пропом <PlaceDetailClient> —
 * сторож SSR-разметки карточки (seo-audit-2909) проверяет её открывающий тег.
 */
import { createContext, useContext, type ReactNode } from 'react';
import type { TourGroupSize } from '@/lib/places/place-first-group-size';

const Ctx = createContext<Record<string, TourGroupSize> | null>(null);

export function PlaceFirstGroupSizesProvider({ value, children }: { value: Record<string, TourGroupSize> | null; children: ReactNode }) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function usePlaceFirstGroupSizes(): Record<string, TourGroupSize> | null {
  return useContext(Ctx);
}
