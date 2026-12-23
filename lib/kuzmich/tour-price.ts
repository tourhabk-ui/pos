/**
 * Подтверждает ли цена тура из каталога сумму, названную в ответе (ревью
 * безопасности #4531).
 *
 * Одного числа мало: «56 000 ₽ за группу» в каталоге подтверждало «56 000 ₽ с
 * человека» в ответе, а совпавшая по числу цена трансфера — цену тура. Список
 * запрещённых слов обходится следующим словом, поэтому правило обратное:
 * сумма верна, только если всё вокруг неё известно. Слева — слова цены,
 * справа — единица и конец фразы. Незнакомое слово рядом — «не подтверждаю».
 * Описание тура между его названием и ценой («…» на вездеходе, 9 000 ₽) — не
 * помеха; во фразе без названия известным обязано быть каждое слово, иначе
 * «Трансфер, 9 000 ₽ за человека» ушёл бы за цену тура строкой выше.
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
const FILLER = /^[\s—–:≈~•*»(-]+/;
/** Где кончается то, что относится к сумме справа. Тире и скобка — только у названного тура. */
const END = /^\s*(?:$|[—–:]?\s*«?$|\(\s*\d|[,;.!?)»|]|(?:и|а|или|но|and|or|but)\s)/i;
const END_NAMED = /^\s*[—–(:]/;
/** Где начинается то, что относится к сумме слева, если тур уже назван. */
const START = /[,;|]|[.!?]\s|\s(?:и|а|или|но|and|or|but)(?=\s)/gi;

function unitAt(text: string): { said: Said; length: number } | null {
  for (const [said, re] of UNITS) {
    const m = re.exec(text);
    if (m) return { said, length: m[0].length };
  }
  return null;
}

/** Слова слева от суммы; среди них незнакомое — null. */
function unitsBefore(text: string, named: boolean): Said[] | null {
  let rest = named ? text.split(START).pop()! : text;
  const said: Said[] = [];
  while (rest) {
    const unit = unitAt(rest);
    if (unit) said.push(unit.said);
    const step = unit?.length ?? (FILLER.exec(rest) ?? PRICE_WORD.exec(rest))?.[0].length;
    if (!step) return null;
    rest = rest.slice(step);
  }
  return said;
}

/** Слова справа от суммы: единица и конец фразы; иначе — null. */
function unitsAfter(text: string, named: boolean): Said[] | null {
  const said: Said[] = [];
  let rest = text;
  for (let i = 0; i < 2; i++) {
    const lead = /^\s*(?:[(—–-]\s*)?/.exec(rest)![0].length;
    const unit = unitAt(rest.slice(lead));
    if (!unit) break;
    said.push(unit.said);
    rest = rest.slice(lead + unit.length);
  }
  return END.test(rest) || (named && said.length > 0 && END_NAMED.test(rest)) ? said : null;
}

/** Сумма в рублях. Другая валюта — не цена из каталога, даже если число то же. */
const RUBLES = /^(\d[\d\s]*)(?:[.,]0+)?\s*(?:₽|руб(?:л[а-яё]*)?(?![а-яё])\.?)/i;

/**
 * Что вокруг суммы относится к ней: текст между `from` и `to`. `named` — тур
 * назван слева от суммы в том же предложении, и `from` — конец его названия.
 */
export interface SumPlace { start: number; from: number; to: number; named: boolean }

/** Верна ли сумма, которая начинается в `text` на месте `start`, как цена этого тура. */
export function tourPriceBacks(price: TourPrice | null, text: string, { start, from, to, named }: SumPlace): boolean {
  if (!price) return false;
  const sum = RUBLES.exec(text.slice(start));
  if (!sum) return false;
  const amount = Number(sum[1]!.replace(/\D/g, ''));
  const before = unitsBefore(text.slice(from, start), named);
  const after = unitsAfter(text.slice(start + sum[0].length, to), named);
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
