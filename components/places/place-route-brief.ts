import { PRICE_UNIT_SHORT } from '@/lib/tours/labels';
import { DIFFICULTY_LABELS, type PlaceData, type PlaceTour, type PlaceToursState } from './types';

export interface PlaceToursBadge {
  href: '#tours';
  label: string;
}

export interface PlaceRouteBrief {
  difficulty: string | null;
  distanceKm: number | null;
  required: string[];
}

/**
 * Компактная плашка поверх фото «Туры сюда от … ₽» (слово владельца 19.12).
 *
 * Строго по опубликованным турам операторов, которые идут к этому месту
 * (`main_place` или `waypoint`). Рекламный блок Tripster (`Реклама`, `erid`)
 * сюда не попадает: иначе плашка на фото стала бы рекламой без маркировки.
 *
 * Единицы цены (`per_person`, `per_tour`, `per_day_per_person`) между собой
 * не сравниваются: сначала берём минимум среди туров `per_person`; если их
 * нет, но все туры с ценой имеют одну и ту же известную единицу — показываем
 * минимум с этой единицей; при смешанных или незаписанных единицах и при
 * отсутствии цен показываем «Туры сюда» без вводящего в заблуждение числа (§4.0).
 */
export function placeToursBadge(
  tours: PlaceTour[],
  toursState?: PlaceToursState,
): PlaceToursBadge | null {
  const effectiveState: PlaceToursState = toursState ?? (tours.length > 0 ? 'ok' : 'empty');
  if (effectiveState !== 'ok') return null;

  const here = tours.filter((t) => t.linkKind === 'main_place' || t.linkKind === 'waypoint');
  if (here.length === 0) return null;

  const priced = here.filter(
    (t): t is PlaceTour & { basePrice: number } =>
      typeof t.basePrice === 'number' && Number.isFinite(t.basePrice) && t.basePrice > 0,
  );
  if (priced.length === 0) return { href: '#tours', label: 'Туры сюда' };

  const perPerson = priced.filter((t) => t.priceUnit === 'per_person');
  if (perPerson.length > 0) {
    const minPrice = Math.min(...perPerson.map((t) => t.basePrice));
    return {
      href: '#tours',
      label: `Туры сюда от ${minPrice.toLocaleString('ru-RU')} ₽`,
    };
  }

  const units = new Set(priced.map((t) => t.priceUnit).filter((u): u is string => Boolean(u && PRICE_UNIT_SHORT[u])));
  if (units.size === 1 && priced.every((t) => t.priceUnit && units.has(t.priceUnit))) {
    const [unit] = Array.from(units);
    const minPrice = Math.min(...priced.map((t) => t.basePrice));
    return {
      href: '#tours',
      label: `Туры сюда от ${minPrice.toLocaleString('ru-RU')} ₽${PRICE_UNIT_SHORT[unit]}`,
    };
  }

  return { href: '#tours', label: 'Туры сюда' };
}

/**
 * Сводка по пути к месту для блока «Навигатор» (слово владельца 19.12:
 * «это не на маршруте а просто описание км сложность и что необходимо»).
 *
 * Берёт только реально записанные поля места; пустые строки и прочерки
 * не выводятся (§4.0).
 */
export function placeRouteBrief(
  place: Pick<PlaceData, 'safety' | 'eco'>,
): PlaceRouteBrief | null {
  const { safety, eco } = place;
  const difficulty =
    safety.difficultyLevel != null && DIFFICULTY_LABELS[safety.difficultyLevel]
      ? DIFFICULTY_LABELS[safety.difficultyLevel]
      : null;

  const distanceKm =
    typeof safety.distanceKm === 'number' && Number.isFinite(safety.distanceKm) && safety.distanceKm > 0
      ? safety.distanceKm
      : null;

  const seen = new Set<string>();
  const required: string[] = [];
  const push = (item: string) => {
    const clean = item.trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    required.push(clean);
  };

  for (const gear of safety.requiredGear ?? []) push(gear);
  if (eco?.permitRequired === true) push('пропуск в ООПТ');
  if (safety.registrationRequired) push('регистрация в МЧС');
  if (safety.satCommunicatorRequired === true) push('спутниковый мессенджер');

  if (!difficulty && distanceKm == null && required.length === 0) return null;
  return { difficulty, distanceKm, required };
}
