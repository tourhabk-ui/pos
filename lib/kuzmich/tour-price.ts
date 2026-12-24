/**
 * Подтверждает ли цена тура из каталога сумму, названную в ответе (ревью
 * безопасности #4531).
 *
 * Одного числа мало: «56 000 ₽ за группу» в каталоге подтверждало «56 000 ₽ с
 * человека» в ответе, а совпавшая по числу цена трансфера — цену тура. Список
 * запрещённых слов обходится следующим словом, поэтому правило обратное:
 * сумма верна, только если всё вокруг неё известно. Слева — слова цены,
 * справа — единица и конец фразы. Незнакомое слово («трансфер, 9 000 ₽ за
 * человека») — сумма не подтверждена, и ответ называет цену тура сам:
 * {@link tourPriceWords}.
 *
 * Единица обязана стоять рядом с суммой, и та, что в каталоге: голую сумму
 * читают вместе со словами за запятой («9 000 ₽, за группу»), а их не
 * разобрать все. Каталог даёт цену с единицей, и Кузьмич повторяет её дословно:
 *  - «за человека», «за группу», «за день» — как записано;
 *  - единица в базе не записана — рядом стоят слова об этом;
 *  - оценка на человека — только вместе со словами о полной группе.
 *
 * Чистый модуль. Сторож: tests/unit/tour-price-claim.test.ts.
 */
import { fullGroupEach, priceNumber, priceWithUnitWordsOrSay } from '@/lib/tours/price-label';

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

/** Цена тура словами его карточки — на месте суммы, которая за неё не прошла. Чья цена, названо. */
export function tourPriceWords(price: TourPrice): string {
  return `цена тура: ${priceWithUnitWordsOrSay(price.amount, price.unit)}`;
}

type Said = 'person' | 'group' | 'day' | 'full' | 'not_recorded';

const PERSON = String.raw`(?:(?:за|с|на)\s+(?:(?:1|одного|каждого)\s+)?(?:человека|чел|персону|взрослого|туриста|гостя)|\/\s*(?:человека|чел|person)|per\s+person)(?![а-яёa-z])`;
const DAY = String.raw`(?:(?:за|в)\s+(?:один\s+)?(?:день|сутки)|\/\s*(?:день|сутки|day)|per\s+day)(?![а-яёa-z])`;
const SIZE = String.raw`(?:\s+(?:до|на|из|в)\s+\d{1,2}(?:\s*[–-]\s*\d{1,2})?\s*(?:человек|чел)(?![а-яё]))?`;
/** Слова единицы, как их пишут рядом с суммой. Порядок важен: «с человека в день» — день, а не человек. */
const UNITS: ReadonlyArray<[Said, RegExp]> = [
  ['not_recorded', /^за\s+что\s+назначена\s+цена/i],
  ['day', new RegExp(`^(?:${PERSON}\\.?\\s*${DAY}|${DAY}(?:\\s*${PERSON})?)`, 'i')],
  ['full', /^(?:при\s+полной\s+группе|with\s+a\s+full\s+group)(?![а-яёa-z])/i],
  ['group', new RegExp(String.raw`^(?:(?:за|на|с)\s+(?:всю\s+|одну\s+)?группу${SIZE}|(?:за|на)\s+(?:весь\s+)?тур(?![а-яё])|\/\s*групп[ау](?![а-яё])|per\s+(?:group|tour)(?![a-z]))`, 'i')],
  ['person', new RegExp(`^${PERSON}`, 'i')],
];
/** Слова цены и связки, которые сами ничего к сумме не добавляют. */
const PRICE_WORD = /^(?:это|этот|тур[а]?|цен(?:[аы]|ой)|стоимость|стоит|стоят|по\s+цене|по|за|от|около|примерно|price|costs?|from|for|is)(?![а-яёa-z])/i;
const FILLER = /^[\s—–:≈~•*«»(),;.|-]+/;
/** Числа, сроки, размер группы, предлоги и союзы — сами ничего не продают. */
const NEUTRAL = /^(?:\d+(?:[.,–-]\d+)*|(?:час|дн|день|сут|ноч|минут)[а-яё]*|ч|мин|недел[а-яё]*|[а-яё]*дневн[а-яё]*|групп[аеуы]|чел|человек[а]?|на|в|с|до|из|для|и|а|или|но|and|or|but)(?![а-яёa-z\d])/i;
/** Где кончается то, что относится к сумме справа. */
const END = /^\s*(?:«?$|[,;.!?)»|]|(?:и|а|или|но|and|or|but)\s)/i;
/** Пояснение после единицы: «(6 часов)», «(группа до 8 чел.)». */
const ASIDE = /^\s*[—–:(]\s*([^,;.!?|]*)/;
/** Сумма в рублях. Другая валюта — не цена из каталога, даже если число то же. */
const RUBLES = /^(\d[\d\s]*)(?:[.,]0+)?\s*(?:₽|руб(?:л[а-яё]*)?(?![а-яё])\.?)/i;
/** «15 тысяч», «12,5 тыс. ₽», «9 000» — сумма без знака рубля сразу за числом. */
const THOUSANDS = /^(\d{1,3}(?:[.,]\d)?)\s*тыс(?:яч[а-яё]*|\.)?(?![а-яё])(?:\s*(?:₽|руб(?:л[а-яё]*)?(?![а-яё])\.?))?/i;
const PLAIN = /^(?:\d{1,3}(?:\s\d{3})+|\d{3,})(?!\d)/;

/** Сумма, с которой начинается текст: сколько это и сколько знаков она занимает. */
export function sumAtStart(text: string): { amount: number; length: number } | null {
  const thousands = THOUSANDS.exec(text);
  if (thousands) return { amount: Math.round(Number(thousands[1]!.replace(',', '.')) * 1000), length: thousands[0].length };
  const sum = RUBLES.exec(text) ?? PLAIN.exec(text);
  return sum ? { amount: Number((sum[1] ?? sum[0]).replace(/\D/g, '')), length: sum[0].length } : null;
}

function unitAt(text: string): { said: Said; length: number } | null {
  for (const [said, re] of UNITS) {
    const m = re.exec(text);
    if (m) return { said, length: m[0].length };
  }
  return null;
}

/**
 * Единицы, названные в тексте; есть незнакомое слово — null. Другая сумма со
 * своей единицей к этой не относится, и счёт единиц начинается заново.
 */
function unitsIn(text: string): Said[] | null {
  let rest = text;
  let said: Said[] = [];
  while (rest) {
    const sum = sumAtStart(rest);
    // «Группа 100 человек», «2026» — число, а не другая сумма.
    if (sum && (!PLAIN.test(rest) || RUBLES.test(rest) || /^\s*(?:\/|(?:за|с|на)\s)/i.test(rest.slice(sum.length)))) {
      const tail = rest.slice(sum.length);
      const gap = FILLER.exec(tail)?.[0].length ?? 0;
      rest = tail.slice(gap + (unitAt(tail.slice(gap))?.length ?? 0));
      said = [];
      continue;
    }
    const unit = unitAt(rest);
    // Оценка «при полной группе» начинается этими словами: единица до них — о цене за группу.
    if (unit) said = unit.said === 'full' ? ['full'] : [...said, unit.said];
    const step = unit?.length ?? (FILLER.exec(rest) ?? PRICE_WORD.exec(rest) ?? NEUTRAL.exec(rest))?.[0].length;
    if (!step) return null;
    rest = rest.slice(step);
  }
  return said;
}

/** Справа от суммы: единица и конец фразы либо короткое пояснение. */
function unitsAfter(text: string): Said[] | null {
  const said: Said[] = [];
  let rest = text;
  for (let i = 0; i < 2; i++) {
    const lead = /^\s*(?:[(—–-]\s*)?/.exec(rest)![0].length;
    const unit = unitAt(rest.slice(lead));
    // «…за группу (при полной группе ≈ 7 000 ₽/чел.)»: слова в скобке — о следующей сумме.
    if (!unit || /^\s*(?:[≈~]|около|примерно|от)?\s*\d/.test(rest.slice(lead + unit.length))) break;
    said.push(unit.said);
    rest = rest.slice(lead + unit.length);
  }
  if (END.test(rest)) return said;
  const aside = ASIDE.exec(rest);
  return aside && unitsIn(aside[1]!)?.length === 0 ? said : null;
}

/**
 * Верна ли сумма, которая начинается в `text` на месте `start`, как цена этого
 * тура. К ней относится текст от `from` (конец названия тура или начало
 * предложения) до `to` (следующее название).
 */
export function tourPriceBacks(price: TourPrice | null, text: string, start: number, from: number, to: number): boolean {
  if (!price) return false;
  const sum = sumAtStart(text.slice(start));
  if (!sum) return false;
  const { amount } = sum;
  const before = unitsIn(text.slice(from, start));
  const after = unitsAfter(text.slice(start + sum.length, to));
  if (!before || !after) return false;
  const units = new Set([...before, ...after]);
  const only = (...want: Said[]): boolean => units.size === want.length && want.every((u) => units.has(u));

  if (amount === price.each && units.has('full')) return only('full', 'person');
  if (amount !== price.amount) return false;
  switch (price.unit) {
    case 'per_person': return only('person');
    case 'per_tour': return only('group');
    case 'per_day_per_person': return only('day') || only('day', 'person');
    default: return only('not_recorded');
  }
}
