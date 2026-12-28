/**
 * Живые числа в тексте посадочных (Сыщик 21.11, хабы): сколько туров в
 * каталоге, сколько видов, сколько туров идёт в месяце, сезон конкретного тура.
 * В markdown стоит метка, число подставляется из базы на запросе — текст не
 * стареет вместе с каталогом. Метки:
 *   {{tours_total|тур}}         — «81 тур»
 *   {{tour_kinds|вид}}          — «13 видов»
 *   {{tours_month:8|тур}}       — сколько туров идёт в августе
 *   {{tour_season:<slug>}}      — «1 июля — 30 сентября» из карточки тура
 *   {{top_kinds:5}}             — пять самых частых видов, через запятую
 *   {{tours_kind:volcano}}      — сколько туров этого вида (activity_type)
 *   {{day_price:geysers}}      — предложение о цене однодневных туров темы, за человека
 *   {{month_line:4}}            — «В апреле в каталоге Ведара 24 тура; чаще всего — …»
 *   {{tours_now:block|Морских туров}} — «Морских туров в каталоге Ведара сейчас — 5»;
 *     отбор: block — тот же, что у блока туров страницы, family — «семейный» в
 *     названии, fishing-10 — рыбалка с сезоном в октябре
 * Слово после «|» — форма для одного («тур»); склонение — pluralRu.
 * База не ответила — вместо числа «—», а не выдуманное значение.
 */
import { ACTIVITY_LABELS } from '@/lib/tours/labels';
import { tourMatchesSpec, tourRunsInMonth, type LandingBlockTour } from '@/lib/landings/tours';
import type { LandingTourSpec } from '@/lib/landings/landings';
import { matchesTopic } from '@/lib/seo/query-landings-data';
import type { LandingTopic } from '@/lib/seo/query-landings';

export interface LiveTourRow {
  slug: string | null;
  activity_type?: string | null;
  season_start?: string | null;
  season_end?: string | null;
  next_open_date?: string | null;
  base_price?: string | null;
  title?: string;
  location_name?: string | null;
  price_unit?: string | null;
  duration_hours?: string | null;
  difficulty?: string | null;
}

const FORMS: Record<string, [string, string, string]> = {
  тур: ['тур', 'тура', 'туров'],
  вид: ['вид', 'вида', 'видов'],
  программа: ['программа', 'программы', 'программ'],
};

export function pluralRu(n: number, one: string): string {
  const f = FORMS[one] ?? [one, one, one];
  const a = Math.abs(n) % 100; const b = a % 10;
  if (a > 10 && a < 20) return f[2];
  if (b === 1) return f[0];
  if (b >= 2 && b <= 4) return f[1];
  return f[2];
}

/** Темы, у которых текст называет цену однодневного тура. */
const DAY_PRICE_TOPICS: ReadonlySet<string> = new Set<LandingTopic>(['geysers']);

/**
 * Цена однодневных туров темы — целым предложением: «от» и «до» берутся из
 * карточек, где цена записана за человека. База не ответила или таких туров
 * нет — не число, а куда смотреть (§4.0). Многодневные не идут: у них цена
 * другой программы, и вертолёт в неё может не входить.
 */
export function dayPriceSentence(rows: readonly LiveTourRow[] | null, topic: string): string {
  const prices = (rows ?? []).filter((r) => {
    const h = Number(r.duration_hours);
    return h > 0 && h <= 24 && r.price_unit === 'per_person' && Number(r.base_price) > 0
      && matchesTopic({ activity_type: r.activity_type ?? null, title: r.title ?? '', location_name: r.location_name ?? null }, topic as LandingTopic);
  }).map((r) => Math.round(Number(r.base_price)));
  if (prices.length === 0) return 'Цены смотрите в карточках туров.';
  const rub = (n: number) => n.toLocaleString('ru-RU');
  const min = Math.min(...prices); const max = Math.max(...prices);
  return `Однодневная экскурсия в каталоге Ведара сейчас стоит ${min === max ? rub(min) : `от ${rub(min)} до ${rub(max)}`} ₽ за человека.`;
}

const MONTHS_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];

function dayMonth(v: string | null | undefined): string | null {
  const m = v ? /^\d{4}-(\d{2})-(\d{2})/.exec(v) : null;
  if (!m) return null;
  return `${Number(m[2])} ${MONTHS_GEN[Number(m[1]) - 1]}`;
}

export function seasonLabel(t: Pick<LiveTourRow, 'season_start' | 'season_end'> | undefined): string {
  const a = dayMonth(t?.season_start); const b = dayMonth(t?.season_end);
  return a && b ? `${a} — ${b}` : 'сезон в карточке не указан';
}

const MONTHS_PREP = ['январе', 'феврале', 'марте', 'апреле', 'мае', 'июне', 'июле', 'августе', 'сентябре', 'октябре', 'ноябре', 'декабре'];

const season = (r: LiveTourRow) => ({ season_start: r.season_start ?? null, season_end: r.season_end ?? null, next_open_date: r.next_open_date ?? null });

function countKinds(rows: readonly LiveTourRow[]): Map<string, number> {
  const kinds = new Map<string, number>();
  for (const r of rows) if (r.activity_type) kinds.set(r.activity_type, (kinds.get(r.activity_type) ?? 0) + 1);
  return kinds;
}

function topKinds(kinds: ReadonlyMap<string, number>, n: number): string {
  return [...kinds.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, n)
    .map(([k]) => (ACTIVITY_LABELS[k] ?? k).toLowerCase()).join(', ');
}

/** Сколько туров идёт в месяце и каких — вместо «по страницам туров на 20.11.2026» (владелец 28.12). */
export function monthLine(rows: readonly LiveTourRow[] | null, month: number): string {
  const name = MONTHS_PREP[month - 1];
  if (!rows) return `Сколько туров идёт в ${name}, каталог сейчас не ответил: сезон указан в карточке каждого тура`;
  const inMonth = rows.filter((r) => tourRunsInMonth(season(r), month));
  if (inMonth.length === 0) return `Туров с сезоном в ${name} в каталоге Ведара сейчас нет`;
  const top = topKinds(countKinds(inMonth), 4);
  return `В ${name} в каталоге Ведара ${inMonth.length} ${pluralRu(inMonth.length, 'тур')}${top ? `; чаще всего — ${top}` : ''}`;
}

/** Отбор метки tours_now; null — такого отбора нет, метка остаётся видна сторожу. */
function toursNowFilter(arg: string, block: LandingTourSpec | undefined): ((r: LiveTourRow) => boolean) | null {
  if (arg === 'block') return block && block.kind !== 'none' ? (r) => tourMatchesSpec(r as LandingBlockTour, block) : null;
  if (arg === 'family') return (r) => /семейн/i.test(r.title ?? '');
  const m = /^fishing-(\d{1,2})$/.exec(arg);
  const month = Number(m?.[1]);
  if (!(month >= 1 && month <= 12)) return null;
  return (r) => tourRunsInMonth(season(r), month)
    && matchesTopic({ activity_type: r.activity_type ?? null, title: r.title ?? '', location_name: r.location_name ?? null }, 'fishing');
}

/** «Морских туров в каталоге Ведара сейчас — 5»; phrase — родительный падеж с большой буквы. */
function toursNow(rows: readonly LiveTourRow[] | null, match: (r: LiveTourRow) => boolean, phrase: string): string {
  if (!rows) return `Сколько ${phrase.charAt(0).toLowerCase()}${phrase.slice(1)} сейчас в каталоге Ведара, прочитать не удалось`;
  const n = rows.filter(match).length;
  return n === 0 ? `${phrase} в каталоге Ведара сейчас нет` : `${phrase} в каталоге Ведара сейчас — ${n}`;
}

/**
 * Подставить живые числа; rows === null — база не ответила. `total` — число
 * туров, которое страница уже показывает (у /catalog — из своего запроса),
 * чтобы текст и список не разошлись.
 */
export function fillLiveText(text: string, rows: readonly LiveTourRow[] | null, opts: { total?: number | null; block?: LandingTourSpec } = {}): string {
  if (!text.includes('{{')) return text;
  const count = (n: number | null, word?: string) =>
    n === null ? '—' : word ? `${n} ${pluralRu(n, word)}` : String(n);
  const kinds = rows ? countKinds(rows) : null;
  return text.replace(/\{\{([a-z_]+)(?::([^|}]+))?(?:\|([^}]+))?\}\}/g, (all, key: string, arg?: string, word?: string) => {
    switch (key) {
      case 'tours_total': return count(opts.total ?? (rows ? rows.length : null), word);
      case 'tour_kinds': return count(kinds ? kinds.size : null, word);
      case 'tours_month': {
        const m = Number(arg);
        if (!(m >= 1 && m <= 12)) return all;
        return count(rows ? rows.filter((r) => tourRunsInMonth(season(r), m)).length : null, word);
      }
      case 'tours_kind': return count(kinds ? kinds.get(arg ?? '') ?? 0 : null, word);
      case 'tour_season': {
        if (!rows) return '—';
        const t = rows.find((r) => r.slug === arg);
        return t ? seasonLabel(t) : 'тур сейчас не опубликован';
      }
      case 'tour_price': {
        if (!rows) return 'смотрите в витрине выше';
        const t = rows.find((r) => r.slug === arg);
        const n = t ? Number(t.base_price) : NaN;
        return Number.isFinite(n) && n > 0 ? `${Math.round(n).toLocaleString('ru-RU')} ₽` : 'смотрите в витрине выше';
      }
      case 'day_price': return DAY_PRICE_TOPICS.has(arg ?? '') ? dayPriceSentence(rows, arg!) : all;
      case 'top_kinds': {
        if (!kinds) return '—';
        return topKinds(kinds, Number(arg) || 5);
      }
      case 'month_line': {
        const m = Number(arg);
        return m >= 1 && m <= 12 ? monthLine(rows, m) : all;
      }
      case 'tours_now': {
        const match = toursNowFilter(arg ?? '', opts.block);
        return match && word ? toursNow(rows, match, word) : all;
      }
      default: return all;
    }
  });
}

/** Посадочная с подставленными числами (до и после блока туров). */
export function landingWithLiveText<T extends { before: string; after: string; tours?: LandingTourSpec }>(l: T, rows: readonly LiveTourRow[] | null, opts: { total?: number | null } = {}): T {
  if (!l.before.includes('{{') && !l.after.includes('{{')) return l;
  const o = { ...opts, block: l.tours };
  return { ...l, before: fillLiveText(l.before, rows, o), after: fillLiveText(l.after, rows, o) };
}

