/**
 * Почему страниц нет в поиске Яндекса (слово владельца 26.12: разобрать 1353
 * исключённые). Только чтение.
 *
 * Одни события Вебмастера этого не говорят: событие «удалена из поиска» есть у
 * страницы, которая в поиске была. Поэтому берутся все загруженные роботом
 * страницы и вычитаются те, что в поиске. Причина — из события, иначе из кода
 * ответа, который получил робот. Не названа ни там ни там — открываются
 * несколько таких страниц каждого раздела: стоит ли запрет индексации и чужая
 * каноническая ссылка. Это выборка и состояние на сегодня, а не ответ Яндекса.
 *
 * Журнал прогона публичный, а в адресах бывают ключи заявок: наружу идут
 * только разделы и адреса из `publicPath`.
 */
import { snapshotPage } from '@/lib/seo/page-snapshot';
import { isTechnicalReason, lostPages, lostPagesDigest, type LostPages } from '@/lib/seo/webmaster-lost-pages';
import { unnamedCards, unnamedDigest, type UnnamedKind } from '@/lib/seo/webmaster-unnamed';

const PAGE = 100;
const PARALLEL = 5;
const MAX_URLS = 20_000;
const PROBES_PER_GROUP = 5;
const MAX_PROBES = 150;

export type Get = (path: string) => Promise<unknown>;
export type PageLoader = (url: string) => Promise<{ status: number; headers: { get(name: string): string | null }; text(): Promise<string> }>;

interface LoadedSample { url: string; http_code?: number; status?: string; access_date?: string }
interface EventSample { url: string; event: string; event_date?: string; excluded_url_status?: string; bad_http_status?: number }

/** `after` — робот был позже последнего решения Яндекса: ответа по странице ещё не могло быть. */
export interface VisitCount { after: number; before: number; no_date: number }

export interface ListRead { total: number | null; read: number }
export interface NotInSearch {
  loaded: ListRead;
  in_search: ListRead;
  events: ListRead;
  pages: number;
  /** Последнее решение Яндекса о любой странице и сколько страниц робот смотрел позже него. */
  pending: { last_event: string | null; unnamed: VisitCount; in_search: VisitCount };
  /** Удалены из поиска по событиям, но в списке загруженных их нет: в счёт причин не входят. */
  removed_not_loaded: number;
  /** Причина словами Яндекса или код ответа; null — не названа. */
  by_reason: Array<{ reason: string | null; count: number }>;
  by_section: Array<{ section: string; count: number; unnamed: number; reasons: Record<string, number> }>;
  /** Выборка страниц без названной причины, открытых сейчас. */
  probes: Array<{ section: string; opened: number; verdicts: Record<string, number>; examples: string[] }>;
  /** 404, дубли и редиректы с адресами и ссылками на них; только когда просили (`findLinks`). */
  lost?: LostPages;
  /** Страницы, которые Яндекс счёл слабыми, адресами; только вместе с `lost`. */
  low_quality?: string[];
  /** Карточки без названной причины против карточек из поиска; только вместе с `lost`. */
  unnamed?: UnnamedKind[];
}

/** Слова латиницей, в них — короткие числа; всё прочее, и голое число тоже, — номер или ключ: его не печатаем. */
const PLAIN = /^(?=.*[a-z])(?:[a-z]{1,24}|\d{1,4})(?:[-.](?:[a-z]{1,24}|\d{1,4}))*$/;
const PARAM = /^[a-z][a-z_]{0,30}$/;
const mask = (segment: string) => (PLAIN.test(segment) ? segment : '{…}');

function parts(url: string): { segments: string[]; query: string } {
  const u = new URL(url);
  const names = [...new Set([...u.searchParams.keys()].map((k) => (PARAM.test(k) ? k : '{…}')))].sort();
  return { segments: u.pathname.split('/').filter(Boolean).map(mask), query: names.length ? `?${names.join('&')}` : '' };
}

/** Адрес для публичного журнала: без значений параметров, номеров и ключей. */
export function publicPath(url: string): string {
  const { segments, query } = parts(url);
  return `/${segments.join('/')}${query}`;
}

/** Разделы, где номер в адресе — это карточка, а не ключ. */
const CARDS = new Set(['places', 'routes', 'catalog', 'tours', 'operators', 'accommodations', 'articles', 'collections', 'events', 'en', 'zh']);

/** Адрес карточки каталога печатаем целиком — он публичный; у прочих адресов номера и ключи скрыты. */
export function cardPath(url: string): string {
  const u = new URL(url);
  const segments = u.pathname.split('/').filter(Boolean);
  if (!CARDS.has(segments[0]) || !/^[\w./%-]*$/.test(u.pathname)) return publicPath(url);
  return u.pathname + parts(url).query;
}

/** Открываем только адреса, в которых не может быть ключа заявки или входа. */
function safeToOpen(url: string): boolean {
  const u = new URL(url);
  const segments = u.pathname.split('/').filter(Boolean);
  return [...u.searchParams].every(([k, v]) => PLAIN.test(v) || PARAM.test(v) || (k === 'page' && /^\d{1,4}$/.test(v)))
    && (CARDS.has(segments[0]) || segments.every((x) => PLAIN.test(x)));
}

/** Раздел: `/places/*`, `/catalog?activity_type`, `/*` — страницы верхнего уровня. */
export function sectionOf(url: string): string {
  const { segments, query } = parts(url);
  if (query || segments.length === 0) return `/${segments.join('/')}${query}`;
  return `/${[...segments.slice(0, -1), '*'].join('/')}`;
}

/** Список целиком, по 100 записей. Прочитано меньше, чем названо, — видно по `read`. */
async function readAll<T extends { url: string }>(get: Get, path: string): Promise<{ list: ListRead; items: T[] }> {
  const page = async (offset: number) => await get(`${path}?offset=${offset}&limit=${PAGE}`) as { count?: unknown; samples?: T[] };
  const first = await page(0);
  const items = [...(first.samples ?? [])];
  const total = typeof first.count === 'number' ? first.count : null;
  const offsets: number[] = [];
  for (let o = PAGE; o < Math.min(total ?? 0, MAX_URLS); o += PAGE) offsets.push(o);
  for (let i = 0; i < offsets.length; i += PARALLEL) {
    for (const p of await Promise.all(offsets.slice(i, i + PARALLEL).map(page))) items.push(...(p.samples ?? []));
  }
  return { list: { total, read: items.length }, items };
}

const add = (r: Record<string, number>, key: string) => { r[key] = (r[key] ?? 0) + 1; };

/** Дни сравниваются днями: визит в день последнего решения «позже» не считается. */
function countVisits(days: ReadonlyArray<string | null>, last: string | null): VisitCount {
  const out: VisitCount = { after: 0, before: 0, no_date: 0 };
  for (const day of days) out[day === null || last === null ? 'no_date' : day > last ? 'after' : 'before'] += 1;
  return out;
}

async function verdict(url: string, load: PageLoader): Promise<string> {
  try {
    const res = await load(url);
    if (res.status >= 300 && res.status < 400) return 'редирект';
    if (res.status !== 200) return `HTTP ${res.status}`;
    const page = snapshotPage(await res.text(), url);
    if (/noindex|none/i.test(`${page.robots ?? ''} ${res.headers.get('x-robots-tag') ?? ''}`)) return 'запрет индексации (noindex)';
    if (page.canonical && new URL(page.canonical, url).href !== new URL(url).href) return 'каноническая ссылка на другую страницу';
    return 'запретов нет';
  } catch {
    return 'не открылась';
  }
}

export async function notInSearch(get: Get, host: string, load: PageLoader, opts: { findLinks?: string } = {}): Promise<NotInSearch> {
  const [loaded, inSearch, events] = await Promise.all([
    readAll<LoadedSample>(get, `${host}/indexing/samples`),
    readAll<{ url: string }>(get, `${host}/search-urls/in-search/samples`),
    readAll<EventSample>(get, `${host}/search-urls/events/samples`),
  ]);
  const found = new Set(inSearch.items.map((s) => new URL(s.url).href));

  const pages = new Map<string, string | null>();
  const opens: string[] = [];
  for (const s of loaded.items) {
    const url = new URL(s.url).href;
    if (found.has(url)) continue;
    const ok = s.http_code !== undefined ? s.http_code >= 200 && s.http_code < 300 : (s.status ?? 'HTTP_2XX') === 'HTTP_2XX';
    if (ok) opens.push(url);
    pages.set(url, ok ? null : `ответ роботу ${s.http_code ?? s.status}`);
  }
  const outside = new Set<string>();
  // От старых к новым: последнее исключение перебивает прежнее.
  for (const e of [...events.items].sort((a, b) => (a.event_date ?? '').localeCompare(b.event_date ?? ''))) {
    const url = new URL(e.url).href;
    if (e.event !== 'REMOVED_FROM_SEARCH' || found.has(url)) continue;
    if (!pages.has(url)) { outside.add(url); continue; }
    pages.set(url, e.excluded_url_status
      ? `${e.excluded_url_status}${e.bad_http_status ? ` ${e.bad_http_status}` : ''}` : pages.get(url) ?? null);
  }

  const reasons = new Map<string | null, number>();
  const sections = new Map<string, { count: number; unnamed: string[]; reasons: Record<string, number> }>();
  for (const [url, reason] of pages) {
    reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
    const key = sectionOf(url);
    const s = sections.get(key) ?? { count: 0, unnamed: [], reasons: {} };
    s.count += 1;
    if (reason === null) s.unnamed.push(url); else add(s.reasons, reason);
    sections.set(key, s);
  }
  const ordered = [...sections.entries()].sort((a, b) => b[1].count - a[1].count);

  const probes: NotInSearch['probes'] = [];
  let left = MAX_PROBES;
  for (const [section, s] of [...ordered].sort((a, b) => b[1].unnamed.length - a[1].unnamed.length)) {
    if (s.unnamed.length === 0 || left === 0) continue;
    const urls = s.unnamed.filter(safeToOpen).slice(0, Math.min(PROBES_PER_GROUP, left));
    left -= urls.length;
    const verdicts: Record<string, number> = {};
    for (const v of await Promise.all(urls.map((u) => verdict(u, load)))) add(verdicts, v);
    probes.push({ section, opened: urls.length, verdicts, examples: urls.map(publicPath) });
  }

  const visited = new Map(loaded.items.map((s) => [new URL(s.url).href, s.access_date?.slice(0, 10) ?? null]));
  const seen = (url: string) => ({ url, visited: visited.get(url) ?? null });
  const last_event = events.items.reduce<string | null>((max, e) => {
    const day = e.event_date?.slice(0, 10) ?? null;
    return day !== null && (max === null || day > max) ? day : max;
  }, null);
  const visitOf = (url: string) => visited.get(url) ?? null;
  const pending = {
    last_event,
    unnamed: countVisits([...pages].filter(([, reason]) => reason === null).map(([url]) => visitOf(url)), last_event),
    in_search: countVisits([...found].map(visitOf), last_event),
  };
  const extra = opts.findLinks ? {
    lost: await lostPages(
      [...pages].flatMap(([url, reason]) => (isTechnicalReason(reason) ? [{ url, reason, open: safeToOpen(url) }] : [])),
      opts.findLinks, load, cardPath,
    ),
    low_quality: [...pages].filter(([, reason]) => reason === 'LOW_QUALITY').map(([url]) => cardPath(url)).sort(),
    unnamed: await unnamedCards([...pages].filter(([, reason]) => reason === null).map(([url]) => seen(url)), [...found].map(seen), load, opens),
  } : {};

  return {
    ...extra,
    loaded: loaded.list, in_search: inSearch.list, events: events.list, pages: pages.size, pending, removed_not_loaded: outside.size,
    by_reason: [...reasons.entries()].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count),
    by_section: ordered.map(([section, s]) => ({ section, count: s.count, unnamed: s.unnamed.length, reasons: s.reasons })),
    probes,
  };
}

const listed = (l: ListRead) => (l.total === null ? `прочитано ${l.read}, всего не названо` : l.read === l.total ? String(l.total) : `прочитано ${l.read} из ${l.total}`);
const counts = (r: Record<string, number>) => Object.entries(r).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} — ${n}`).join('; ');

const visitsLine = (c: VisitCount) => `${c.after} из ${c.after + c.before + c.no_date}${c.no_date ? `, день не известен у ${c.no_date}` : ''}`;
function pendingDigest(p: NotInSearch['pending']): string[] {
  if (p.last_event === null) return ['Дня последнего решения Яндекса в событиях нет: ждут ли страницы решения, не известно.'];
  return [
    `Последнее событие поиска у Яндекса — ${p.last_event}. Робот был на странице позже этого дня:`,
    `- без названной причины — ${visitsLine(p.unnamed)};`,
    `- в поиске — ${visitsLine(p.in_search)}.`,
    'По странице, которую робот смотрел позже последнего события, решения Яндекса ещё могло не быть.',
  ];
}

/** Строки сводки: числа Яндекса, причины, разделы и что показали сами страницы. */
export function notInSearchDigest(d: NotInSearch, maxSections = 40): string[] {
  const out = [
    `Загружено роботом: ${listed(d.loaded)}; в поиске: ${listed(d.in_search)}; событий: ${listed(d.events)}. Не в поиске: ${d.pages}.`,
    ...(d.removed_not_loaded ? [`Ещё ${d.removed_not_loaded} удалены из поиска, но ${d.loaded.total === d.loaded.read ? 'в списке загруженных их нет' : 'среди прочитанных загруженных их нет, а список прочитан не весь'} — в таблицы не входят.`] : []),
    '', '| Причина | Страниц |', '|---|---|',
    ...d.by_reason.map((r) => `| ${r.reason ?? 'Яндекс не назвал'} | ${r.count} |`),
    '', '| Раздел | Не в поиске | Причина названа | Не названа |', '|---|---|---|---|',
    ...d.by_section.slice(0, maxSections).map((s) => `| ${s.section} | ${s.count} | ${counts(s.reasons) || '—'} | ${s.unnamed} |`),
  ];
  const rest = d.by_section.slice(maxSections);
  if (rest.length) out.push(`Ещё разделов: ${rest.length}, страниц в них: ${rest.reduce((n, s) => n + s.count, 0)}.`);
  out.push('', ...pendingDigest(d.pending));
  out.push('', 'Страницы без названной причины, открытые сейчас (выборка):');
  for (const p of d.probes) {
    out.push(p.opened ? `- ${p.section}: открыто ${p.opened} — ${counts(p.verdicts)}. Например ${p.examples.slice(0, 3).join(', ')}`
      : `- ${p.section}: не открывались — в адресе может быть ключ`);
  }
  if (d.probes.length === 0) out.push('- таких страниц нет');
  if (d.lost) out.push(...lostPagesDigest(d.lost));
  if (d.low_quality?.length) out.push('', `Яндекс счёл слабыми (LOW_QUALITY): ${d.low_quality.join(', ')}.`);
  if (d.unnamed?.length) out.push(...unnamedDigest(d.unnamed));
  return out;
}
