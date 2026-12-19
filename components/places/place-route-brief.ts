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
 * Если туры к месту есть, но цена ни у одного не записана — показываем
 * «Туры сюда» без выдуманной цены (§4.0).
 */
export function placeToursBadge(
  tours: PlaceTour[],
  toursState?: PlaceToursState,
): PlaceToursBadge | null {
  const effectiveState: PlaceToursState = toursState ?? (tours.length > 0 ? 'ok' : 'empty');
  if (effectiveState !== 'ok') return null;

  const here = tours.filter((t) => t.linkKind === 'main_place' || t.linkKind === 'waypoint');
  if (here.length === 0) return null;

  const prices = here
    .map((t) => t.basePrice)
    .filter((p): p is number => typeof p === 'number' && Number.isFinite(p) && p > 0);

  if (prices.length > 0) {
    const minPrice = Math.min(...prices);
    return {
      href: '#tours',
      label: `Туры сюда от ${minPrice.toLocaleString('ru-RU')} ₽`,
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
