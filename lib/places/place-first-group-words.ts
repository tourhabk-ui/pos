import type { TourGroupSize } from '@/lib/places/place-first-group-size';

/** Слова о группе. Не записано — null, строка не рисуется. */
export function groupSizeWords(g: TourGroupSize | undefined): string | null {
  if (!g) return null;
  if (g.unlimited) return 'группа не ограничена';
  if (g.maxParticipants == null) return null;
  return `до ${g.maxParticipants} чел.`;
}
