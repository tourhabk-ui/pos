/**
 * Дневная статистика Яндекса и переходы из ИИ → POST /api/admin/seo-geo/daily.
 *
 * На проде токена Вебмастера нет, у раннера переписи нет базы. Поэтому раннер
 * читает дневную историю сам и кладёт её на сайт запросом с CRON_SECRET.
 * Дни после последнего дня со средней позицией Яндекс отдаёт нулями, хотя данных
 * за них ещё нет: такие хвостовые нули не записываются, покрытие кончается
 * последним днём со средней позицией.
 */
import type { Fetcher } from '@/lib/seo/webmaster-census';
import { SITE_ORIGIN } from './words';

const WEBMASTER_API = 'https://api.webmaster.yandex.net/v4';
const METRIKA_STAT_API = 'https://api-metrika.yandex.net/stat/v1/data';
export const METRIKA_COUNTER = 114292233;
const DAILY_PATH = '/api/admin/seo-geo/daily';

type Point = { date?: unknown; value?: unknown };
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const dayOf = (v: unknown): string | null => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);

export interface DailyDay { day: string; impressions: number | null; clicks: number | null; avg_position: number | null }

/** Дневные точки из search-queries/all/history без хвостовых нулей ещё не отданных дней. */
export function yandexDailyFromHistory(body: unknown): { days: DailyDay[]; coverage: { from: string; to: string } | null; dropped_tail: string[] } {
  const ind = ((body as { indicators?: Record<string, Point[]> } | null)?.indicators ?? {}) as Record<string, Point[]>;
  const map = (key: string) => {
    const m = new Map<string, number>();
    for (const p of Array.isArray(ind[key]) ? ind[key] : []) {
      const d = dayOf(p?.date); const v = num(p?.value);
      if (d && v !== null) m.set(d, v);
    }
    return m;
  };
  const shows = map('TOTAL_SHOWS');
  const clicks = map('TOTAL_CLICKS');
  const pos = map('AVG_SHOW_POSITION');
  const positioned = [...pos.keys()].sort();
  if (positioned.length === 0) return { days: [], coverage: null, dropped_tail: [] };
  const last = positioned[positioned.length - 1];
  const all = [...shows.keys()].sort();
  const dropped_tail = all.filter((d) => d > last);
  const kept = all.filter((d) => d <= last);
  const days = kept.map((day) => ({
    day,
    impressions: shows.get(day) ?? null,
    clicks: clicks.has(day) ? clicks.get(day)! : null,
    avg_position: pos.has(day) ? Math.round(pos.get(day)! * 100) / 100 : null,
  }));
  return { days, coverage: kept.length ? { from: kept[0], to: last } : null, dropped_tail };
}

export interface DailyItem { day: string; item: string; impressions: number | null; clicks: number | null; avg_position: number | null }

interface ApiAnalyticsRow { text_indicator?: { value?: unknown }; statistics?: Array<{ date?: unknown; field?: unknown; value?: unknown }> }

/** Строки query-analytics/list по дням. */
export function yandexItemsFromAnalytics(rows: ApiAnalyticsRow[], kind: 'URL' | 'QUERY'): { items: DailyItem[]; coverage: { from: string; to: string } | null } {
  const items: DailyItem[] = [];
  const dates = new Set<string>();
  for (const r of rows) {
    const raw = typeof r.text_indicator?.value === 'string' ? r.text_indicator.value : null;
    if (!raw) continue;
    const item = kind === 'URL' && !/^https?:\/\//i.test(raw) ? `${SITE_ORIGIN}${raw.startsWith('/') ? '' : '/'}${raw}` : raw;
    const byDay = new Map<string, DailyItem>();
    for (const s of Array.isArray(r.statistics) ? r.statistics : []) {
      const d = dayOf(s?.date);
      if (!d) continue;
      dates.add(d);
      const it = byDay.get(d) ?? { day: d, item: item.slice(0, 2000), impressions: null, clicks: null, avg_position: null };
      const v = num(s?.value);
      if (s?.field === 'IMPRESSIONS') it.impressions = v;
      if (s?.field === 'CLICKS') it.clicks = v;
      if (s?.field === 'POSITION') it.avg_position = v === null ? null : Math.round(v * 100) / 100;
      byDay.set(d, it);
    }
    items.push(...byDay.values());
  }
  const sorted = [...dates].sort();
  return { items, coverage: sorted.length ? { from: sorted[0], to: sorted[sorted.length - 1] } : null };
}

/** Источники переходов, которые считаются ИИ-ассистентами. */
export const AI_REFERRAL = /chatgpt|openai|perplexity|alice\.yandex|ya\.ru\/alice|gemini|bard|claude|copilot|deepseek|grok|gigachat|you\.com|mistral|phind|neuro/i;

export function aiReferralsFromMetrika(body: unknown): Array<{ day: string; source: string; visits: number }> {
  const data = (body as { data?: Array<{ dimensions?: Array<{ name?: unknown }>; metrics?: unknown[] }> } | null)?.data ?? [];
  const out: Array<{ day: string; source: string; visits: number }> = [];
  for (const row of data) {
    const source = typeof row.dimensions?.[0]?.name === 'string' ? row.dimensions[0].name : null;
    const day = dayOf(row.dimensions?.[1]?.name);
    const visits = num(row.metrics?.[0]);
    if (!source || !day || visits === null || !AI_REFERRAL.test(source)) continue;
    out.push({ day, source: source.slice(0, 200), visits: Math.round(visits) });
  }
  return out;
}

async function wm(fetcher: Fetcher, token: string, path: string, payload?: unknown): Promise<unknown> {
  const res = await fetcher(`${WEBMASTER_API}${path}`, {
    headers: { Authorization: `OAuth ${token}`, Accept: 'application/json', ...(payload === undefined ? {} : { 'Content-Type': 'application/json' }) },
    ...(payload === undefined ? {} : { method: 'POST' as const, body: JSON.stringify(payload) }),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`HTTP ${res.status} на ${path.replace(/\/user\/\d+/, '/user/{u}')}`);
  return body;
}

async function analyticsRows(fetcher: Fetcher, token: string, h: string, kind: 'URL' | 'QUERY'): Promise<{ rows: ApiAnalyticsRow[]; truncated: boolean }> {
  const rows: ApiAnalyticsRow[] = [];
  let truncated = true;
  for (let offset = 0; offset < 5000; offset += 500) {
    const body = await wm(fetcher, token, `${h}/query-analytics/list`, { offset, limit: 500, device_type_indicator: 'ALL', text_indicator: kind }) as { count?: unknown; text_indicator_to_statistics?: ApiAnalyticsRow[] };
    const page = Array.isArray(body?.text_indicator_to_statistics) ? body.text_indicator_to_statistics : [];
    rows.push(...page);
    if (page.length < 500 || (typeof body?.count === 'number' && rows.length >= body.count)) { truncated = false; break; }
  }
  // Упёрлись в предел 5000 строк: выгрузка неполная, её нельзя считать полной заменой сохранённых строк.
  return { rows, truncated };
}

const shift = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export interface CollectResult { ok: boolean; text: string }

/** Собирает дневные данные Яндекса и Метрики и отправляет их на сайт. Ничего не пишет в сами сервисы. */
export async function collectAndPostDaily(opts: { token: string; secret: string; today: string; fetcher: Fetcher; siteFetch?: typeof fetch }): Promise<CollectResult> {
  const notes: string[] = [];
  let ok = true;
  const post = async (payload: unknown) => {
    const res = await (opts.siteFetch ?? fetch)(`${SITE_ORIGIN}${DAILY_PATH}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opts.secret}` },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(60_000),
    });
    const body = (await res.json().catch(() => null)) as { error?: string; data?: unknown } | null;
    if (!res.ok) throw new Error(`HTTP ${res.status}${body?.error ? `: ${body.error}` : ''}`);
    return body?.data;
  };

  try {
    const user = await wm(opts.fetcher, opts.token, '/user') as { user_id?: number };
    if (typeof user?.user_id !== 'number') throw new Error('Вебмастер не назвал user_id');
    const u = `/user/${user.user_id}`;
    const hosts = await wm(opts.fetcher, opts.token, `${u}/hosts`) as { hosts?: Array<{ host_id: string; ascii_host_url: string }> };
    const site = (hosts.hosts ?? []).find((x) => x.ascii_host_url === 'https://vedarai.ru/');
    if (!site) throw new Error('https-версии vedarai.ru нет в Вебмастере');
    const h = `${u}/hosts/${encodeURIComponent(site.host_id)}`;
    const indicators = ['TOTAL_SHOWS', 'TOTAL_CLICKS', 'AVG_SHOW_POSITION'].map((i) => `query_indicator=${i}`).join('&');
    const history = yandexDailyFromHistory(await wm(opts.fetcher, opts.token, `${h}/search-queries/all/history?${indicators}&date_from=${shift(opts.today, -400)}&date_to=${opts.today}`));
    if (!history.coverage) throw new Error('история показов без дней со средней позицией');
    const [pages, queries] = await Promise.all([
      analyticsRows(opts.fetcher, opts.token, h, 'URL').then((r) => ({ ...yandexItemsFromAnalytics(r.rows, 'URL'), truncated: r.truncated })).catch(() => null),
      analyticsRows(opts.fetcher, opts.token, h, 'QUERY').then((r) => ({ ...yandexItemsFromAnalytics(r.rows, 'QUERY'), truncated: r.truncated })).catch(() => null),
    ]);
    // Страницы и запросы отправляются каждая со своим покрытием и только если её выгрузка удалась:
    // упавшая выгрузка не должна помечать свой вид строк покрытым.
    const payload = {
      source: 'webmaster-census',
      search: {
        engine: 'yandex',
        coverage: history.coverage,
        days: history.days,
        ...(pages?.coverage ? { pages_coverage: pages.coverage, pages: pages.items, ...(pages.truncated ? { pages_partial: true } : {}) } : {}),
        ...(queries?.coverage ? { queries_coverage: queries.coverage, queries: queries.items, ...(queries.truncated ? { queries_partial: true } : {}) } : {}),
      },
    };
    const saved = await post(payload);
    const failed = [!pages ? 'страницы' : null, !queries ? 'запросы' : null].filter(Boolean);
    notes.push(`Яндекс по дням ${history.coverage.from}–${history.coverage.to}: ${JSON.stringify(saved)}${history.dropped_tail.length ? `; хвостовых нулей без данных не записано: ${history.dropped_tail.length}` : ''}${failed.length ? '; не выгружены ' + failed.join(' и ') + ', их покрытие не менялось' : ''}`);
    if (failed.length) ok = false;
  } catch (err) {
    ok = false;
    notes.push(`Яндекс по дням не записан: ${err instanceof Error ? err.message : String(err)}`);
  }

  try {
    const from = shift(opts.today, -400);
    const url = `${METRIKA_STAT_API}?ids=${METRIKA_COUNTER}&metrics=ym:s:visits&dimensions=ym:s:lastsignSourceEngine,ym:s:date&date1=${from}&date2=${opts.today}&limit=100000&accuracy=full`;
    const res = await opts.fetcher(url, { headers: { Authorization: `OAuth ${opts.token}`, Accept: 'application/json' } });
    const body = await res.json().catch(() => null);
    if (!res.ok) throw new Error(`HTTP ${res.status} от Метрики`);
    // Ответ без массива data — некорректный: не записываем его как «переходов из ИИ нет».
    if (!body || typeof body !== 'object' || !Array.isArray((body as { data?: unknown }).data)) throw new Error('некорректный ответ Метрики: нет массива data');
    const rows = aiReferralsFromMetrika(body);
    const saved = await post({ source: 'webmaster-census', ai_referrals: { coverage: { from, to: opts.today }, rows } });
    notes.push(`Переходы из ИИ (Метрика): строк ${rows.length}, ${JSON.stringify(saved)}`);
  } catch (err) {
    ok = false;
    notes.push(`Переходы из ИИ не записаны: ${err instanceof Error ? err.message : String(err)}`);
  }
  return { ok, text: notes.join('. ') };
}
