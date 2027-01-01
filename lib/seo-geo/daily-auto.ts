/**
 * Ежедневный сбор дневной сводки /hub/admin/seo-geo обычным кодом, без ИИ.
 *
 * Владелец 27.12.2026: «нужно настроить автоматом есть же апи». До этого сводку
 * раз в день обновляла рутина агента (/workspace/seo/seo-geo-daily/update-daily.mjs):
 * Яндекс Вебмастер и Метрику — по API, Google Search Console — через коннектор.
 * Этот модуль делает то же самое с раннера GitHub Actions
 * (.github/workflows/seo-geo-daily.yml) и повторяет правила рутины:
 *
 *  - Google: только окончательные данные (dataState final), предварительные дни
 *    не записываются. Пустая выгрузка дней, страниц или запросов не отправляется.
 *    Строки страниц и запросов Google отдаёт не все («top ones»), поэтому они уходят
 *    с признаком items_keep_missing: сайт не удаляет сохранённые строки, которых нет в ответе.
 *  - Яндекс: хвостовые нули дней, которые Вебмастер ещё не отдал, не пишутся
 *    (yandexDailyFromHistory). Страницы и запросы — каждая выгрузка со своим
 *    покрытием; упавшая не отправляется, неполная (упёрлась в предел строк)
 *    отправляется с признаком partial: сервер запишет строки, но не удалит
 *    пропавшие и не расширит покрытие.
 *  - Большая выгрузка страниц или запросов уходит частями по целым дням (splitSearch):
 *    сайт принимает не больше 60 000 строк за раз. Итоги по дням идут первыми.
 *  - Метрика: переходы из ИИ до вчерашнего дня по Камчатке. Ответ без массива
 *    data или обрезанный не отправляется. Корректный ответ без переходов из ИИ —
 *    настоящий ноль и отправляется.
 *
 * Ключи только из окружения, по имени; значения не печатаются и не пишутся:
 *  - Яндекс Вебмастер: YANDEX_WEBMASTER_TOKEN (секрет репозитория), запасной YANDEX_OAUTH_TOKEN;
 *  - Яндекс Метрика: YANDEX_METRIKA_TOKEN, запасной YANDEX_OAUTH_TOKEN. Токен Вебмастера
 *    для Метрики не используется: 22.12 еженедельный отчёт получил от Метрики HTTP 403;
 *  - Google Search Console: GSC_SERVICE_ACCOUNT_JSON (ключ сервисного аккаунта, JSON)
 *    либо GSC_OAUTH_CLIENT_ID + GSC_OAUTH_CLIENT_SECRET + GSC_OAUTH_REFRESH_TOKEN;
 *  - запись на сайт: CRON_SECRET.
 * Нет ключа — источник пропускается с названной причиной и предупреждением, сохранённые данные не трогаются.
 * Такой пропуск не влияет на код выхода; ошибки API и записи завершают прогон с кодом 1.
 */
import { createSign } from 'node:crypto';
import type { Fetcher } from '@/lib/seo/webmaster-census';
import { SITE_ORIGIN } from './words';
import {
  AI_REFERRAL,
  METRIKA_COUNTER,
  yandexDailyFromHistory,
  yandexItemsFromAnalytics,
  type DailyDay,
  type DailyItem,
} from './daily-collect';

const WEBMASTER_API = 'https://api.webmaster.yandex.net/v4';
const METRIKA_STAT_API = 'https://api-metrika.yandex.net/stat/v1/data';
const GSC_API = 'https://www.googleapis.com/webmasters/v3/sites';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GSC_SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly';
const GSC_SITE = 'https://vedarai.ru/';
const DAILY_PATH = '/api/admin/seo-geo/daily';
const GSC_PAGE = 25_000;
const GSC_MAX_ROWS = 250_000;
const WM_PAGE = 500;
const WM_MAX_ROWS = 60_000;
/** Сколько строк страниц или запросов кладётся в один запрос к сайту. */
const ITEMS_PER_POST = 20_000;
/** Предел самого сайта (DailyInput): больше строк он в одном запросе не примет. */
const SITE_MAX_ITEMS = 60_000;

export type Env = Record<string, string | undefined>;
export type SourceState = 'written' | 'dry' | 'skipped_no_key' | 'failed';
export interface SourceOutcome { source: 'google' | 'yandex' | 'metrika'; state: SourceState; text: string }
export interface AutoResult { ok: boolean; outcomes: SourceOutcome[] }

type Coverage = { from: string; to: string };
type SearchPayload = {
  engine: 'google' | 'yandex';
  coverage: Coverage;
  days: DailyDay[];
  pages?: DailyItem[];
  pages_coverage?: Coverage;
  pages_partial?: boolean;
  queries?: DailyItem[];
  queries_coverage?: Coverage;
  queries_partial?: boolean;
  items_keep_missing?: boolean;
};

export const shiftDay = (iso: string, n: number) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 86_400_000).toISOString().slice(0, 10);
const int = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : null);
const r2 = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 100) / 100 : null);
const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const span = (rows: Array<{ day: string }>): Coverage | null => {
  const d = rows.map((r) => r.day).sort();
  return d.length ? { from: d[0], to: d[d.length - 1] } : null;
};
const firstEnv = (env: Env, names: string[]): { name: string; value: string } | null => {
  for (const name of names) {
    const v = (env[name] ?? '').trim();
    if (v) return { name, value: v };
  }
  return null;
};

/** Имена ключей Google, которые есть в окружении (без значений). */
export function googleCredentialKind(env: Env): 'service_account' | 'oauth_refresh' | null {
  if ((env.GSC_SERVICE_ACCOUNT_JSON ?? '').trim()) return 'service_account';
  if (['GSC_OAUTH_CLIENT_ID', 'GSC_OAUTH_CLIENT_SECRET', 'GSC_OAUTH_REFRESH_TOKEN'].every((n) => (env[n] ?? '').trim())) return 'oauth_refresh';
  return null;
}

const b64url = (s: string | Buffer) => Buffer.from(s).toString('base64url');

/** Подписанное утверждение сервисного аккаунта для обмена на токен доступа (JWT bearer). */
export function serviceAccountAssertion(sa: { client_email: string; private_key: string }, nowSec: number): string {
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = b64url(JSON.stringify({ iss: sa.client_email, scope: GSC_SCOPE, aud: GOOGLE_TOKEN_URL, iat: nowSec, exp: nowSec + 3600 }));
  const signer = createSign('RSA-SHA256');
  signer.update(head + '.' + claim);
  return head + '.' + claim + '.' + signer.sign(sa.private_key.replace(/\\n/g, '\n')).toString('base64url');
}

async function postForm(fetcher: Fetcher, form: Record<string, string>): Promise<unknown> {
  const res = await fetcher(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams(form).toString(),
  });
  const body = (await res.json().catch(() => null)) as { access_token?: unknown; error?: unknown } | null;
  if (!res.ok || typeof body?.access_token !== 'string') {
    throw new Error('Google не выдал токен доступа: HTTP ' + res.status + (typeof body?.error === 'string' ? ' (' + body.error + ')' : ''));
  }
  return body.access_token;
}

export async function googleAccessToken(env: Env, fetcher: Fetcher, nowMs = Date.now()): Promise<string> {
  const kind = googleCredentialKind(env);
  if (kind === 'service_account') {
    let sa: { client_email?: unknown; private_key?: unknown };
    try { sa = JSON.parse(env.GSC_SERVICE_ACCOUNT_JSON as string); } catch { throw new Error('GSC_SERVICE_ACCOUNT_JSON не разбирается как JSON'); }
    if (typeof sa?.client_email !== 'string' || typeof sa?.private_key !== 'string') throw new Error('в GSC_SERVICE_ACCOUNT_JSON нет client_email или private_key');
    const assertion = serviceAccountAssertion({ client_email: sa.client_email, private_key: sa.private_key }, Math.floor(nowMs / 1000));
    return (await postForm(fetcher, { grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion })) as string;
  }
  if (kind === 'oauth_refresh') {
    return (await postForm(fetcher, {
      grant_type: 'refresh_token',
      client_id: (env.GSC_OAUTH_CLIENT_ID as string).trim(),
      client_secret: (env.GSC_OAUTH_CLIENT_SECRET as string).trim(),
      refresh_token: (env.GSC_OAUTH_REFRESH_TOKEN as string).trim(),
    })) as string;
  }
  throw new Error('ключа Google нет');
}

interface GscRow { keys?: unknown[]; clicks?: unknown; impressions?: unknown; position?: unknown }

async function gscQuery(fetcher: Fetcher, token: string, dimensions: string[], from: string, to: string): Promise<{ rows: GscRow[]; truncated: boolean }> {
  const rows: GscRow[] = [];
  for (let startRow = 0; startRow < GSC_MAX_ROWS; startRow += GSC_PAGE) {
    const res = await fetcher(GSC_API + '/' + encodeURIComponent(GSC_SITE) + '/searchAnalytics/query', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ startDate: from, endDate: to, dimensions, rowLimit: GSC_PAGE, startRow, dataState: 'final', type: 'web' }),
    });
    const body = (await res.json().catch(() => null)) as { rows?: unknown } | null;
    if (!res.ok) throw new Error('HTTP ' + res.status + ' от Search Console (' + dimensions.join(',') + ')');
    if (!body || typeof body !== 'object') throw new Error('некорректный ответ Search Console');
    // Без строк Google не присылает поле rows — это пустой ответ, а не ошибка.
    const page = Array.isArray(body.rows) ? (body.rows as GscRow[]) : [];
    // Конец выгрузки — только пустой ответ: так велит документация Search Console,
    // короткая страница концом не считается.
    if (page.length === 0) return { rows, truncated: false };
    rows.push(...page);
  }
  return { rows, truncated: true };
}

export async function buildGooglePayload(fetcher: Fetcher, token: string, today: string, notes: string[]): Promise<{ search: SearchPayload | null; partialFailure: boolean }> {
  let partialFailure = false;
  const from = shiftDay(today, -480);
  const daysRaw = await gscQuery(fetcher, token, ['date'], from, today);
  const days: DailyDay[] = daysRaw.rows
    .filter((x) => isDay(x.keys?.[0]))
    .map((x) => ({ day: x.keys![0] as string, impressions: int(x.impressions), clicks: int(x.clicks), avg_position: r2(x.position) }))
    .sort((a, b) => a.day.localeCompare(b.day));
  const coverage = span(days);
  if (!coverage) { notes.push('выгрузка дней пустая — не отправляется'); return { search: null, partialFailure }; }
  const search: SearchPayload = { engine: 'google', coverage, days, items_keep_missing: true };
  for (const [dim, plural] of [['page', 'pages'], ['query', 'queries']] as const) {
    try {
      const got = await gscQuery(fetcher, token, ['date', dim], from, today);
      const items: DailyItem[] = got.rows
        .filter((x) => isDay(x.keys?.[0]) && typeof x.keys?.[1] === 'string' && (x.keys[1] as string).length > 0)
        .map((x) => ({ day: x.keys![0] as string, item: (x.keys![1] as string).slice(0, 2000), impressions: int(x.impressions), clicks: int(x.clicks), avg_position: r2(x.position) }));
      const cov = span(items);
      if (!cov) { notes.push('выгрузка ' + plural + ' пустая — не отправляется'); continue; }
      if (plural === 'pages') { search.pages = items; search.pages_coverage = cov; if (got.truncated) search.pages_partial = true; }
      else { search.queries = items; search.queries_coverage = cov; if (got.truncated) search.queries_partial = true; }
      if (got.truncated) notes.push('выгрузка ' + plural + ' неполная, отправляется как partial');
    } catch (e) {
      partialFailure = true;
      notes.push('выгрузка ' + plural + ' не удалась (' + (e instanceof Error ? e.message : String(e)) + '), её покрытие не меняется');
    }
  }
  notes.push('дни ' + days.length + ' (' + coverage.from + '–' + coverage.to + '), страницы ' + (search.pages?.length ?? 0) + ', запросы ' + (search.queries?.length ?? 0));
  return { search, partialFailure };
}

type ItemsPart = { items: DailyItem[]; coverage: Coverage; partial: boolean };

/**
 * Режет строки на части по целым дням. Отрезки частей идут встык и вместе дают исходное
 * покрытие: каждая часть заменяет строки только своих дней. День, который сам больше предела
 * сайта, делится внутри дня, и его части неполные — целиком такой день не проверить.
 */
export function splitItems(items: DailyItem[], coverage: Coverage, perPost = ITEMS_PER_POST, siteMax = SITE_MAX_ITEMS): ItemsPart[] {
  const byDay = new Map<string, DailyItem[]>();
  for (const it of items) {
    const list = byDay.get(it.day);
    if (list) list.push(it); else byDay.set(it.day, [it]);
  }
  const parts: ItemsPart[] = [];
  let from = coverage.from;
  let buf: DailyItem[] = [];
  let last = '';
  const flush = () => {
    if (buf.length === 0) return;
    parts.push({ items: buf, coverage: { from, to: last }, partial: false });
    from = shiftDay(last, 1);
    buf = [];
  };
  for (const day of [...byDay.keys()].sort()) {
    const rows = byDay.get(day)!;
    if (buf.length + rows.length > perPost) flush();
    if (rows.length > siteMax) {
      for (let i = 0; i < rows.length; i += perPost) parts.push({ items: rows.slice(i, i + perPost), coverage: { from: day, to: day }, partial: true });
      from = shiftDay(day, 1);
      continue;
    }
    buf = buf.concat(rows);
    last = day;
  }
  if (buf.length > 0) { last = coverage.to; flush(); }
  return parts;
}

/** Одна выгрузка — один запрос к сайту, а большая — итоги по дням и следом части строк. */
export function splitSearch(search: SearchPayload, perPost = ITEMS_PER_POST): SearchPayload[] {
  const { pages, pages_coverage, pages_partial, queries, queries_coverage, queries_partial, ...base } = search;
  if ((pages?.length ?? 0) <= perPost && (queries?.length ?? 0) <= perPost) return [search];
  const out: SearchPayload[] = [base];
  if (pages && pages_coverage) {
    for (const p of splitItems(pages, pages_coverage, perPost)) {
      out.push({ ...base, coverage: p.coverage, days: [], pages: p.items, pages_coverage: p.coverage, ...(pages_partial || p.partial ? { pages_partial: true } : {}) });
    }
  }
  if (queries && queries_coverage) {
    for (const p of splitItems(queries, queries_coverage, perPost)) {
      out.push({ ...base, coverage: p.coverage, days: [], queries: p.items, queries_coverage: p.coverage, ...(queries_partial || p.partial ? { queries_partial: true } : {}) });
    }
  }
  return out;
}

async function wm(fetcher: Fetcher, token: string, path: string, payload?: unknown): Promise<unknown> {
  const res = await fetcher(WEBMASTER_API + path, {
    headers: { Authorization: 'OAuth ' + token, Accept: 'application/json', ...(payload === undefined ? {} : { 'Content-Type': 'application/json' }) },
    ...(payload === undefined ? {} : { method: 'POST' as const, body: JSON.stringify(payload) }),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error('HTTP ' + res.status + ' от Вебмастера на ' + path.replace(/\/user\/\d+/, '/user/{u}').split('?')[0]);
  return body;
}

interface ApiAnalyticsRow { text_indicator?: { value?: unknown }; statistics?: Array<{ date?: unknown; field?: unknown; value?: unknown }> }

async function wmAnalytics(fetcher: Fetcher, token: string, h: string, kind: 'URL' | 'QUERY') {
  const rows: ApiAnalyticsRow[] = [];
  let count: number | null = null;
  for (let offset = 0; offset < WM_MAX_ROWS; offset += WM_PAGE) {
    const body = (await wm(fetcher, token, h + '/query-analytics/list', { offset, limit: WM_PAGE, device_type_indicator: 'ALL', text_indicator: kind })) as { count?: unknown; text_indicator_to_statistics?: ApiAnalyticsRow[] };
    const page = Array.isArray(body?.text_indicator_to_statistics) ? body.text_indicator_to_statistics : [];
    if (typeof body?.count === 'number') count = body.count;
    rows.push(...page);
    if (page.length < WM_PAGE || (count !== null && rows.length >= count)) return { rows, truncated: false };
  }
  return { rows, truncated: true };
}

export async function buildYandexPayload(fetcher: Fetcher, token: string, today: string, notes: string[]): Promise<{ search: SearchPayload | null; partialFailure: boolean }> {
  let partialFailure = false;
  const user = (await wm(fetcher, token, '/user')) as { user_id?: number };
  if (typeof user?.user_id !== 'number') throw new Error('Вебмастер не назвал user_id');
  const u = '/user/' + user.user_id;
  const hosts = (await wm(fetcher, token, u + '/hosts')) as { hosts?: Array<{ host_id: string; ascii_host_url: string }> };
  const site = (hosts.hosts ?? []).find((x) => x.ascii_host_url === 'https://vedarai.ru/');
  if (!site) throw new Error('https-версии vedarai.ru нет в Вебмастере');
  const h = u + '/hosts/' + encodeURIComponent(site.host_id);
  const ind = 'query_indicator=TOTAL_SHOWS&query_indicator=TOTAL_CLICKS&query_indicator=AVG_SHOW_POSITION';
  const history = yandexDailyFromHistory(await wm(fetcher, token, h + '/search-queries/all/history?' + ind + '&date_from=' + shiftDay(today, -400) + '&date_to=' + today));
  if (!history.coverage || history.days.length === 0) { notes.push('история без дней со средней позицией — не отправляется'); return { search: null, partialFailure }; }
  const search: SearchPayload = { engine: 'yandex', coverage: history.coverage, days: history.days };
  for (const [kind, plural] of [['URL', 'pages'], ['QUERY', 'queries']] as const) {
    try {
      const a = await wmAnalytics(fetcher, token, h, kind);
      const c = yandexItemsFromAnalytics(a.rows, kind);
      if (!c.coverage || c.items.length === 0) { notes.push('выгрузка ' + plural + ' пустая — не отправляется'); continue; }
      if (plural === 'pages') { search.pages = c.items; search.pages_coverage = c.coverage; if (a.truncated) search.pages_partial = true; }
      else { search.queries = c.items; search.queries_coverage = c.coverage; if (a.truncated) search.queries_partial = true; }
      if (a.truncated) notes.push('выгрузка ' + plural + ' неполная, отправляется как partial');
    } catch (e) {
      partialFailure = true;
      notes.push('выгрузка ' + plural + ' не удалась (' + (e instanceof Error ? e.message : String(e)) + '), её покрытие не меняется');
    }
  }
  notes.push('дни ' + history.days.length + ' (' + history.coverage.from + '–' + history.coverage.to + '), страницы ' + (search.pages?.length ?? 0) + ', запросы ' + (search.queries?.length ?? 0)
    + (history.dropped_tail.length ? '; хвостовых нулей без данных не записано: ' + history.dropped_tail.length : ''));
  return { search, partialFailure };
}

export async function buildMetrikaPayload(fetcher: Fetcher, token: string, today: string, notes: string[]): Promise<{ coverage: Coverage; rows: Array<{ day: string; source: string; visits: number }> }> {
  const from = shiftDay(today, -400);
  const lastFull = shiftDay(today, -1);
  const url = METRIKA_STAT_API + '?ids=' + METRIKA_COUNTER + '&metrics=ym:s:visits&dimensions=ym:s:lastsignSourceEngine,ym:s:date&date1=' + from + '&date2=' + lastFull + '&limit=100000&accuracy=full';
  const res = await fetcher(url, { headers: { Authorization: 'OAuth ' + token, Accept: 'application/json' } });
  const body = (await res.json().catch(() => null)) as { data?: unknown; total_rows?: unknown } | null;
  if (!res.ok) throw new Error('HTTP ' + res.status + ' от Метрики');
  if (!body || typeof body !== 'object' || !Array.isArray(body.data)) throw new Error('некорректный ответ Метрики: нет массива data');
  if (typeof body.total_rows === 'number' && body.total_rows > body.data.length) throw new Error('ответ Метрики обрезан: строк ' + body.data.length + ' из ' + body.total_rows);
  const rows: Array<{ day: string; source: string; visits: number }> = [];
  for (const row of body.data as Array<{ dimensions?: Array<{ name?: unknown }>; metrics?: unknown[] }>) {
    const source = row.dimensions?.[0]?.name;
    const d = typeof row.dimensions?.[1]?.name === 'string' ? (row.dimensions[1].name as string).slice(0, 10) : null;
    const v = row.metrics?.[0];
    if (typeof source !== 'string' || !isDay(d) || typeof v !== 'number' || !AI_REFERRAL.test(source)) continue;
    if (d < from || d > lastFull) continue;
    rows.push({ day: d, source: source.slice(0, 200), visits: Math.round(v) });
  }
  notes.push('переходов из ИИ строк ' + rows.length + ', покрытие ' + from + '–' + lastFull + (rows.length === 0 ? ' (корректный ответ без переходов из ИИ)' : ''));
  return { coverage: { from, to: lastFull }, rows };
}

export interface AutoOptions {
  env: Env;
  today: string;
  fetcher: Fetcher;
  dryRun?: boolean;
  siteFetch?: typeof fetch;
  log?: (line: string) => void;
}

export async function runDailyAuto(opts: AutoOptions): Promise<AutoResult> {
  const outcomes: SourceOutcome[] = [];
  const dry = opts.dryRun === true;
  const secret = (opts.env.CRON_SECRET ?? '').trim();
  const post = async (payload: unknown) => {
    const res = await (opts.siteFetch ?? fetch)(SITE_ORIGIN + DAILY_PATH, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + secret },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(120_000),
    });
    const body = (await res.json().catch(() => null)) as { error?: string; data?: unknown } | null;
    if (!res.ok) throw new Error('запись на сайт: HTTP ' + res.status + (body?.error ? ': ' + body.error : ''));
    return body?.data;
  };
  const finish = async (source: SourceOutcome['source'], payloads: unknown[] | null, notes: string[], failed: boolean) => {
    if (payloads === null) { outcomes.push({ source, state: failed ? 'failed' : 'skipped_no_key', text: notes.join('; ') }); return; }
    if (dry) { outcomes.push({ source, state: failed ? 'failed' : 'dry', text: notes.join('; ') + '; пробный запуск, не записано' }); return; }
    if (!secret) { outcomes.push({ source, state: 'failed', text: notes.join('; ') + '; нет CRON_SECRET — не записано' }); return; }
    const saved: Record<string, number> = {};
    let done = 0;
    const parts = () => (payloads.length > 1 ? ' (частей ' + done + ' из ' + payloads.length + ')' : '');
    try {
      for (const payload of payloads) {
        for (const [k, v] of Object.entries((await post(payload)) ?? {})) if (typeof v === 'number') saved[k] = (saved[k] ?? 0) + v;
        done += 1;
      }
      outcomes.push({ source, state: failed ? 'failed' : 'written', text: notes.join('; ') + '; записано ' + JSON.stringify(saved) + parts() });
    } catch (e) {
      const before = done > 0 ? '; до сбоя записано ' + JSON.stringify(saved) + parts() : '';
      outcomes.push({ source, state: 'failed', text: notes.join('; ') + before + '; ' + (e instanceof Error ? e.message : String(e)) });
    }
  };

  // Google
  {
    const notes: string[] = [];
    if (!googleCredentialKind(opts.env)) {
      outcomes.push({ source: 'google', state: 'skipped_no_key', text: 'нет ключа Google (GSC_SERVICE_ACCOUNT_JSON или GSC_OAUTH_CLIENT_ID + GSC_OAUTH_CLIENT_SECRET + GSC_OAUTH_REFRESH_TOKEN) — сохранённые данные не тронуты' });
    } else {
      try {
        const token = await googleAccessToken(opts.env, opts.fetcher);
        const r = await buildGooglePayload(opts.fetcher, token, opts.today, notes);
        await finish('google', r.search ? splitSearch(r.search).map((search) => ({ source: 'gsc-daily-auto', search })) : null, notes, r.partialFailure);
        if (!r.search) outcomes[outcomes.length - 1].state = 'failed';
      } catch (e) {
        outcomes.push({ source: 'google', state: 'failed', text: 'не собран — ' + (e instanceof Error ? e.message : String(e)) + '; сохранённые данные не тронуты' });
      }
    }
  }

  // Яндекс Вебмастер
  {
    const notes: string[] = [];
    const tok = firstEnv(opts.env, ['YANDEX_WEBMASTER_TOKEN', 'YANDEX_OAUTH_TOKEN']);
    if (!tok) {
      outcomes.push({ source: 'yandex', state: 'skipped_no_key', text: 'нет токена Вебмастера (YANDEX_WEBMASTER_TOKEN) — сохранённые данные не тронуты' });
    } else {
      try {
        const r = await buildYandexPayload(opts.fetcher, tok.value, opts.today, notes);
        notes.unshift('токен ' + tok.name);
        await finish('yandex', r.search ? splitSearch(r.search).map((search) => ({ source: 'seo-geo-daily-auto', search })) : null, notes, r.partialFailure);
        if (!r.search) outcomes[outcomes.length - 1].state = 'failed';
      } catch (e) {
        outcomes.push({ source: 'yandex', state: 'failed', text: 'не собран — ' + (e instanceof Error ? e.message : String(e)) + '; сохранённые данные не тронуты' });
      }
    }
  }

  // Метрика
  {
    const notes: string[] = [];
    const tok = firstEnv(opts.env, ['YANDEX_METRIKA_TOKEN', 'YANDEX_OAUTH_TOKEN']);
    if (!tok) {
      outcomes.push({ source: 'metrika', state: 'skipped_no_key', text: 'нет токена Метрики (YANDEX_METRIKA_TOKEN или YANDEX_OAUTH_TOKEN) — сохранённые данные не тронуты' });
    } else {
      try {
        const a = await buildMetrikaPayload(opts.fetcher, tok.value, opts.today, notes);
        notes.unshift('токен ' + tok.name);
        await finish('metrika', [{ source: 'metrika-auto', ai_referrals: a }], notes, false);
      } catch (e) {
        outcomes.push({ source: 'metrika', state: 'failed', text: 'не собрана — ' + (e instanceof Error ? e.message : String(e)) + '; сохранённые данные не тронуты' });
      }
    }
  }

  const ok = outcomes.length > 0 && outcomes.every((o) => o.state === 'written' || o.state === 'dry' || o.state === 'skipped_no_key');
  return { ok, outcomes };
}

const SOURCE_LABEL = { google: 'Google', yandex: 'Яндекс', metrika: 'Метрика' } as const;

/** Отсутствие ключа — предупреждение; остальные несобранные источники — ошибка. */
export function finishDailyAuto(result: AutoResult, log: (line: string) => void = console.log): 0 | 1 {
  for (const o of result.outcomes) {
    if (o.state === 'skipped_no_key') log('::warning::' + SOURCE_LABEL[o.source] + ': не собрано — ' + o.text);
    else if (o.state !== 'written' && o.state !== 'dry') log('::error::' + SOURCE_LABEL[o.source] + ': ' + o.text);
  }
  return result.ok && result.outcomes.every((o) => o.state === 'written' || o.state === 'dry' || o.state === 'skipped_no_key') ? 0 : 1;
}
