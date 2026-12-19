/**
 * Экскурсии Tripster на странице места /places/[slug] — отбор по названию.
 *
 * Одобрено владельцем 18.12.2026 («Да, одобряю такой блок Tripster на
 * страницах мест») по макету Эскиза /workspace/tripster-mock-1812.
 *
 * Правило макета: в блок попадают только экскурсии, в названии которых
 * названо это место. Теги Tripster для отбора не годятся: у «Халактырского
 * экспресса» стоит тег «Никольская сопка».
 *
 * Как сверяется название. Слова места и слова названия приводятся к основе
 * (падежные окончания отбрасываются), поэтому «Вулкан Авачинский» находит
 * «к Авачинскому вулкану» и «Авачинского вулкана». Все слова места должны
 * стоять в названии рядом (окно не шире числа слов места плюс одно слово).
 * Родовые слова («горячие», «термальные» у источников) не обязательны:
 * Tripster пишет «Малкинские термальные источники», а место — «Малкинские
 * горячие источники».
 *
 * Порядок — порядок каталога Tripster, как на макете Эскиза для Авачинского.
 */


export interface TripsterDates {
  firstDate: string;
  lastDate: string;
}

export interface PlaceTripsterItem {
  id: number;
  title: string;
  durationHours: number | null;
  priceText: string | null;
  rating: number | null;
  reviewCount: number | null;
  url: string;
  /** Безопасный HTTPS URL превью-фото экскурсии; нет — null. */
  photoUrl?: string | null;
  /** Даты выездов из расписания Tripster; нет — null, строка дат не пишется. */
  dates?: TripsterDates | null;
}

export interface PlaceTripsterBlockData {
  items: PlaceTripsterItem[];
  /** «Реклама. <ad_info.about>. erid: <ad_info.erir_token>» из ответа партнёрского API. */
  disclosure: string;
}

const GENERIC = new Set(['горяч', 'термальн']);

const ADJ_SUFFIXES = [
  'ского', 'скими', 'ская', 'ский', 'ское', 'ские', 'ским', 'ском', 'ской', 'скую',
  'ого', 'ому', 'ыми', 'ими', 'ый', 'ий', 'ой', 'ая', 'яя', 'ое', 'ее', 'ые', 'ие',
  'ым', 'им', 'ом', 'ем', 'ых', 'их', 'ую', 'юю',
];
const NOUN_SUFFIXES = ['ами', 'ями', 'ов', 'ев', 'ей', 'ам', 'ям', 'ах', 'ях', 'ом', 'ем', 'ой', 'ы', 'и', 'а', 'я', 'у', 'ю', 'е', 'о'];

export function normalizeRu(s: string): string {
  return s.replace(/\u00a0/g, ' ').replace(/ё/g, 'е').replace(/Ё/g, 'Е').toLowerCase();
}

export function ruStem(word: string): string {
  const w = normalizeRu(word);
  for (const suf of ADJ_SUFFIXES) {
    if (w.endsWith(suf) && w.length - suf.length >= 4) return w.slice(0, -suf.length);
  }
  for (const suf of NOUN_SUFFIXES) {
    if (w.endsWith(suf) && w.length - suf.length >= 4) return w.slice(0, -suf.length);
  }
  return w;
}

function words(s: string): string[] {
  return normalizeRu(s).match(/[а-яa-z0-9]+/g) ?? [];
}

function stemMatches(titleStem: string, placeStem: string): boolean {
  if (titleStem === placeStem) return true;
  return placeStem.length >= 5 && titleStem.startsWith(placeStem);
}

/** Основы слов места, без скобок и хвоста после двоеточия, без союза «и». */
export function placeNameStems(placeName: string): string[] {
  const base = placeName.split(':')[0].replace(/\([^)]*\)/g, ' ');
  const all = words(base).filter(w => w !== 'и').map(ruStem);
  const required = all.filter(s => !GENERIC.has(s));
  return required.length > 0 ? required : all;
}

/** Название экскурсии называет это место. */
export function titleNamesPlace(title: string, placeName: string): boolean {
  const stems = placeNameStems(placeName);
  if (stems.length === 0) return false;
  const tw = words(title).map(ruStem);
  const positions: number[][] = stems.map(s => tw.flatMap((t, i) => (stemMatches(t, s) ? [i] : [])));
  if (positions.some(p => p.length === 0)) return false;
  if (stems.length === 1) return true;
  const window = stems.length + 1;
  // Есть ли набор вхождений, каждое слово места — своё слово названия, в окне шириной window.
  const pick = (k: number, used: number[]): boolean => {
    if (k === stems.length) {
      return Math.max(...used) - Math.min(...used) + 1 <= window;
    }
    return positions[k].some(i => !used.includes(i) && pick(k + 1, [...used, i]));
  };
  return pick(0, []);
}

function hasReviews(i: { reviewCount: number | null; rating: number | null }): boolean {
  return (i.reviewCount ?? 0) > 0 && (i.rating ?? 0) > 0;
}

/**
 * Обзорная экскурсия, где место — лишь одна из нескольких остановок:
 * маршрут «от … до …» («От Мишенной сопки до Тихого океана и Авачинского
 * вулкана») или перечисление через запятую («Скалы Три брата, бухты …»).
 * Такие остаются в списке, но идут после экскурсий именно к этому месту.
 */
export function isBroadSightseeingTitle(title: string): boolean {
  const t = normalizeRu(title);
  if (/(^|[\s:—-])от\s.+\sдо\s/.test(t)) return true;
  if (t.includes(',')) return true;
  return false;
}

export function selectTripsterForPlace<T extends PlaceTripsterItem>(items: T[], placeName: string): T[] {
  const matched = items.filter(i => titleNamesPlace(i.title, placeName));
  const specific = matched.filter(i => !isBroadSightseeingTitle(i.title));
  const broad = matched.filter(i => isBroadSightseeingTitle(i.title));
  return [...specific, ...broad];
}

/** «6 ч», «7,5 ч». */
export function durationLabel(hours: number | null): string | null {
  if (hours === null || !(hours > 0)) return null;
  const rounded = Math.round(hours * 10) / 10;
  return String(rounded).replace('.', ',') + ' ч';
}

/** Строка под названием: длительность · цена строкой Tripster · рейтинг только при отзывах. */
export function tripsterMetaLine(i: PlaceTripsterItem): string {
  const parts: string[] = [];
  const d = durationLabel(i.durationHours);
  if (d) parts.push(d);
  const price = i.priceText?.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
  if (price) parts.push(price);
  if (hasReviews(i)) {
    parts.push('★ ' + (i.rating as number).toFixed(2).replace('.', ',') + ' (' + i.reviewCount + ')');
  }
  return parts.join(' · ');
}

/** «Ещё N экскурсий к этому месту» с верным окончанием. */
export function moreExcursionsLabel(n: number): string {
  const m10 = n % 10;
  const m100 = n % 100;
  const word = m10 === 1 && m100 !== 11 ? 'экскурсия'
    : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? 'экскурсии'
    : 'экскурсий';
  return 'Ещё ' + n + ' ' + word + ' к этому месту';
}

const MONTHS_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];

function ruDay(iso: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return null;
  const month = MONTHS_GEN[Number(m[2]) - 1];
  if (!month) return null;
  return Number(m[3]) + ' ' + month + ' ' + m[1];
}

/** «Даты Tripster: 20 декабря 2026 — 16 июня 2027». Нет дат — null. */
export function tripsterDatesLine(d: TripsterDates | null | undefined): string | null {
  if (!d) return null;
  const a = ruDay(d.firstDate);
  const b = ruDay(d.lastDate);
  if (!a || !b) return null;
  return a === b ? 'Даты Tripster: ' + a : 'Даты Tripster: ' + a + ' — ' + b;
}
