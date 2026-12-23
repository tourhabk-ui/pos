/**
 * Подтверждает ли цена тура из каталога сумму, названную в ответе (ревью
 * безопасности #4531).
 *
 * Одного числа мало: «56 000 ₽ за группу» в каталоге подтверждало «56 000 ₽ с
 * человека» в ответе, а оценка «при полной группе ≈ 7 000 ₽/чел.» — обычную
 * цену «7 000 ₽ с человека». Верна только сумма в своей единице:
 *  - цена с человека — единица названа так же или не названа вовсе;
 *  - цена за группу и цена за день — единица названа словами: без них сумму
 *    читают как цену с человека за весь тур;
 *  - единица в базе не записана — верна только сумма без единицы;
 *  - оценка на человека — только вместе со словами о полной группе.
 * Сумма, перед которой названа другая услуга («трансфер — 9 000 ₽»), — не цена
 * тура, даже если числа совпали.
 *
 * Чистый модуль. Сторож: tests/unit/tour-price-claim.test.ts.
 */
import { fullGroupEach, priceNumber } from '@/lib/tours/price-label';

export interface TourPrice {
  amount: number;
  /** `per_person`, `per_tour`, `per_day_per_person`; не записано или незнакомо — null. */
  unit: string | null;
  /** Оценка на человека при полной группе — только у цены за группу. */
  each: number | null;
}

/** Цена тура из строки каталога. Цены нет — null. */
export function tourPrice(row: {
  base_price: unknown;
  price_unit?: string | null;
  max_participants?: string | number | null;
  group_size_unlimited?: boolean | null;
}): TourPrice | null {
  const amount = priceNumber(row.base_price);
  if (amount === null) return null;
  return {
    amount,
    unit: row.price_unit ?? null,
    each: fullGroupEach(amount, row.price_unit, row.max_participants, row.group_size_unlimited),
  };
}

type Said = 'person' | 'group' | 'day' | 'other';

const DAY = /(?:за|в)\s+(?:один\s+)?(?:день|сутки)|\/\s*(?:день|сут)|per\s+day|a\s+day|每天/i;
/** «За двоих», «на 3 человек» — сумма за нескольких: такой единицы у тура нет. */
const SEVERAL = /(?:за|на|для|с)\s+(?:двоих|двух|троих|тр[её]х|четверых|четыр[её]х|пятерых|пару|семью|(?:[2-9]|\d{2,})\s*(?:чел|взросл|персон|гост|турист))|for\s+(?:two|three|four|\d+)|per\s+(?:couple|family)/i;
const GROUP = /(?:за|на|с)\s+(?:всю\s+|одну\s+)?(?:групп[уы]|компанию|машину|борт)|(?:за|на)\s+(?:весь\s+)?тур(?![а-яё])|за\s+всех|\/\s*групп|per\s+group|for\s+the\s+(?:whole\s+)?group|per\s+tour|每团|整团/i;
const PERSON = /(?:за|с|на)\s+(?:1\s+|одного\s+|каждого\s+)?(?:человека|чел(?![а-яё])|персону|взрослого|туриста|гостя)|\/\s*(?:чел|персон|person)|per\s+(?:person|adult)|a\s+person|每人|人均/i;
const FULL_GROUP = /полн[а-яё]+\s+групп|full\s+group|满团/i;
const OTHER_SERVICE = /трансфер|такси|билет|страхов|прожив|гостиниц|отел|жиль|прокат|аренд|доплат|скидк|предоплат|залог|депозит|взнос|transfer|taxi|ticket|insurance|hotel|deposit|discount/i;

/** Все единицы, названные в куске текста. */
function unitsSaid(text: string): Set<Said> {
  const said = new Set<Said>();
  if (DAY.test(text)) said.add('day');
  if (SEVERAL.test(text)) said.add('other');
  if (GROUP.test(text)) said.add('group');
  if (PERSON.test(text)) said.add('person');
  return said;
}

const ANY_AMOUNT = /\d(?:[\s\u00a0\u202f]?\d){2,}/;
const NEXT_CLAUSE = /[,;\n]/;

/** Слова о сумме: перед ней — до запятой или названия, после — до запятой или другой суммы. */
function around(text: string, start: number, end: number): { before: string; after: string } {
  const head = text.slice(0, start);
  const from = Math.max(0, ...[...head.matchAll(/[,;(»\n]|[.!?]\s|(?:₽|руб[а-яё]*)|\s(?:и|а|или)(?=\s)/gi)].map((m) => m.index + m[0].length));
  const tail = text.slice(end);
  const stops = [tail.search(NEXT_CLAUSE), tail.search(ANY_AMOUNT)].filter((i) => i >= 0);
  return { before: head.slice(from), after: tail.slice(0, stops.length > 0 ? Math.min(...stops) : undefined) };
}

/** Верна ли сумма `amount` (цифрами), стоящая в `text` на месте [start, end), как цена этого тура. */
export function tourPriceBacks(price: TourPrice | null, amount: string, text: string, start: number, end: number): boolean {
  if (!price) return false;
  const said = Number(amount);
  const { before, after } = around(text, start, end);
  if (OTHER_SERVICE.test(before)) return false;
  // Единица после суммы ближе к ней, чем слова до: «с человека … 56 000 ₽ за группу».
  const afterUnits = unitsSaid(after);
  const units = afterUnits.size > 0 ? afterUnits : unitsSaid(before);
  if (units.has('other')) return false;
  const only = (...want: Said[]): boolean => units.size === want.length && want.every((u) => units.has(u));

  if (price.each !== null && said === price.each && said !== price.amount) {
    return FULL_GROUP.test(before + after) && !units.has('group') && !units.has('day');
  }
  if (said !== price.amount) return false;
  switch (price.unit) {
    case 'per_person': return units.size === 0 || only('person');
    case 'per_tour': return only('group');
    case 'per_day_per_person': return only('day') || only('day', 'person');
    default: return units.size === 0;
  }
}
