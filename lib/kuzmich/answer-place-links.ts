/**
 * Места, названные в ответе Кузьмича на сайте, — ссылками на их страницы
 * (замечание владельца 22.12: «и он не дает ссылки для перехода на то что
 * предлагает», слово 23.12 «исправь ответы Кузьмича целиком»).
 *
 * Берутся только места, которые Ведар сам положил в данные этого хода
 * (lib/kuzmich/place-knowledge): имя и страница уже известны, и угадывать, о
 * каком «Снежном» речь, не нужно. Название узнаётся в косвенном падеже и без
 * общего слова: «к Малкинским источникам» — «Малкинские горячие источники».
 *
 * Не ссылка: место внутри уже поставленной ссылки, внутри названия в кавычках
 * (это тур, а не место) и место, адрес которого в ответе уже стоит.
 *
 * Чистый модуль. Сторож: tests/unit/answer-place-links.test.ts.
 */
import { stemRu } from '@/lib/search/query-words';

export interface LinkedPlace {
  name: string;
  /** Страница места: полный адрес или путь `/places/…`. */
  url: string;
}

interface Token { text: string; start: number; end: number }

const tokensOf = (text: string): Token[] =>
  [...text.matchAll(/[\p{L}\d]+/gu)].map((m) => ({ text: m[0].toLowerCase().replace(/ё/g, 'е'), start: m.index ?? 0, end: (m.index ?? 0) + m[0].length }));

/** Слово, без которого место называют так же: «Малкинские (горячие) источники». */
const OPTIONAL = /^(?:горяч|термальн|минеральн|природн)/;

/** Одно слово в разных падежах: основы равны или отличаются последней буквой. */
function sameWord(a: string, b: string): boolean {
  if (a === b) return true;
  if (/\d/.test(a) || /\d/.test(b)) return false;
  const [x, y] = [stemRu(a), stemRu(b)];
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  return short.length >= 4 && long.startsWith(short) && long.length - short.length <= 1;
}

/** Уточнение, которым различают тёзок, — в любом падеже: «Большие», «на Верхнем». */
const QUALIFIER =
  /^(?:больш|мал|верхн|нижн|средн|нов|стар|дальн|ближн|северн|южн|западн|восточн|перв|втор)(?:ый|ий|ой|ая|яя|ое|ее|ые|ие|ых|их|ым|им|ом|ем|ую|юю|ою|ею|ого|его|ому|ему|ыми|ими)$/iu;

/**
 * Имя продолжает более длинное: «Верхне-Паратунские», «Большие Банные»,
 * «Большие термальные „Банные“». Это другое место, и ссылка на короткое увела
 * бы не туда. Кавычки, разметка и общее слово уточнения не прячут.
 */
function insideLongerName(line: string, start: number, end: number): boolean {
  if (/^-[\p{L}\d]/u.test(line.slice(end))) return true;
  for (let before = line.slice(0, start); ;) {
    if (/[\p{L}\d]-$/u.test(before)) return true;
    const word = /(\p{L}+)[\s«»„“”"*_]+$/u.exec(before);
    if (!word) return false;
    before = before.slice(0, word.index);
    if (OPTIONAL.test(word[1].toLowerCase())) continue;
    // «В среднем» — «примерно»; с заглавной, «в Среднем», — уже имя.
    return QUALIFIER.test(word[1]) && !(word[1] === 'среднем' && /(?:^|[^\p{L}])в\s+$/iu.test(before));
  }
}

/**
 * Имя из одного слова бывает и обычным словом: «снежный наст». Нужна
 * заглавная, а в начале предложения заглавная ничего не значит — там имя
 * узнаётся по кавычке перед ним или по тире, двоеточию, скобке после него:
 * «Снежный — водопад», но не «Снежный покров держится».
 */
function namesOnePlaceWord(line: string, start: number, end: number): boolean {
  if (!/^\p{Lu}/u.test(line.slice(start))) return false;
  const before = line.slice(0, start);
  if (before.endsWith('«') || !/(?:^|[.!?…])[^\p{L}]*$/u.test(before)) return true;
  return /^\**\s*(?:[—–:(]|-\s|$)/u.test(line.slice(end));
}

/** Где место названо в строке: его слова подряд, в любом порядке. */
function placeSpan(line: string, tokens: readonly Token[], name: string): { start: number; end: number } | null {
  const own = tokensOf(name.replace(/\([^)]*\)/g, ' ')).map((t) => t.text);
  const needed = own.filter((w) => !OPTIONAL.test(w));
  if (needed.length === 0) return null;
  for (let i = 0; i < tokens.length; i++) {
    const left = [...needed];
    let last = i;
    for (let j = i; j < tokens.length && left.length > 0; j++) {
      // Слова одного имени стоят рядом: знак препинания между ними — уже другое.
      if (j > i && /[^\s-]/.test(line.slice(tokens[j - 1].end, tokens[j].start))) break;
      const at = left.findIndex((w) => sameWord(w, tokens[j].text));
      if (at >= 0) { left.splice(at, 1); last = j; continue; }
      if (j === i || !OPTIONAL.test(tokens[j].text)) break;
    }
    if (left.length > 0) continue;
    const { start } = tokens[i];
    const { end } = tokens[last];
    if (insideLongerName(line, start, end)) continue;
    if (needed.length === 1 && !namesOnePlaceWord(line, start, end)) continue;
    return { start, end };
  }
  return null;
}

/** Участки строки, куда ссылку не ставим: ссылки, адреса и чужие названия в кавычках. */
function closedSpans(line: string, name: string): Array<{ start: number; end: number }> {
  const closed = [...line.matchAll(/\[[^\]\n]*\]\([^)\s]*\)|https?:\/\/\S+/g)].map((m) => ({ start: m.index ?? 0, end: (m.index ?? 0) + m[0].length }));
  for (const m of line.matchAll(/«([^»\n]*)»/g)) {
    const whole = placeSpan(m[1], tokensOf(m[1]), name);
    const inner = tokensOf(m[1]);
    const isPlace = whole !== null && whole.start === inner[0]?.start && whole.end === inner[inner.length - 1]?.end;
    if (!isPlace) closed.push({ start: m.index ?? 0, end: (m.index ?? 0) + m[0].length });
  }
  return closed;
}

const pathOf = (url: string): string | null => /(\/places\/[^\s?#)]+)$/.exec(url)?.[1] ?? null;

/** Первое упоминание каждого места — ссылкой «[текст](/places/…)». Слова ответа не меняются. */
export function linkNamedPlaces(answer: string, places: readonly LinkedPlace[]): string {
  const lines = answer.split('\n');
  // Длинные имена раньше: «Верхне-Паратунские источники» не отдают ссылку «Паратунским».
  const byLength = [...places].sort((a, b) => b.name.length - a.name.length);
  for (const place of byLength) {
    const path = pathOf(place.url);
    if (!path || lines.some((l) => l.includes(path))) continue;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const closed = closedSpans(line, place.name);
      const open = tokensOf(line).filter((t) => !closed.some((c) => t.start < c.end && t.end > c.start));
      const at = placeSpan(line, open, place.name);
      if (!at) continue;
      lines[i] = `${line.slice(0, at.start)}[${line.slice(at.start, at.end)}](${path})${line.slice(at.end)}`;
      break;
    }
  }
  return lines.join('\n');
}
