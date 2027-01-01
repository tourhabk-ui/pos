/**
 * Порядок списка мест на карте в телефоне (#4938): сначала места, куда есть чем
 * поехать, — с маршрутом или турами, — затем остальные. Правило одно для всех
 * мест и названо словами в строке счётчика (§0). Внутри групп порядок входа —
 * алфавит без родового слова (byPlaceName).
 */
export interface OrderedPlace { onRoute?: boolean | null; placeTours?: number | null }

export const BY_NAME_NOTE = 'По алфавиту';
export const OFFERS_FIRST_NOTE = 'Сначала с маршрутом или турами, внутри — по алфавиту';

/** К месту есть туры. Число не прочиталось — «есть» не говорим. */
export function hasTours(p: OrderedPlace): boolean {
  return (p.placeTours ?? 0) > 0;
}

/** Делить нечего (все такие, ни одного или не знаем, без сети) — порядок прежний, и сказано «по алфавиту». */
export function offersFirst<T extends OrderedPlace>(places: readonly T[]): { list: readonly T[]; note: string } {
  const has = (p: T) => p.onRoute === true || hasTours(p);
  const first = places.filter(has);
  if (first.length === 0 || first.length === places.length) return { list: places, note: BY_NAME_NOTE };
  return { list: [...first, ...places.filter((p) => !has(p))], note: OFFERS_FIRST_NOTE };
}
