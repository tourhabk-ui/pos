/**
 * Первый экран страницы компании /operators/[slug] — три плитки из данных
 * (задание Фло 05.12, макет лендинга гида без своего сайта, слово владельца
 * 04.12 «Да, передавай Фло»): сколько туров, цена «от», сезон.
 *
 * Шаблон общий для любой компании, поэтому всё считается из её туров, а не
 * пишется под образец: ни «14 туров», ни «от 13 000 ₽», ни «июль–сентябрь»
 * здесь нет. Чего нельзя сказать по данным — плитки нет (§4.0): цена без
 * одной единицы, сезон без записанных дат.
 *
 * Размер группы и число людей сюда не входят и входить не должны (правило
 * владельца, то же, что на карточке тура): плитка «4 чел. в машине» из
 * первого макета заменена сезоном.
 */
import { plural } from '@/lib/home/data-freshness';
import { priceUnitLabel } from '@/lib/tours/labels';

export interface LandingTourFacts {
  base_price: string | null;
  price_unit: string | null;
  season_start: string | null;
  season_end: string | null;
}

export interface LandingTile {
  value: string;
  caption: string;
}

const MONTHS = [
  'январь', 'февраль', 'март', 'апрель', 'май', 'июнь',
  'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь',
];

/** «ДД.ММ.ГГГГ» → [год, месяц 0–11, день]; иная форма — null. */
function parseRuDate(s: string | null): [number, number, number] | null {
  const m = (s ?? '').match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
  if (!m) return null;
  const month = Number(m[2]) - 1;
  if (month < 0 || month > 11) return null;
  return [Number(m[3]), month, Number(m[1])];
}

/** Сегодня по Камчатке числом ГГГГММДД — сезоны туров записаны камчатскими датами. */
export function kamchatkaDayKey(now: Date): number {
  const ymd = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kamchatka', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  return Number(ymd.replace(/-/g, ''));
}

/** Дата как число ГГГГММДД — для сравнения с сегодняшним днём. */
function dayKey(d: [number, number, number]): number {
  return d[0] * 10000 + (d[1] + 1) * 100 + d[2];
}

/**
 * Месяцы, которые захватывает сезон тура. Сезон с конца года на начало
 * следующего — через декабрь. Сезон, который кончился до `today`
 * (ГГГГММДД), не считается: его месяцы под словом «сезон» читались бы как
 * нынешние, а следующий сезон не записан (стандарт карточки тура,
 * «записанный сезон кончился»).
 */
function seasonMonths(start: string | null, end: string | null, today: number): Set<number> | null {
  const a = parseRuDate(start);
  const b = parseRuDate(end);
  if (!a || !b) return null;
  if (dayKey(b) < today) return null;
  // Конец раньше начала — span < 0, цикл не идёт, месяцев нет.
  const span = (b[0] - a[0]) * 12 + (b[1] - a[1]);
  const out = new Set<number>();
  for (let i = 0; i <= Math.min(span, 11); i += 1) out.add((a[1] + i) % 12);
  return out;
}

/**
 * Сезон туров компании словами: «июль–сентябрь», «декабрь–март»,
 * «июнь–август, декабрь–февраль», «круглый год». Ни у одного тура дат
 * сезона нет или все сезоны прошли — null: плитки нет, сезон не выдумывается.
 */
export function landingSeasonText(tours: readonly LandingTourFacts[], today: number): string | null {
  const months = new Set<number>();
  for (const t of tours) {
    const m = seasonMonths(t.season_start, t.season_end, today);
    if (m) m.forEach((x) => months.add(x));
  }
  if (months.size === 0) return null;
  if (months.size === 12) return 'круглый год';
  // Отрезки по кругу года. Начало отрезка — месяц, перед которым пусто:
  // так «декабрь–март» остаётся одним отрезком, а не «январь–март, декабрь».
  const runs: string[] = [];
  for (let m = 0; m < 12; m += 1) {
    if (!months.has(m) || months.has((m + 11) % 12)) continue;
    let last = m;
    while (months.has((last + 1) % 12)) last = (last + 1) % 12;
    runs.push(last === m ? MONTHS[m] : `${MONTHS[m]}–${MONTHS[last]}`);
  }
  return runs.join(', ');
}

/**
 * Цена «от» по турам компании. Сравнивается только цена в одной единице:
 * «за человека», если такие туры есть, иначе — если у всех туров с ценой
 * единица одна. Разные единицы без цены за человека — null: «от 5 000 ₽»
 * рядом с ценой за группу сравнивало бы несравнимое. «от» — когда цены
 * различаются или когда у части туров цена неизвестна или в другой единице:
 * тогда число — цена одних туров, а не всей компании.
 */
export function landingPriceFrom(tours: readonly LandingTourFacts[]): LandingTile | null {
  const priced = tours
    .map((t) => ({ price: t.base_price === null ? NaN : Number.parseFloat(t.base_price), unit: priceUnitLabel(t.price_unit) }))
    .filter((t) => Number.isFinite(t.price) && t.price > 0);
  if (priced.length === 0) return null;
  const perPerson = priceUnitLabel('per_person');
  let group = priced.filter((t) => t.unit === perPerson);
  if (group.length === 0) {
    const units = new Set(priced.map((t) => t.unit));
    if (units.size !== 1) return null;
    group = priced;
  }
  const prices = group.map((t) => Math.round(t.price));
  const min = Math.min(...prices);
  const several = new Set(prices).size > 1 || group.length < tours.length;
  return { value: `${several ? 'от ' : ''}${min.toLocaleString('ru-RU')} ₽`, caption: group[0].unit };
}

/** Три плитки первого экрана; плитка, которую нельзя сказать по данным, пропускается. */
export function landingHeroTiles(tours: readonly LandingTourFacts[], today: number): LandingTile[] {
  const tiles: LandingTile[] = [];
  if (tours.length > 0) {
    tiles.push({ value: String(tours.length), caption: plural(tours.length, 'тур', 'тура', 'туров') });
  }
  const price = landingPriceFrom(tours);
  if (price) tiles.push(price);
  const season = landingSeasonText(tours, today);
  if (season) tiles.push({ value: season, caption: 'сезон' });
  return tiles;
}

/**
 * Фраза о числе людей: «до 4 человек», «по четыре человека в машине»,
 * «по четыре в машине», «группы не больше четырёх», «в лодке до 10 человек».
 * Размер группы в браузер не отдаётся (правило владельца, то же, что на
 * карточке тура), а в описаниях компаний он записан словами гида.
 */
// Числительные целыми словами: основа вроде «сем» ловила бы «семейного
// туриста». После числа — не буква: в шаблоне «группа до …» число стоит
// последним, и «двум» иначе находилось бы внутри «двумя».
const NUM = '(?:\\d+|один|одного|одному|одной|двое|двоих|два|двух|двум|трое|троих|три|тр[её]х|тр[её]м|четверо|четверых|четыре|четыр[её]х|четыр[её]м|пятеро|пятерых|пять|пяти|шестеро|шестерых|шесть|шести|семеро|семерых|семь|семи|восемь|восьми|девять|девяти|десять|десяти)(?![а-яё])';
// Кто считается: «человек», «участников», «туристов», «гостей» — формы
// счёта, а не основа: «гостевой дом» и «туристический маршрут» не размер группы.
const WHO = '(?:человек[а]?|чел\\.|участник(?:а|ов)?|турист(?:а|ов)?|гост(?:ь|я|ей))(?![а-яё])';
const PEOPLE_COUNT = new RegExp(
  [
    `(?:^|[^а-яё\\d])${NUM}\\s+${WHO}`,
    // «от» не входит: «группа от 3 дней» — длительность, а не люди.
    `групп[а-яё]*\\s+(?:до|не\\s+больше|не\\s+более|максимум)\\s+${NUM}`,
    `по\\s+${NUM}\\s+в\\s+(?:машин|лодк|автомобил)`,
    `размер[а-яё]*\\s+групп`,
  ].join('|'),
  'i',
);

/** Предложения текста без тех, где назван размер группы; убранные — отдельно, для отчёта. */
export function dropPeopleCount(text: string): { text: string; dropped: string[] } {
  const sentences = text.match(/[^.!?…]+(?:[.!?…]+|$)\s*/g) ?? [text];
  const kept: string[] = [];
  const dropped: string[] = [];
  for (const s of sentences) (PEOPLE_COUNT.test(s) ? dropped : kept).push(s);
  return { text: kept.join('').trim(), dropped: dropped.map((s) => s.trim()) };
}

/**
 * Одна строка первого экрана и текст «О …» под ним. В строку идёт только
 * короткое описание: длинное в герое закрывало кнопку на телефоне. Короткого
 * нет — строки нет; длинное не режется в строку, чтобы не оборвать его на
 * полуслове. Совпадающие тексты не повторяются. Предложения с размером
 * группы не показываются ни в строке, ни ниже; текст в базе не меняется.
 */
export function landingHeroLine(
  short: string | null,
  long: string | null,
): { line: string | null; about: string | null } {
  const line = dropPeopleCount((short ?? '').trim()).text || null;
  const about = dropPeopleCount((long ?? '').trim()).text || null;
  return { line, about: about && about !== line ? about : null };
}

/** Кто отвечает на заявку — словами страницы. Гид — «гид», остальные — «оператор». */
export function landingWho(category: string | null): { nom: string; dat: string; aboutTitle: string } {
  return category === 'guide'
    ? { nom: 'гид', dat: 'гиду', aboutTitle: 'О гиде' }
    : { nom: 'оператор', dat: 'оператору', aboutTitle: 'О компании' };
}
