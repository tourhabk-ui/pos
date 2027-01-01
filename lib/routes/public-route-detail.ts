/**
 * Публичная карточка маршрута: размер группы и число мест в браузер не идут
 * (правило владельца 07.11, 30.11, 04.12). Серверная сборка loadRouteDetail
 * сохраняет исходные числа; эта функция готовит копию для SSR, API и офлайн-кэша.
 */
type Rec = Record<string, unknown>;

const ROUTE_FIELDS = ['groupSizeMax', 'group_size_max'] as const;
const OFFER_FIELDS = [
  'maxGroupSize', 'minGroupSize', 'groupSizeUnlimited', 'nextSlots',
  'max_group_size', 'min_group_size', 'max_participants', 'min_participants',
  'group_size_unlimited', 'optimalGroupSize',
] as const;

function seats(o: Rec): number | null {
  return typeof o.nextSlots === 'number' && o.nextSlots > 0 ? o.nextSlots : null;
}

export function publicRouteDetail<T extends object>(detail: T): T {
  const src = detail as unknown as Rec;
  const copy: Rec = { ...src };
  for (const f of ROUTE_FIELDS) delete copy[f];
  if (Array.isArray(src.offers)) {
    const offers = src.offers as Rec[];
    const levels = Array.from(new Set(offers.map(seats).filter((n): n is number => n !== null)))
      .sort((a, b) => b - a);
    copy.offers = offers.map((o) => {
      const out: Rec = { ...o };
      if ('nextSlots' in o) {
        const n = seats(o);
        out.availabilityRank = n === null ? null : levels.indexOf(n);
        out.lowAvailability = n !== null && n <= 3;
      }
      for (const f of OFFER_FIELDS) delete out[f];
      return out;
    });
  }
  return copy as unknown as T;
}
