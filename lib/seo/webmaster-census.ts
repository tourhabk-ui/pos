/**
 * Перепись Яндекс Вебмастера для vedarai.ru — только чтение (08.11).
 *
 * Пункт 1 плана SEO владельца: что проиндексировано, что исключено и почему,
 * по каким запросам уже есть показы. Без этих чисел причина низкой видимости
 * — догадка. Владелец 08.11: «токен вебмастера в переменных должен быть» —
 * имя переменной в репозитории не записано нигде, поэтому её ищут по имени
 * среди переменных окружения прода и называют найденное ИМЕНЕМ: значение
 * токена не попадает в ответ ни при каком исходе.
 *
 * API: https://api.webmaster.yandex.net/v4, заголовок `Authorization: OAuth
 * <токен>`. Методы — по справке Яндекса (08.11): /user, /user/{u}/hosts,
 * …/summary, …/search-queries/popular, …/search-urls/in-search/samples,
 * …/search-urls/events/samples.
 *
 * Каждый раздел — данные или отказ словами (§4.0): «не прочиталось» не
 * выдаётся за «пусто».
 */

import { checkShows, type ShowsCheck } from './webmaster-shows';
import { notInSearch, type NotInSearch, type PageLoader } from './webmaster-excluded';

export const WEBMASTER_API = 'https://api.webmaster.yandex.net/v4';
export const SITE_HOST = 'vedarai.ru';

/** Имя прямо про Вебмастер — такие пробуются первыми. */
const WEBMASTER_NAME = /WEBMASTER|WEB_MASTER|YA_?WM/i;
/**
 * Прочие токены Яндекса (OAuth Метрики, Директа и т.п. — один аккаунт может
 * давать и права Вебмастера). Секреты приложений, пароли и ключи моделей сюда
 * не попадают: их в API Вебмастера не посылаем.
 */
const YANDEX_TOKEN_NAME = /YANDEX.*TOKEN|TOKEN.*YANDEX|YANDEX.*OAUTH/i;
/** Секрет приложения и пароль не посылаются никуда, даже с именем Вебмастера. */
const NEVER_SENT = /SECRET|PASSWORD|CLIENT_ID/i;
/**
 * У прочих имён Яндекса ещё и ключи Облака (`YANDEX_API_KEY` — ключ YandexGPT,
 * `YANDEX_FOLDER_ID`): это не OAuth. А `…WEBMASTER…_API_KEY` — про Вебмастер
 * по самому имени, и его пробуем.
 */
const NOT_A_TOKEN = /API_KEY|FOLDER/i;
/** Имена, которые показываются для подсказки: всё про Яндекс (только имена). */
const YANDEX_NAME = /YANDEX|WEBMASTER|^YA_/i;

/**
 * Имя без источника: на раннере окружение собрано из `secrets.<ИМЯ>`
 * (lib/seo/webmaster-census-report), и правила судят само имя — иначе
 * приставка `secrets.` сама попала бы под запрет «SECRET».
 */
const bare = (name: string) => name.replace(/^secrets\./, '');

export interface TokenCandidates {
  /** Имена с непустым значением, похожие на токен Вебмастера, — в порядке проверки. */
  candidates: string[];
  /** Все имена про Яндекс (без значений) — чтобы назвать, что есть, если токена не нашлось. */
  yandex_names: string[];
}

/** Кандидаты в токен по ИМЕНАМ переменных. Значения наружу не уходят. */
export function tokenCandidates(env: Record<string, string | undefined>): TokenCandidates {
  const names = Object.keys(env).sort();
  return {
    candidates: [
      ...names.filter((n) => WEBMASTER_NAME.test(bare(n))),
      ...names.filter((n) => !WEBMASTER_NAME.test(bare(n)) && YANDEX_TOKEN_NAME.test(bare(n)) && !NOT_A_TOKEN.test(bare(n))),
    ].filter((n) => !NEVER_SENT.test(bare(n)) && (env[n] ?? '').trim().length > 0),
    yandex_names: names.filter((n) => YANDEX_NAME.test(bare(n))),
  };
}

export type Section<T> = { ok: true; data: T } | { ok: false; error: string };

export type Fetcher = (
  url: string,
  init: { headers: Record<string, string>; method?: 'GET' | 'POST'; body?: string },
) => Promise<{
  ok: boolean; status: number; json: () => Promise<unknown>;
}>;

/** Ошибка API словами: код ответа и код ошибки Яндекса, без тела запроса. */
async function call(fetcher: Fetcher, token: string, path: string, payload?: unknown): Promise<unknown> {
  const res = await fetcher(`${WEBMASTER_API}${path}`, {
    headers: {
      Authorization: `OAuth ${token}`, Accept: 'application/json',
      ...(payload === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(payload === undefined ? {} : { method: 'POST' as const, body: JSON.stringify(payload) }),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const code = body && typeof body === 'object' && 'error_code' in body
      ? String((body as { error_code: unknown }).error_code) : 'нет кода';
    throw new Error(`HTTP ${res.status} (${code}) на ${path.replace(/\/user\/\d+/, '/user/{u}')}`);
  }
  return body;
}

async function section<T>(run: () => Promise<T>): Promise<Section<T>> {
  try {
    return { ok: true, data: await run() };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export interface ApiHost { host_id: string; ascii_host_url: string; verified?: boolean; main_mirror?: unknown }

/**
 * Какой из наших хостов аккаунта читать (11.11). Вебмастер держит http:// и
 * https:// отдельными сайтами; прогон 2 нашёл в аккаунте только
 * `http://vedarai.ru/` — с нулями во всех разделах, потому что сайт отдаётся по
 * https. Когда в аккаунте окажутся оба, первым в списке может стоять старый:
 * берётся https с подтверждёнными правами, затем https, затем подтверждённый.
 */
export function pickOurHost<T extends ApiHost>(ours: readonly T[]): T | undefined {
  const rank = (h: ApiHost) => (h.ascii_host_url.startsWith('https://') ? 0 : 2) + (h.verified === true ? 0 : 1);
  return [...ours].sort((a, b) => rank(a) - rank(b))[0];
}
interface ApiQuery { query_text: string; indicators?: Record<string, number | null> }
interface ApiEvent { url: string; event: string; excluded_url_status?: string; bad_http_status?: number; event_date?: string }

/** Сводка исключений: сколько страниц по каждой причине и по образцу на причину. */
export function excludedByReason(samples: ApiEvent[]): Array<{ reason: string; count: number; examples: string[] }> {
  const map = new Map<string, string[]>();
  for (const s of samples) {
    if (s.event !== 'REMOVED_FROM_SEARCH') continue;
    const reason = s.excluded_url_status
      ? (s.bad_http_status ? `${s.excluded_url_status} ${s.bad_http_status}` : s.excluded_url_status)
      : 'не названа';
    map.set(reason, [...(map.get(reason) ?? []), s.url]);
  }
  return [...map.entries()]
    .map(([reason, urls]) => ({ reason, count: urls.length, examples: urls.slice(0, 5) }))
    .sort((a, b) => b.count - a.count);
}

/** Запросы с показами: текст, показы, клики, средние позиции — по убыванию показов. */
export function queryRows(queries: ApiQuery[], limit: number) {
  return queries
    .map((q) => ({
      query: q.query_text,
      shows: q.indicators?.TOTAL_SHOWS ?? null,
      clicks: q.indicators?.TOTAL_CLICKS ?? null,
      show_pos: q.indicators?.AVG_SHOW_POSITION ?? null,
      click_pos: q.indicators?.AVG_CLICK_POSITION ?? null,
    }))
    .sort((a, b) => (b.shows ?? 0) - (a.shows ?? 0))
    .slice(0, limit);
}


// ── Для журнала замеров /hub/admin/seo-geo (26.12) ───────────────────────
//
// Прогон 8 (26.12): `search-queries/popular` ответил «запросов всего: 0», и в
// журнал ушли нули, хотя `search-queries/all/history` за то же окно дал
// 15 415 показов и 234 клика, а `query-analytics/list` — 1816 запросов и
// 339 страниц. Поэтому итог замера берётся из истории, а строки — из
// аналитики запросов. Текстовая перепись выше по-прежнему печатает `popular`.

export interface HistoryTotals {
  impressions: number | null;
  clicks: number | null;
  /** Средняя позиция показа, взвешенная по показам дня; null — показов нет. */
  avg_position: number | null;
  date_from: string | null;
  date_to: string | null;
}

export interface AnalyticsRow {
  value: string;
  impressions: number | null;
  clicks: number | null;
  position: number | null;
}

export interface AnalyticsList {
  /** Сколько строк всего назвал Яндекс. */
  count: number | null;
  rows: AnalyticsRow[];
  /** Дни, за которые в ответе есть статистика: окно аналитики задаёт сам Яндекс (около 14 дней). */
  date_from: string | null;
  date_to: string | null;
}

type Point = { date?: unknown; value?: unknown };
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const dayOf = (v: unknown): string | null => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);

/** Итоги сайта из `search-queries/all/history`: сумма показов и кликов, позиция — с весом показов. */
export function historyTotals(body: unknown): HistoryTotals {
  const ind = ((body as { indicators?: Record<string, Point[]> } | null)?.indicators ?? {}) as Record<string, Point[]>;
  const sum = (key: string): number | null => {
    const pts = Array.isArray(ind[key]) ? ind[key] : null;
    if (!pts) return null;
    const vals = pts.map((p) => num(p?.value)).filter((v): v is number => v !== null);
    return vals.length ? Math.round(vals.reduce((a, b) => a + b, 0)) : null;
  };
  const showsByDay = new Map<string, number>();
  for (const p of Array.isArray(ind.TOTAL_SHOWS) ? ind.TOTAL_SHOWS : []) {
    const d = dayOf(p?.date); const v = num(p?.value);
    if (d && v !== null) showsByDay.set(d, v);
  }
  let weighted = 0; let weight = 0;
  for (const p of Array.isArray(ind.AVG_SHOW_POSITION) ? ind.AVG_SHOW_POSITION : []) {
    const d = dayOf(p?.date); const v = num(p?.value);
    const w = d ? showsByDay.get(d) ?? 0 : 0;
    if (v !== null && w > 0) { weighted += v * w; weight += w; }
  }
  const days = [...showsByDay.keys()].sort();
  return {
    impressions: sum('TOTAL_SHOWS'), clicks: sum('TOTAL_CLICKS'),
    avg_position: weight > 0 ? Math.round((weighted / weight) * 100) / 100 : null,
    date_from: days[0] ?? null, date_to: days[days.length - 1] ?? null,
  };
}

interface ApiAnalyticsRow {
  text_indicator?: { type?: unknown; value?: unknown };
  statistics?: Array<{ date?: unknown; field?: unknown; value?: unknown }>;
}

/** Строка аналитики: дневная статистика складывается; позиция — средняя по дням с весом показов. */
export function analyticsRow(r: ApiAnalyticsRow): AnalyticsRow | null {
  const value = r.text_indicator?.value;
  if (typeof value !== 'string' || !value.trim()) return null;
  let impressions: number | null = null; let clicks: number | null = null;
  let weighted = 0; let weight = 0; let plain = 0; let plainDays = 0;
  const showsByDay = new Map<string, number>();
  const stats = Array.isArray(r.statistics) ? r.statistics : [];
  for (const s of stats) {
    const v = num(s?.value);
    if (s?.field === 'IMPRESSIONS' && v !== null) {
      impressions = (impressions ?? 0) + v;
      const d = dayOf(s.date); if (d) showsByDay.set(d, v);
    }
    if (s?.field === 'CLICKS' && v !== null) clicks = (clicks ?? 0) + v;
  }
  for (const s of stats) {
    if (s?.field !== 'POSITION') continue;
    const v = num(s?.value);
    if (v === null) continue;
    plain += v; plainDays += 1;
    const d = dayOf(s.date); const w = d ? showsByDay.get(d) ?? 0 : 0;
    if (w > 0) { weighted += v * w; weight += w; }
  }
  const position = weight > 0 ? weighted / weight : plainDays > 0 ? plain / plainDays : null;
  return {
    value: value.trim(),
    impressions: impressions === null ? null : Math.round(impressions),
    clicks: clicks === null ? null : Math.round(clicks),
    position: position === null ? null : Math.round(position * 100) / 100,
  };
}

export function analyticsDates(rows: ApiAnalyticsRow[]): string[] {
  return rows.flatMap((r) => (Array.isArray(r.statistics) ? r.statistics : []))
    .map((s) => dayOf(s?.date)).filter((d): d is string => d !== null);
}

const ANALYTICS_PAGE = 500;
/** Больше строк в замер не кладём: схема принимает до 5000. */
const ANALYTICS_MAX_ROWS = 5000;

/** Все страницы `query-analytics/list` по запросам или по адресам. */
export async function queryAnalyticsList(
  fetcher: Fetcher, token: string, hostPath: string, textIndicator: 'QUERY' | 'URL',
): Promise<AnalyticsList> {
  const rows: AnalyticsRow[] = [];
  const dates: string[] = [];
  let count: number | null = null;
  for (let offset = 0; offset < ANALYTICS_MAX_ROWS; offset += ANALYTICS_PAGE) {
    const body = await call(fetcher, token, `${hostPath}/query-analytics/list`, {
      offset, limit: ANALYTICS_PAGE, device_type_indicator: 'ALL', text_indicator: textIndicator,
    }) as { count?: unknown; text_indicator_to_statistics?: ApiAnalyticsRow[] };
    const page = Array.isArray(body?.text_indicator_to_statistics) ? body.text_indicator_to_statistics : [];
    if (typeof body?.count === 'number') count = body.count;
    dates.push(...analyticsDates(page));
    for (const r of page) { const row = analyticsRow(r); if (row) rows.push(row); }
    if (page.length < ANALYTICS_PAGE || (count !== null && offset + page.length >= count)) break;
  }
  dates.sort();
  return { count, rows, date_from: dates[0] ?? null, date_to: dates[dates.length - 1] ?? null };
}

export interface CensusResult {
  token: { found_as: string | null; tried: Array<{ name: string; result: string }>; yandex_names: string[] };
  /**
   * Сколько сайтов в аккаунте и наш ли среди них. Чужие сайты аккаунта не
   * называются: ответ попадает в журнал прогона, а журнал публичный.
   */
  hosts?: Section<{ total: number; site: { url: string; verified: boolean | null } | null }>;
  host_id?: string | null;
  summary?: Section<unknown>;
  queries?: Section<{ date_from: unknown; date_to: unknown; total: unknown; top: ReturnType<typeof queryRows> }>;
  in_search?: Section<{ total: unknown; urls: string[] }>;
  excluded?: Section<{ events_total: unknown; removed_in_sample: number; by_reason: ReturnType<typeof excludedByReason> }>;
  /** Итоги показов и кликов сайта за окно переписи — для журнала замеров. */
  history?: Section<HistoryTotals>;
  /** Строки по запросам и по страницам из аналитики запросов — для журнала замеров. */
  analytics_queries?: Section<AnalyticsList>;
  analytics_pages?: Section<AnalyticsList>;
  /** Загруженные роботом страницы, которых нет в поиске; читается, только когда дан `loadPage`. */
  not_in_search?: Section<NotInSearch>;
  /** Показы тремя методами, по каждой нашей версии сайта; читается, только когда дан `loadPage`. */
  shows?: ShowsCheck[];
}

/**
 * Перепись целиком. `env` — переменные окружения, `fetcher` — сеть,
 * `today` — YYYY-MM-DD; окно запросов — `days` дней до `today`.
 */
export async function webmasterCensus(opts: {
  env: Record<string, string | undefined>;
  fetcher: Fetcher;
  today: string;
  days: number;
  topQueries: number;
  /** Чем открывать страницы сайта. Дан — перепись разбирает, почему страниц нет в поиске. */
  loadPage?: PageLoader;
  /** Обойти карту сайта и найти ссылки на 404, дубли и редиректы — больше тысячи страниц, по просьбе. */
  findLinks?: boolean;
}): Promise<CensusResult> {
  const { candidates, yandex_names } = tokenCandidates(opts.env);
  const tried: Array<{ name: string; result: string }> = [];
  let token: string | null = null;
  let foundAs: string | null = null;
  let userId: number | null = null;

  for (const name of candidates) {
    try {
      const body = await call(opts.fetcher, String(opts.env[name]).trim(), '/user') as { user_id?: number };
      if (typeof body?.user_id === 'number') {
        token = String(opts.env[name]).trim();
        foundAs = name;
        userId = body.user_id;
        tried.push({ name, result: 'принят' });
        break;
      }
      tried.push({ name, result: 'ответ без user_id' });
    } catch (e) {
      tried.push({ name, result: e instanceof Error ? e.message : String(e) });
    }
  }

  const result: CensusResult = { token: { found_as: foundAs, tried, yandex_names } };
  if (!token || userId === null) return result;

  const u = `/user/${userId}`;
  let hostId: string | null = null;
  let versions: ApiHost[] = [];
  result.hosts = await section(async () => {
    const body = await call(opts.fetcher, token!, `${u}/hosts`) as { hosts?: ApiHost[] };
    const hosts = body.hosts ?? [];
    const ours = hosts.filter((h) => new RegExp(`(^|//|:)(www\\.)?${SITE_HOST.replace('.', '\\.')}(:|/|$)`).test(h.ascii_host_url));
    versions = ours;
    const site = pickOurHost(ours);
    hostId = site?.host_id ?? null;
    return {
      total: hosts.length,
      site: site ? { url: site.ascii_host_url, verified: typeof site.verified === 'boolean' ? site.verified : null } : null,
    };
  });
  result.host_id = hostId;
  if (!hostId) return result;

  const h = `${u}/hosts/${encodeURIComponent(hostId)}`;
  const from = new Date(`${opts.today}T00:00:00Z`);
  from.setUTCDate(from.getUTCDate() - opts.days);
  const indicators = ['TOTAL_SHOWS', 'TOTAL_CLICKS', 'AVG_SHOW_POSITION', 'AVG_CLICK_POSITION']
    .map((i) => `query_indicator=${i}`).join('&');

  const [summary, queries, inSearch, excluded] = await Promise.all([
    section(() => call(opts.fetcher, token!, `${h}/summary`)),
    section(async () => {
      const body = await call(opts.fetcher, token!,
        `${h}/search-queries/popular?order_by=TOTAL_SHOWS&${indicators}&limit=500`
        + `&date_from=${encodeURIComponent(from.toISOString())}&date_to=${encodeURIComponent(`${opts.today}T00:00:00.000Z`)}`,
      ) as { queries?: ApiQuery[]; date_from?: unknown; date_to?: unknown; count?: unknown };
      return { date_from: body.date_from, date_to: body.date_to, total: body.count, top: queryRows(body.queries ?? [], opts.topQueries) };
    }),
    section(async () => {
      const body = await call(opts.fetcher, token!, `${h}/search-urls/in-search/samples?limit=100`) as { count?: unknown; samples?: Array<{ url: string }> };
      return { total: body.count, urls: (body.samples ?? []).map((s) => s.url) };
    }),
    section(async () => {
      const body = await call(opts.fetcher, token!, `${h}/search-urls/events/samples?limit=100`) as { count?: unknown; samples?: ApiEvent[] };
      const samples = body.samples ?? [];
      return {
        events_total: body.count,
        removed_in_sample: samples.filter((s) => s.event === 'REMOVED_FROM_SEARCH').length,
        by_reason: excludedByReason(samples),
      };
    }),
  ]);
  const fromDay = from.toISOString().slice(0, 10);
  const [history, analyticsQueries, analyticsPages] = await Promise.all([
    section(async () => historyTotals(await call(opts.fetcher, token!, `${h}/search-queries/all/history?${indicators}&date_from=${fromDay}&date_to=${opts.today}`))),
    section(() => queryAnalyticsList(opts.fetcher, token!, h, 'QUERY')),
    section(() => queryAnalyticsList(opts.fetcher, token!, h, 'URL')),
  ]);
  const measured = {
    ...result, summary, queries, in_search: inSearch, excluded,
    history, analytics_queries: analyticsQueries, analytics_pages: analyticsPages,
  };
  if (!opts.loadPage) return measured;
  const load = opts.loadPage;
  const absent = await section(() => notInSearch((path) => call(opts.fetcher, token!, path), h, load, opts.findLinks ? { findLinks: `https://${SITE_HOST}/` } : {}));
  const shows = await checkShows(
    (path, body) => call(opts.fetcher, token!, path, body),
    versions.map((v) => ({ url: v.ascii_host_url, path: `${u}/hosts/${encodeURIComponent(v.host_id)}` })),
    { from: from.toISOString(), to: `${opts.today}T00:00:00.000Z` },
  );
  return { ...measured, not_in_search: absent, shows };
}
