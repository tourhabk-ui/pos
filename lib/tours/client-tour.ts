/**
 * Что из записи тура уходит в браузер со страницы тура (слово владельца
 * 04.12, страница тура; условие Сыщика; #3954): размера группы там нет — ни в
 * HTML, ни в RSC-пейлоаде. Поля читает только сервер; предел заявки судят бронь
 * (`lib/bookings/reserve`) и запрос мест (`lib/seat-requests/service`), а не
 * клиентская форма.
 *
 * Функция — единственное место, где это решается: страница отдаёт клиентской
 * карточке только её результат. Новое поле о группе дописывается сюда.
 */
export const GROUP_SIZE_FIELDS = ['max_participants', 'min_participants', 'group_size_unlimited', 'group_size_max'] as const;

export type WithoutGroupSize<T> = Omit<T, (typeof GROUP_SIZE_FIELDS)[number]>;

export function withoutGroupSize<T extends object>(tour: T): WithoutGroupSize<T> {
  const copy: Record<string, unknown> = { ...(tour as Record<string, unknown>) };
  for (const f of GROUP_SIZE_FIELDS) delete copy[f];
  return copy as WithoutGroupSize<T>;
}

/** То же для записей поиска, где размер группы называется иначе. */
export function withoutSearchGroupSize<T extends object | null>(tour: T): T extends object ? Omit<T, 'maxGroupSize' | 'minGroupSize'> : T;
export function withoutSearchGroupSize(tour: object | null): object | null {
  if (tour === null) return null;
  const copy: Record<string, unknown> = { ...(tour as Record<string, unknown>) };
  delete copy.maxGroupSize;
  delete copy.minGroupSize;
  return copy;
}
