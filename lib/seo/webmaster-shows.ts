/**
 * Показы, клики и позиции сайта в Яндексе — по страницам и по запросам.
 *
 * До 26.12 перепись читала `search-queries/popular`, и он отдавал пустой список
 * без ошибки: в журнал лёг ноль при 15 415 показах за 90 дней (прогон 9). Теперь
 * строки — из мониторинга (`query-analytics/list`, данные по дням), итог — из
 * истории по всем запросам за те же дни. Окно — последние 14 дней, за которые
 * у Яндекса есть данные: оно одно у всех замеров, и их можно сравнивать.
 */

export type Ask = (path: string, body?: unknown) => Promise<unknown>;
export interface ShowRow { key: string; shows: number; clicks: number; position: number | null }
export interface ShowList { total: number | null; rows: ShowRow[] }
export interface Shows {
  date_from: string;
  date_to: string;
  days: number;
  /** Итог по истории; null — история не прочиталась, причина рядом. */
  totals: { shows: number; clicks: number } | null;
  totals_error?: string;
  queries: ShowList;
  pages: ShowList;
}

export const SHOWS_DAYS = 14;
const PAGE = 100;
const PARALLEL = 5;
/** Списки читаются до конца; длиннее этого — отказ, а не молча обрезанный список. */
const MAX_ROWS = 10_000;
const DAY_MS = 86_400_000;

type Point = { day: string; field: string; value: number };
interface Raw { key: string; points: Point[] }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const foreign = (what: string, v: unknown) => new Error(`ответ Яндекса незнакомой формы (${what}), поля: ${isObj(v) ? Object.keys(v).join(', ') : typeof v}`);
const shift = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

function dated(v: unknown): { day: string; value: number } | null {
  if (!isObj(v) || typeof v.date !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(v.date) || typeof v.value !== 'number') return null;
  return { day: v.date.slice(0, 10), value: v.value };
}

/** Строка мониторинга: текст и числа по дням. Без текста или без чисел — отказ, а не ноль. */
function rawRow(v: unknown): Raw {
  const text = isObj(v) ? v.text_indicator : null;
  const label = isObj(text) ? text.value : text;
  if (!isObj(v) || typeof label !== 'string' || !Array.isArray(v.statistics)) throw foreign('строка мониторинга', v);
  const points = v.statistics.flatMap((s: unknown) => {
    const d = dated(s);
    return d && isObj(s) && typeof s.field === 'string' ? [{ ...d, field: s.field }] : [];
  });
  if (v.statistics.length > 0 && points.length === 0) throw foreign('числа мониторинга', v.statistics[0]);
  return { key: label, points };
}

async function readAll(ask: Ask, host: string, textIndicator: 'QUERY' | 'URL'): Promise<{ total: number | null; rows: Raw[] }> {
  const page = async (offset: number) => {
    const body = await ask(`${host}/query-analytics/list`, { offset, limit: PAGE, text_indicator: textIndicator });
    const list = isObj(body) ? Object.values(body).find((v): v is unknown[] => Array.isArray(v)) : undefined;
    if (!isObj(body) || !list) throw foreign('мониторинг', body);
    return { count: typeof body.count === 'number' ? body.count : null, rows: list.map(rawRow) };
  };
  const first = await page(0);
  const rows = [...first.rows];
  // Счёт строк не назван — читаем, пока страницы полные.
  let more = first.count === null ? first.rows.length === PAGE : first.count > PAGE;
  for (let from = PAGE; more; from += PAGE * PARALLEL) {
    if (first.count === null ? from >= MAX_ROWS : first.count > MAX_ROWS) throw new Error(`список мониторинга длиннее ${MAX_ROWS} строк, прочитан не весь`);
    const offsets = Array.from({ length: PARALLEL }, (_, i) => from + i * PAGE).filter((o) => first.count === null || o < first.count);
    const got = await Promise.all(offsets.map(page));
    for (const p of got) rows.push(...p.rows);
    more = first.count === null ? got.every((p) => p.rows.length === PAGE) : from + PAGE * PARALLEL < first.count;
  }
  return { total: first.count, rows };
}

/** Числа строки за окно; позиция — средняя, взвешенная показами дня. */
function folded(raw: Raw, from: string, to: string): ShowRow {
  const inWindow = raw.points.filter((p) => p.day >= from && p.day <= to);
  const of = (field: string) => inWindow.filter((p) => p.field === field);
  const sum = (field: string) => of(field).reduce((s, p) => s + p.value, 0);
  const showsOn = new Map(of('IMPRESSIONS').map((p) => [p.day, p.value]));
  const seen = of('POSITION').map((p) => ({ at: p.value, shows: showsOn.get(p.day) ?? 0 })).filter((p) => p.shows > 0);
  const weight = seen.reduce((s, p) => s + p.shows, 0);
  return {
    key: raw.key, shows: Math.round(sum('IMPRESSIONS')), clicks: Math.round(sum('CLICKS')),
    position: weight > 0 ? seen.reduce((s, p) => s + p.at * p.shows, 0) / weight : null,
  };
}

/** Дни истории Яндекс ставит на полночь по Москве — это вечер прошлого дня UTC: просим с запасом в день, лишнее режем по дате. */
async function readTotals(ask: Ask, host: string, from: string, to: string): Promise<{ shows: number; clicks: number }> {
  const body = await ask(`${host}/search-queries/all/history?query_indicator=TOTAL_SHOWS&query_indicator=TOTAL_CLICKS`
    + `&date_from=${encodeURIComponent(`${shift(from, -1)}T00:00:00.000Z`)}&date_to=${encodeURIComponent(`${to}T23:59:59.000Z`)}`);
  const ind = isObj(body) && isObj(body.indicators) ? body.indicators : null;
  const of = (key: string) => {
    const list = ind?.[key];
    if (!Array.isArray(list)) throw foreign('история', ind ?? body);
    const points = list.map(dated).filter((p) => p !== null && p.day >= from && p.day <= to);
    if (points.length === 0) throw new Error('в истории Яндекса нет чисел за это окно');
    return Math.round(points.reduce((s, p) => s + (p?.value ?? 0), 0));
  };
  return { shows: of('TOTAL_SHOWS'), clicks: of('TOTAL_CLICKS') };
}

export async function readShows(ask: Ask, host: string, today: string): Promise<Shows> {
  const [queries, pages] = await Promise.all([readAll(ask, host, 'QUERY'), readAll(ask, host, 'URL')]);
  const known = [...new Set([...queries.rows, ...pages.rows].flatMap((r) => r.points.map((p) => p.day)))].sort();
  const to = known[known.length - 1] ?? today;
  const wanted = shift(to, 1 - SHOWS_DAYS);
  const from = known[0] && known[0] > wanted ? known[0] : wanted;
  const list = (l: { total: number | null; rows: Raw[] }): ShowList => ({
    total: l.total, rows: l.rows.map((r) => folded(r, from, to)).filter((r) => r.shows > 0).sort((a, b) => b.shows - a.shows),
  });
  const out = {
    date_from: from, date_to: to, days: Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS) + 1,
    queries: list(queries), pages: list(pages),
  };
  try {
    return { ...out, totals: await readTotals(ask, host, from, to) };
  } catch (e) {
    return { ...out, totals: null, totals_error: e instanceof Error ? e.message : String(e) };
  }
}
