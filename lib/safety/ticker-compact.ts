/**
 * Компактная (свёрнутая) бегущая лента /safety — что в ней крутится.
 *
 * 05.12 после #4118 свёрнутая лента крутила 31 запись за 155 с: шесть
 * «возобновлено движение Анавгай — Палана» от 28.11, одно и то же сообщение
 * из двух фидов, обрезанные копии заголовков. Важное (парки, Усть-Большерецк,
 * ветер Росгидромета, KVERT) в этом тонуло.
 *
 * Правило — только про СВЁРНУТУЮ ленту. Раскрытая показывает весь список как
 * есть, и ни одна запись отсюда не пропадает — она остаётся там.
 *
 * Не в силе считается ТОЛЬКО:
 *  - отбой: сообщение о том, что ограничение снято / движение возобновлено /
 *    запрет отменён, «отбой», «предупреждение прекратило действие»;
 *  - запись, чей срок назван ИСТОЧНИКОМ (alertTerm === 'source') и уже прошёл.
 *    Технический срок нашего приёма за окончание не считается.
 * Действующие закрытия, запреты, ветер, шторм, вулканические коды ради лимита
 * не выбрасываются: при переполнении они идут первыми, остальное — подписью
 * «ещё N — в полном списке».
 */
import { alertTerm } from '@/lib/safety/alert-dates';

export interface TickerAlertLike {
  title: string;
  description?: string | null;
  type: string | null;
  severity: number;
  at: string | null;
  until: string | null;
  manual?: boolean;
}

/** Ориентир окна: 8–12 строк, цикл 40–60 с. */
export const COMPACT_TICKER_MAX = 12;
export const TICKER_SECONDS_PER_ROW = 5;
export const TICKER_MIN_CYCLE_S = 40;
export const TICKER_MAX_CYCLE_S = 60;

/**
 * Отбой по заголовку. Отрицание («не возобновлено», «не снято») отбоем не
 * считается. «Отменены авиарейсы» — тревога, поэтому «отмен…» только рядом
 * с ограничением / запретом / режимом.
 */
const END = '(?![а-яё])';
// Без lookbehind: клиентский бандл его не держит (Safari < 16.4, сторож
// tests/unit/client-regex-no-lookbehind). Отрицание «не …» перед совпадением
// проверяется отдельно — `negated`.
const LIFTED = [
  new RegExp(`(?:возобновлен[оаы]?${END}|возобновил[аио]?${END}|возобновили${END})`, 'gi'),
  new RegExp(`(?:снят[оаы]?${END}|отмен[её]н[оаы]?${END}|отменил[аио]?${END})\\s+(?:все\\s+)?(?:ограничени|запрет|режим|закрыти)`, 'gi'),
  new RegExp(`(?:ограничени|запрет|режим|закрыти)[а-яё]*\\s+(?:было\\s+|был\\s+|были\\s+)?(?:снят[оаы]?${END}|отмен[её]н[оаы]?${END})`, 'gi'),
  /открыт[а-яё]*\s+(?:вновь|снова)/gi,
  /(?:^|[^а-яё])отбой(?![а-яё])(?![^.]{0,40}(?:будет|последует|дополнительно|позже))/gi,
  /предупреждени[а-яё]*(?:\s+[^.]{0,160})?\sпрекратил[а-яё]*\s+(?:сво[её]\s+)?действи/gi,
];
const NEGATED_BEFORE = /(?:^|[^а-яё])не\s+$/i;

function liftedMatch(t: string): boolean {
  for (const re of LIFTED) {
    for (const m of t.matchAll(re)) {
      const at = (m.index ?? 0) + (m[0].length - m[0].trimStart().length);
      if (!NEGATED_BEFORE.test(t.slice(0, at))) return true;
    }
  }
  return false;
}

/**
 * Обещание — не отбой: «движение будет возобновлено после расчистки»,
 * «ограничение планируют снять» — запрет ещё действует.
 */
const PROMISED = /(?:будет|будут|планиру|ожида|намеч|может|могут|после\s)[а-яё]*\s+(?:[а-яё]+\s+){0,2}(?:возобнов|сня|отмен|откро|открыт)/i;

export function isLiftedNotice(a: Pick<TickerAlertLike, 'title'>): boolean {
  const t = a.title ?? '';
  if (PROMISED.test(t)) return false;
  return liftedMatch(t);
}

/** Срок, названный источником, уже прошёл. */
export function isSourceExpired(a: TickerAlertLike, nowMs: number): boolean {
  if (!a.until) return false;
  if (alertTerm(a) !== 'source') return false;
  const u = Date.parse(a.until);
  return Number.isFinite(u) && u < nowMs;
}

/** Нормализация для сравнения: регистр, ё, кавычки, тире, многоточие, пробелы. */
export function normalizeAlertText(s: string): string {
  return s
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/(?:…|\.{3})\s*$/u, '')
    .replace(/[«»"'“”„()\[\]]/g, '')
    .replace(/[—–-]/g, ' ')
    .replace(/[.,:;!?❗️]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const truncated = (s: string) => /(?:…|\.{3})\s*$/u.test(s.trim());

/** Одинаковое событие: тот же нормализованный заголовок, или один — обрезанное начало другого. */
function sameEvent(a: TickerAlertLike, b: TickerAlertLike): boolean {
  const na = normalizeAlertText(a.title);
  const nb = normalizeAlertText(b.title);
  if (!na || !nb) return false;
  if (na === nb) return true;
  if (truncated(a.title) && na.length >= 20 && nb.startsWith(na)) return true;
  if (truncated(b.title) && nb.length >= 20 && na.startsWith(nb)) return true;
  // Закрытие одних и тех же парков разными словами («…» и «на осенний период»,
  // другой порядок названий) — одно событие.
  if (isParkClosure(a) && isParkClosure(b)) {
    const pa = quotedNames(a.title);
    const pb = quotedNames(b.title);
    if (pa.length > 0 && pa.join('|') === pb.join('|')) return true;
  }
  return false;
}

const isParkClosure = (a: TickerAlertLike) =>
  a.type === 'park_closure' || /парк[а-яё]*\s[^.]*закрыт/i.test(a.title);

/** Названия в кавычках «…», нормализованные и отсортированные. */
function quotedNames(title: string): string[] {
  return [...title.matchAll(/«([^»]+)»/g)].map((m) => normalizeAlertText(m[1])).sort();
}

const atMs = (a: TickerAlertLike) => {
  const t = a.at ? Date.parse(a.at) : NaN;
  return Number.isFinite(t) ? t : -Infinity;
};

/** Дубли схлопываются в самую свежую запись; место в ленте — первого вхождения. */
export function dedupeAlerts<T extends TickerAlertLike>(alerts: readonly T[]): T[] {
  const out: T[] = [];
  for (const a of alerts) {
    const i = out.findIndex((b) => sameEvent(a, b));
    if (i === -1) out.push(a);
    else if (atMs(a) > atMs(out[i])) out[i] = a;
  }
  return out;
}

// Уровень 0 — запреты и закрытия, а также то, что турист не увидит больше
// нигде на экране: ветер/шторм Росгидромета и авиационный код KVERT.
const TOP_TYPES = new Set([
  'park_closure', 'road_closure', 'park_status_unknown', 'avalanche', 'landslide',
  'weather', 'storm', 'marine', 'tsunami', 'ash_cloud',
]);
const TOP_WORDS = /закрыт|запрет|пропуск|спецтранспорт|перекрыт|ветер|шторм|метел|цунами|kvert/i;
// Уровень 1 — остальная опасность: вулканы, паводки, важность 2+.
const HAZARD_TYPES = new Set(['volcano', 'volcanic', 'flood', 'earthquake']);
const HAZARD_WORDS = /не приближаться|ограничен|пепел|извержен|опасн|подтоплен/i;

/** 0 — запреты/закрытия и погодные/авиа предупреждения, 1 — прочая опасность, 2 — остальное. */
export function tickerPriority(a: TickerAlertLike): 0 | 1 | 2 {
  if ((a.type && TOP_TYPES.has(a.type)) || TOP_WORDS.test(a.title)) return 0;
  if ((a.type && HAZARD_TYPES.has(a.type)) || HAZARD_WORDS.test(a.title) || a.severity >= 2) return 1;
  return 2;
}

export interface CompactTicker<T> {
  /** Что крутится в свёрнутой ленте. */
  shown: T[];
  /** Действующих, не поместившихся в окно: они в раскрытом списке. */
  more: number;
  /** Всего действующих без дублей. */
  active: number;
}

export function compactTicker<T extends TickerAlertLike>(
  alerts: readonly T[],
  nowMs: number = Date.now(),
  max: number = COMPACT_TICKER_MAX,
): CompactTicker<T> {
  const active = dedupeAlerts(alerts.filter((a) => !isLiftedNotice(a) && !isSourceExpired(a, nowMs)));
  if (active.length <= max) return { shown: active, more: 0, active: active.length };
  // Стабильная сортировка: внутри уровня порядок ленты сохраняется.
  const ranked = active
    .map((a, i) => ({ a, i, p: tickerPriority(a) }))
    .sort((x, y) => x.p - y.p || y.a.severity - x.a.severity || x.i - y.i)
    .map((x) => x.a);
  return { shown: ranked.slice(0, max), more: active.length - max, active: active.length };
}

/** Длительность цикла: ≈5 с на строку, но в окне 40–60 с. */
export function tickerCycleSeconds(rows: number): number {
  return Math.min(TICKER_MAX_CYCLE_S, Math.max(TICKER_MIN_CYCLE_S, rows * TICKER_SECONDS_PER_ROW));
}
