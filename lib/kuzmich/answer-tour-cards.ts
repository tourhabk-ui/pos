/**
 * Карточки туров под ответом Кузьмича — ровно те туры, что названы в тексте
 * (тест планировщика владельца 21.11).
 *
 * Было: под планом «Горелый 15 000 ₽ и бухта Русская 20 000 ₽» стояли карточки
 * «Вулканы Камчатки (5 дней)» и два вертолёта — их подбирал отдельный поиск
 * по слову вопроса («вулканы»), а не текст ответа. Человек видел одно в
 * тексте и другое в карточках.
 *
 * Стало: туры узнаются в самом ответе — по названию (тем же узнаванием, что
 * эвал полноты списков, `namedTours`) и по номеру «ID70». Цена тур не
 * узнаёт: «15 000 ₽» в плане — не повод показать чужой тур за 15 000.
 * Порядок карточек — порядок упоминания в тексте. Названия в тексте
 * становятся ссылками «[название](/catalog/tours/slug)» на страницу тура.
 *
 * Чистые функции; база — у вызывающего (lib/ai/booking-intent findToursByIds).
 */
import { namedTours, normalizeText, type TourLine } from '@/lib/agents/eval/commercial-checks';

/** Больше карточек под одним ответом не ставим: это уже каталог. */
export const NAMED_TOUR_CARDS_MAX = 8;

export interface NamedTourRef {
  id: string;
  title: string;
  /**
   * Начало названия в кавычках, по которому тур узнан, — слова без регистра и
   * знаков. Ставится, только когда так начинается ровно один тур каталога.
   */
  shortTitle?: string;
}

/**
 * Как тур узнан в строке: 1 — название дословно, 2 — в кавычках (пересказ или
 * единственное начало названия), 3 — пункт с номером тура или пересказом,
 * 4 — сам номер «ID70», когда пункт уже назван именем другого тура.
 */
type MentionKind = 1 | 2 | 3 | 4;
interface Span {
  start: number;
  end: number;
  kind: MentionKind;
  /** Пункт узнан ТОЛЬКО по номеру тура: слов его названия в строке нет. */
  byId?: boolean;
}
export interface TourMention<T extends NamedTourRef = NamedTourRef> extends Span {
  tour: T;
  line: number;
}

/** Строчные и ё→е — длина строки не меняется, позиции совпадают с исходной. */
const fold = (s: string) => s.toLowerCase().replace(/ё/g, 'е');

const ID_RE = (id: string) => new RegExp(`(?<![\\p{L}\\d])ID\\s?${id}(?!\\d)`, 'u');

/** Основа слова — как у узнавания туров: 5 букв, число целиком. */
const stem = (w: string) => (/^\d+$/.test(w) ? w : w.slice(0, 5));
const STOP = new Set(['на', 'и', 'в', 'с', 'к', 'по', 'до', 'от', 'за', 'из', 'для', 'дня', 'дней', 'дн']);
const stems = (t: string) => normalizeText(t).split(' ').filter((w) => /^\d+$/.test(w) || (w.length >= 4 && !STOP.has(w))).map(stem);

/**
 * «Дикие термальные источники» — начало названия «Дикие термальные источники
 * на вездеходе Sever Truck» (ответ гостю 22.12): модель сократила название в
 * кавычках, и тур оставался без ссылки. От трёх слов: «Дачные источники» —
 * ещё и имя места, по двум словам тур не узнаётся.
 *
 * Только если тур один: «Вулканы Камчатки …» бывает на 4 и на 5 дней. Название
 * целиком — не начало другого: «Вулканы Камчатки» рядом с «Вулканы Камчатки и
 * океан» — это первый тур, а не второй (ревью #4531).
 */
const QUOTED = /«([^»\n]{3,200})»/g;
function tourByTitleStart(quote: string, universe: readonly TourLine[]): TourLine | null {
  if (stems(quote).length < 3) return null;
  const start = normalizeText(quote);
  const titles = universe.map((t) => ({ t, title: normalizeText(t.title) }));
  if (titles.some((x) => x.title === start)) return null;
  const hits = titles.filter((x) => x.title.startsWith(`${start} `));
  return hits.length === 1 ? hits[0].t : null;
}

/** Тело пункта: без маркера списка и «День N.», до первого « — », «(» или «:». */
function itemSpan(line: string): { start: number; end: number } | null {
  const lead = /^\s*(?:[-•–*]\s+)?(?:(?:День|Дни)\s+\d+(?:[–-]\d+)?\s*[.:—–-]\s*)?/u.exec(line);
  const start = lead ? lead[0].length : 0;
  const rest = line.slice(start);
  const cut = rest.search(/\s+[—–]\s+|\s*\(|:\s|,\s/);
  let end = start + (cut >= 0 ? cut : rest.length);
  while (end > start && /[\s.,;!?»"]/.test(line[end - 1])) end--;
  let s = start;
  while (s < end && /[«"\s]/.test(line[s])) s++;
  return end - s >= 3 ? { start: s, end } : null;
}

const LETTER = /[\p{L}\d]/u;

/** Все места строки, где тур назван, — по способам, от самого точного. */
function spansIn(line: string, tour: NamedTourRef): Span[][] {
  // 1. Название как есть (без регистра, ё = е) и целыми словами.
  const title = fold(tour.title.trim());
  const text = fold(line);
  const exact: Span[] = [];
  if (title.length >= 4) {
    for (let at = text.indexOf(title); at >= 0; at = text.indexOf(title, at + 1)) {
      const end = at + title.length;
      const whole = !(LETTER.test(title[0]) && LETTER.test(text[at - 1] ?? ''))
        && !(LETTER.test(title[title.length - 1]) && LETTER.test(text[end] ?? ''));
      if (whole) exact.push({ start: at, end, kind: 1 });
    }
  }
  const want = stems(tour.title);
  const covers = (part: string) => {
    if (want.length === 0) return false;
    const have = new Set(normalizeText(part).split(' ').filter(Boolean).map(stem));
    return want.filter((s) => have.has(s)).length / want.length > 0.8;
  };
  // 2. В кавычках «…» — пересказ названия или его единственное начало.
  const quoted = [...line.matchAll(QUOTED)]
    .filter((m) => covers(m[1]) || (tour.shortTitle && normalizeText(m[1]) === tour.shortTitle))
    .map((m): Span => ({ start: (m.index ?? 0) + 1, end: (m.index ?? 0) + 1 + m[1].length, kind: 2 }));
  // 3. Строка с номером тура или с пересказом названия — тело пункта.
  const id = ID_RE(tour.id).exec(line);
  const item = id || covers(line) ? itemSpan(line) : null;
  return [
    exact,
    quoted,
    item ? [{ ...item, kind: 3, byId: id !== null && !covers(line) }] : [],
    id ? [{ start: id.index, end: id.index + id[0].length, kind: 4 }] : [],
  ];
}

/**
 * Упоминания туров в строке, по порядку. Название, стоящее внутри более
 * длинного названия другого тура, упоминанием не считается: в «Большие Вулканы
 * Камчатки» тур «Вулканы Камчатки» не назван, а до ревью #4531 он забирал себе
 * цену длинного. На одном и том же месте сильнее более точный способ. Пункт,
 * узнанный по номеру, чужого названия внутри себя не забирает. У тура, который
 * так потерял место, остаётся сам номер «ID1», если он в строке есть.
 */
export function mentionsInLine<T extends NamedTourRef>(text: string, tours: readonly T[], line = 0): Array<TourMention<T>> {
  const ways = new Map(tours.map((tour) => [tour, spansIn(text, tour).filter((spans) => spans.length > 0)]));
  const inside = (a: Span, b: Span) => b.start <= a.start && a.end <= b.end && b.end - b.start > a.end - a.start;
  const same = (a: Span, b: Span) => a.start === b.start && a.end === b.end;
  const loses = (m: Span, x: Span) => (inside(m, x) && x.kind <= 2)
    || (same(m, x) && x.kind < m.kind)
    || (m.kind === 3 && m.byId === true && x.kind <= 2 && m.start < x.end && m.end > x.start);
  for (;;) {
    const all = tours.flatMap((tour) => (ways.get(tour)?.[0] ?? []).map((span) => ({ ...span, tour, line })));
    const kept = all.filter((m) => !all.some((x) => x.tour !== m.tour && loses(m, x)));
    const lost = tours.filter((tour) => (ways.get(tour)?.length ?? 0) > 0 && !kept.some((m) => m.tour === tour));
    if (lost.length === 0) return kept.sort((a, b) => a.start - b.start || a.end - b.end);
    for (const tour of lost) ways.set(tour, (ways.get(tour) ?? []).slice(1).filter((spans) => spans[0].kind === 4));
  }
}

/** Главное упоминание каждого тура: самый точный способ, затем первое по тексту. */
function placeOf<T extends NamedTourRef>(lines: readonly string[], tours: readonly T[]): Map<T, TourMention<T>> {
  const best = new Map<T, TourMention<T>>();
  lines.forEach((text, i) => {
    for (const m of mentionsInLine(text, tours, i)) {
      const had = best.get(m.tour);
      if (!had || m.kind < had.kind) best.set(m.tour, m);
    }
  });
  return best;
}

/** Туры, которые в тексте всё ещё названы: сторож мог убрать строку целиком. */
export function stillNamed<T extends NamedTourRef>(answer: string, tours: readonly T[]): T[] {
  const at = placeOf(answer.split('\n'), tours);
  return tours.filter((t) => at.has(t));
}

/**
 * Туры, названные в ответе, — по порядку первого упоминания. `universe` —
 * туры витрины этого хода (id и название); цены в узнавании не участвуют.
 */
export function toursNamedInAnswer(answer: string, universe: readonly TourLine[]): NamedTourRef[] {
  if (!answer.trim() || universe.length === 0) return [];
  const byName = namedTours(answer, universe.map((t) => ({ ...t, price: null })));
  const ids = new Set(byName.map((t) => t.id));
  for (const t of universe) if (!ids.has(t.id) && ID_RE(t.id).test(answer)) ids.add(t.id);
  const shortTitles = new Map<string, string>();
  for (const m of answer.matchAll(QUOTED)) {
    const tour = tourByTitleStart(m[1], universe);
    if (tour) { ids.add(tour.id); shortTitles.set(tour.id, normalizeText(m[1])); }
  }
  const refs = universe.filter((t) => ids.has(t.id)).map((t): NamedTourRef => {
    const shortTitle = shortTitles.get(t.id);
    return { id: t.id, title: t.title, ...(shortTitle ? { shortTitle } : {}) };
  });
  return [...placeOf(answer.split('\n'), refs).values()]
    .sort((a, b) => a.line - b.line || a.start - b.start)
    .slice(0, NAMED_TOUR_CARDS_MAX)
    .map((m) => m.tour);
}

/** Уже ссылка или адрес — внутрь не вкладываем. */
function insideLink(line: string, start: number, end: number): boolean {
  for (const m of line.matchAll(/\[[^\]\n]*\]\([^)\s]*\)|https?:\/\/\S+/g)) {
    const s = m.index ?? 0;
    if (start < s + m[0].length && end > s) return true;
  }
  return false;
}

/**
 * Первое упоминание каждого тура — ссылкой «[текст](путь)». Текст ответа не
 * меняется, кроме обёртки: цены, даты и оговорки остаются на месте.
 */
export function linkNamedTours(answer: string, tours: ReadonlyArray<NamedTourRef & { href: string }>): string {
  const lines = answer.split('\n');
  // С конца строки: вставленная ссылка не сдвигает места, которые левее.
  const places = [...placeOf(lines, tours).values()].sort((a, b) => b.start - a.start);
  for (const at of places) {
    if (!at.tour.href.startsWith('/')) continue;
    const line = lines[at.line];
    if (insideLink(line, at.start, at.end)) continue;
    const text = line.slice(at.start, at.end).replace(/[[\]]/g, '');
    lines[at.line] = `${line.slice(0, at.start)}[${text}](${at.tour.href})${line.slice(at.end)}`;
  }
  return lines.join('\n');
}
