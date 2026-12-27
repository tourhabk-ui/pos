/**
 * Показы сайта в Яндексе тремя методами Вебмастера.
 *
 * Перепись 26.12 получила ноль запросов из `search-queries/popular`, а владелец
 * видит в Вебмастере показы. Один метод о себе не судья: рядом спрашиваются
 * история по всем запросам и мониторинг запросов (`query-analytics/list`), и у
 * каждой нашей версии сайта (http и https) отдельно. Метод не ответил или
 * ответил незнакомой формой — сказано словами, а не нулём.
 */

export type Ask = (path: string, body?: unknown) => Promise<unknown>;
export type Reading = { ok: true; shows: number | null; clicks: number | null; note: string } | { ok: false; error: string };
export interface ShowsCheck { site: string; readings: Array<{ method: string } & Reading> }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const keysOf = (v: unknown) => (isObj(v) ? Object.keys(v).join(', ') || 'пусто' : typeof v);
const unknownShape = (v: unknown): Reading => ({ ok: false, error: `форма ответа не распознана, поля: ${keysOf(v)}` });

/** Сумма чисел; строки есть, а числа ни одного — неизвестно, а не ноль. */
const total = (list: unknown[]): number | null => {
  const known = list.filter((v): v is number => typeof v === 'number');
  return list.length > 0 && known.length === 0 ? null : known.reduce((s, v) => s + v, 0);
};
const values = (rows: unknown): unknown[] | null => (Array.isArray(rows) ? rows.map((r) => (isObj(r) ? r.value : null)) : null);

export function readHistory(body: unknown): Reading {
  const ind = isObj(body) && isObj(body.indicators) ? body.indicators : null;
  const shows = values(ind?.TOTAL_SHOWS);
  if (!shows) return unknownShape(ind ?? body);
  const clicks = values(ind?.TOTAL_CLICKS);
  return { ok: true, shows: total(shows), clicks: clicks && total(clicks), note: `точек в истории ${shows.length}, с показами ${shows.filter((v) => typeof v === 'number' && v > 0).length}` };
}

export function readPopular(body: unknown): Reading {
  if (!isObj(body) || !Array.isArray(body.queries)) return unknownShape(body);
  const queries: unknown[] = body.queries;
  const of = (key: string) => total(queries.map((q) => (isObj(q) && isObj(q.indicators) ? q.indicators[key] : null)));
  return { ok: true, shows: of('TOTAL_SHOWS'), clicks: of('TOTAL_CLICKS'), note: `запросов ${queries.length} из ${String(body.count ?? '?')}, окно ${String(body.date_from ?? '?')} — ${String(body.date_to ?? '?')}` };
}

export function readAnalytics(body: unknown): Reading {
  const rows = isObj(body) ? Object.values(body).find((v): v is unknown[] => Array.isArray(v)) : undefined;
  if (!isObj(body) || !rows) return unknownShape(body);
  const points = rows.flatMap((r) => (isObj(r) && Array.isArray(r.statistics) ? r.statistics : [])).filter(isObj);
  if (rows.length > 0 && !points.some((p) => p.field === 'IMPRESSIONS')) return unknownShape(rows[0]);
  const of = (field: string) => total(points.filter((p) => p.field === field).map((p) => p.value));
  return { ok: true, shows: of('IMPRESSIONS'), clicks: of('CLICKS'), note: `строк ${rows.length} из ${String(body.count ?? '?')}` };
}

export async function checkShows(ask: Ask, sites: ReadonlyArray<{ url: string; path: string }>, window: { from: string; to: string }): Promise<ShowsCheck[]> {
  const ind = 'query_indicator=TOTAL_SHOWS&query_indicator=TOTAL_CLICKS';
  const dates = `date_from=${encodeURIComponent(window.from)}&date_to=${encodeURIComponent(window.to)}`;
  const reading = async (method: string, run: () => Promise<Reading>): Promise<{ method: string } & Reading> => {
    try {
      return { method, ...(await run()) };
    } catch (e) {
      return { method, ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  };
  return Promise.all(sites.map(async ({ url, path }) => ({
    site: url,
    readings: await Promise.all([
      reading('история по всем запросам', async () => readHistory(await ask(`${path}/search-queries/all/history?${ind}&${dates}`))),
      reading('популярные запросы за неделю', async () => readPopular(await ask(`${path}/search-queries/popular?order_by=TOTAL_SHOWS&${ind}&limit=500`))),
      reading('мониторинг, по запросам', async () => readAnalytics(await ask(`${path}/query-analytics/list`, { offset: 0, limit: 100, text_indicator: 'QUERY' }))),
      reading('мониторинг, по страницам', async () => readAnalytics(await ask(`${path}/query-analytics/list`, { offset: 0, limit: 100, text_indicator: 'URL' }))),
    ]),
  })));
}

export function showsDigest(checks: readonly ShowsCheck[]): string[] {
  const out = ['| Сайт | Метод | Показы | Клики | Что ответил Яндекс |', '|---|---|---|---|---|'];
  for (const c of checks) {
    for (const r of c.readings) {
      out.push(r.ok ? `| ${c.site} | ${r.method} | ${r.shows ?? '—'} | ${r.clicks ?? '—'} | ${r.note} |`
        : `| ${c.site} | ${r.method} | — | — | не прочиталось: ${r.error.replace(/\|/g, '/')} |`);
    }
  }
  return out;
}
