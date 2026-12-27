/**
 * Длина маршрута по его официальному паспорту — и сходится ли с ней карточка
 * (слово владельца 28.12 «проверим все паспорта и маршруты в таком случае»).
 *
 * Число без стороны опасно: «14 км» к озеру Тополовому читались как вся дорога,
 * а это путь туда. Паспорт говорит о стороне двумя способами: словами в строке
 * длины («8 км (в одну сторону)», «26 км (13 км в одну сторону)») или сноской
 * бланка парка «Вулканы Камчатки» — у радиального маршрута обратный путь в
 * километраж не входит.
 *
 * Чистая логика: текст паспорта внутрь, приговор наружу. Чего в тексте нет, то
 * null, а не догадка (§4.0). Правку данных решает человек.
 */

export interface PassportLength {
  /** Строка длины из паспорта, как она там написана; строки нет — null. */
  raw: string | null;
  /** Путь только туда, км (диапазон — обе границы). Паспорт не говорит — []. */
  oneWayKm: number[];
  /** Вся дорога, км. Паспорт не говорит — []. */
  totalKm: number[];
  /** Число есть, а сторону паспорт не называет (линейный, кольцевой). */
  plainKm: number[];
  /** Откуда известна сторона: строка длины, сноска бланка, ниоткуда. */
  sideFrom: 'row' | 'footnote' | null;
  /** В строке длины названы обе стороны, и какое число чьё, она не говорит. */
  sideUnclear: boolean;
}

export type LengthVerdict =
  /** Число сошлось, и сторона, если она есть в паспорте, на карточке названа. */
  | 'ok'
  /** На карточке путь туда, а сторона не названа: читается как вся дорога. */
  | 'side_missing'
  /** Пометка стороны на карточке спорит с паспортом. */
  | 'side_wrong'
  /** Числа паспорта и карточки разные. */
  | 'length_differs'
  /** У карточки длины нет, а в паспорте есть. */
  | 'card_empty'
  /** Паспорт называет обе стороны разом: какое число чьё, решает человек. */
  | 'side_unclear'
  /** Длину в тексте паспорта прочитать не удалось: судить нечем. */
  | 'unreadable';

export const LENGTH_VERDICTS: readonly LengthVerdict[] = [
  'ok', 'side_missing', 'side_wrong', 'length_differs', 'card_empty', 'side_unclear', 'unreadable',
];

const NUM = String.raw`\d+(?:[.,]\d+)?`;
const FOOTNOTE = /обратный\s+путь\s+в\s+километраж\s+не\s+входит/i;
/** Допуск сверки 20.11 (#3568): 8 % или 300 метров. */
const TOLERANCE_SHARE = 0.08;
const TOLERANCE_KM = 0.3;

function toKm(value: string, unit: string): number {
  const n = Number(value.replace(',', '.'));
  return unit === 'км' ? n : n / 1000;
}

/** Все длины куска: «8 - 14 км», «от 5 до 12 км», «26 км», «50 метров», «1000 м». */
function kmIn(text: string): number[] {
  const out: number[] = [];
  const re = new RegExp(`(${NUM})(?:\\s*(?:[-–—]|до)\\s*(${NUM}))?\\s*(км|метр[а-яё]*|м(?![а-яё]))`, 'giu');
  for (const m of text.matchAll(re)) {
    const unit = m[3].toLowerCase() === 'км' ? 'км' : 'м';
    out.push(toKm(m[1], unit));
    if (m[2]) out.push(toKm(m[2], unit));
  }
  return out.filter((n) => n > 0);
}

function lengthRow(markdown: string): string | null {
  for (const line of markdown.split('\n')) {
    const m = line.match(/прот[яе]ж[её]нность[^|:]*маршрут[а-яё]*[^|:]*[|:](.*)/iu);
    if (!m) continue;
    const raw = m[1].replace(/[|*]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (raw) return raw;
  }
  return null;
}

function isRadial(markdown: string): boolean {
  return markdown.split('\n').some((l) =>
    /(тип|характер)\s+маршрута/iu.test(l) && /радиальн/iu.test(l) && !/кольцев|линейн/iu.test(l));
}

export function readPassportLength(markdown: string): PassportLength {
  const raw = lengthRow(markdown);
  const none: PassportLength = { raw, oneWayKm: [], totalKm: [], plainKm: [], sideFrom: null, sideUnclear: false };
  if (raw === null) return none;

  // «26 км (13 км в одну сторону)» — полный путь и путь туда рядом.
  const both = raw.match(new RegExp(`^(.*?)\\(([^)]*${NUM}[^)]*)в\\s+одну\\s+сторону`, 'iu'));
  if (both) return { ...none, totalKm: kmIn(both[1]), oneWayKm: kmIn(both[2]), sideFrom: 'row' };

  const km = kmIn(raw);
  const oneWay = /в\s+одну\s+сторону/iu.test(raw);
  const round = /в\s+(обе|две)\s+стороны/iu.test(raw);
  // Обе стороны разом без скобок — какое число чьё, строка не говорит.
  if (oneWay && round) return { ...none, plainKm: km, sideUnclear: true };
  if (oneWay) return { ...none, oneWayKm: km, sideFrom: 'row' };
  if (round) return { ...none, totalKm: km, sideFrom: 'row' };
  if (isRadial(markdown) && FOOTNOTE.test(markdown)) return { ...none, oneWayKm: km, sideFrom: 'footnote' };
  return { ...none, plainKm: km };
}

function near(a: number, list: number[]): boolean {
  return list.some((b) => Math.abs(a - b) <= Math.max(TOLERANCE_KM, b * TOLERANCE_SHARE));
}

/** Приговор карточке: `km` и `note` — `distance_km` и `distance_note`. */
export function judgeCardLength(p: PassportLength, km: number | null, note: string | null): LengthVerdict {
  if (p.oneWayKm.length + p.totalKm.length + p.plainKm.length === 0) return 'unreadable';
  if (km === null || !(km > 0)) return 'card_empty';
  if (p.sideUnclear) return 'side_unclear';
  const saysOneWay = /в\s+одну\s+сторону/iu.test(note ?? '');
  const saysRound = /в\s+обе\s+стороны/iu.test(note ?? '');
  if (near(km, p.oneWayKm)) {
    if (saysOneWay) return 'ok';
    return saysRound ? 'side_wrong' : 'side_missing';
  }
  if (near(km, p.totalKm) || near(km, p.oneWayKm.map((n) => n * 2))) return saysOneWay ? 'side_wrong' : 'ok';
  if (near(km, p.plainKm)) return 'ok';
  return 'length_differs';
}

/** Строки паспорта для сверки глазами: как написано, без толкования. */
export interface PassportFacts {
  type: string | null;
  season: string | null;
  time: string | null;
  mode: string | null;
}

const FACT_MAX = 200;

/** Первая строка с этим заголовком: бланк-таблица или «Заголовок: значение». */
function factRow(markdown: string, head: RegExp): string | null {
  for (const line of markdown.split('\n')) {
    const m = head.exec(line);
    if (!m) continue;
    const value = line.slice(m.index + m[0].length).replace(/\^\{\d+\}/g, ' ').replace(/[|*:]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (value) return value.slice(0, FACT_MAX);
  }
  return null;
}

export function readPassportFacts(markdown: string): PassportFacts {
  return {
    type: factRow(markdown, /(тип|характер)\s+маршрута/iu),
    season: factRow(markdown, /сезонность|[а-яёa-z]{2,3}шрут\s+(?:действует|функционирует)|время\s+года/iu),
    time: factRow(markdown, /предполагаемое\s+время(\s+прохождения\s+маршрута)?|продолжительность(\s+(маршрута|экскурсии))?/iu),
    mode: factRow(markdown, /способ\s+передвижения(\s+(на|по)\s+маршрут[а-яё]*)?/iu),
  };
}
