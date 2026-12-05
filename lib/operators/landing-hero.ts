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

/** Месяцы, которые захватывает сезон тура. Сезон с конца года на начало следующего — через декабрь. */
function seasonMonths(start: string | null, end: string | null): Set<number> | null {
  const a = parseRuDate(start);
  const b = parseRuDate(end);
  if (!a || !b) return null;
  // Конец раньше начала — span < 0, цикл не идёт, месяцев нет.
  const span = (b[0] - a[0]) * 12 + (b[1] - a[1]);
  const out = new Set<number>();
  for (let i = 0; i <= Math.min(span, 11); i += 1) out.add((a[1] + i) % 12);
  return out;
}

/**
 * Сезон туров компании словами: «июль–сентябрь», «декабрь–март»,
 * «июнь–август, декабрь–февраль», «круглый год». Ни у одного тура дат
 * сезона нет — null: плитки нет, сезон не выдумывается.
 */
export function landingSeasonText(tours: readonly LandingTourFacts[]): string | null {
  const months = new Set<number>();
  for (const t of tours) {
    const m = seasonMonths(t.season_start, t.season_end);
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
 * рядом с ценой за группу сравнивало бы несравнимое. «от» — только когда
 * цен несколько и они различаются.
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
  const several = new Set(prices).size > 1;
  return { value: `${several ? 'от ' : ''}${min.toLocaleString('ru-RU')} ₽`, caption: group[0].unit };
}

/** Три плитки первого экрана; плитка, которую нельзя сказать по данным, пропускается. */
export function landingHeroTiles(tours: readonly LandingTourFacts[]): LandingTile[] {
  const tiles: LandingTile[] = [];
  if (tours.length > 0) {
    tiles.push({ value: String(tours.length), caption: plural(tours.length, 'тур', 'тура', 'туров') });
  }
  const price = landingPriceFrom(tours);
  if (price) tiles.push(price);
  const season = landingSeasonText(tours);
  if (season) tiles.push({ value: season, caption: 'сезон' });
  return tiles;
}

/**
 * Одна строка первого экрана и текст «О …» под ним. В строку идёт только
 * короткое описание: длинное в герое закрывало кнопку на телефоне. Короткого
 * нет — строки нет; длинное не режется в строку, чтобы не оборвать его на
 * полуслове. Совпадающие тексты не повторяются.
 */
export function landingHeroLine(
  short: string | null,
  long: string | null,
): { line: string | null; about: string | null } {
  const line = (short ?? '').trim() || null;
  const about = (long ?? '').trim() || null;
  return { line, about: about && about !== line ? about : null };
}

/** Кто отвечает на заявку — словами страницы. Гид — «гид», остальные — «оператор». */
export function landingWho(category: string | null): { nom: string; dat: string; aboutTitle: string } {
  return category === 'guide'
    ? { nom: 'гид', dat: 'гиду', aboutTitle: 'О гиде' }
    : { nom: 'оператор', dat: 'оператору', aboutTitle: 'О компании' };
}
