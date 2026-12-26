/**
 * Перепись Вебмастера → замер рабочего места Сыщика.
 *
 * На проде токена Вебмастера нет, у раннера нет базы: срез уходит на сайт
 * запросом POST с CRON_SECRET. Не прочиталось — «не измерено» с причиной, а не
 * нули: 26.11 Яндекс отвечал HOST_NOT_LOADED на все разделы.
 *
 * 26.12 (прогон 8): `search-queries/popular` вернул «запросов всего: 0», и в
 * журнал ушёл измеренный ноль при 15 415 показах в истории. Теперь итоги —
 * из `search-queries/all/history`, строки запросов и страниц — из
 * `query-analytics/list`. Пустой `popular` на замер больше не влияет.
 */
import type { AnalyticsList, CensusResult, Section } from '@/lib/seo/webmaster-census';
import { censusOutcome } from '@/lib/seo/webmaster-census-report';
import { parseMeasurement, type MeasurementInput } from './schema';
import { SITE_ORIGIN } from './words';

export const WEBMASTER_CAPTURE = 'API Яндекс Вебмастера: итоги search-queries/all/history, строки query-analytics/list';
const MEASUREMENTS_PATH = '/api/admin/seo-geo/measurements';

const day = (v: string | null | undefined) => (v ? v : '?');

/** Способ съёма с окнами: итоги — за окно переписи, строки — за окно, которое отдал сам Яндекс. */
export function webmasterCapture(days: number, lists: Array<Section<AnalyticsList> | undefined>): string {
  const ok = lists.filter((l): l is { ok: true; data: AnalyticsList } => Boolean(l?.ok)).map((l) => l.data);
  const from = ok.map((l) => l.date_from).filter((d): d is string => Boolean(d)).sort()[0];
  const to = ok.map((l) => l.date_to).filter((d): d is string => Boolean(d)).sort().pop();
  const rows = from || to ? `строки query-analytics/list за ${day(from)} — ${day(to)}` : 'строки query-analytics/list';
  return `API Яндекс Вебмастера: итоги search-queries/all/history за ${days} дн.; ${rows}`.slice(0, 200);
}

/** Адрес страницы из аналитики: там путь (`/flights`), в замере — полный адрес. */
function pageUrl(value: string): string {
  if (/^https?:\/\//i.test(value)) return value;
  return `${SITE_ORIGIN}${value.startsWith('/') ? '' : '/'}${value}`;
}

export function webmasterMeasurement(r: CensusResult, opts: { today: string; days: number }): MeasurementInput {
  const site = r.hosts?.ok ? r.hosts.data.site : null;
  const base = {
    kind: 'search', engine: 'yandex', measured_on: opts.today,
    capture_path: webmasterCapture(opts.days, [r.analytics_queries, r.analytics_pages]),
    source_routine: 'webmaster-census',
  };
  const notMeasured = (reason: string): unknown => ({ ...base, status: 'not_measured', status_reason: (reason || 'причина не названа').slice(0, 500) });

  let raw: unknown;
  if (!site) {
    raw = notMeasured(censusOutcome(r).message);
  } else if (!site.url.startsWith('https://')) {
    // http-версия сайта пуста по построению: её нули — не показы Ведара.
    raw = notMeasured('В Вебмастере добавлена только http-версия сайта');
  } else if (!r.history) {
    raw = notMeasured('История показов Вебмастера не читалась');
  } else if (!r.history.ok) {
    raw = notMeasured(`История показов не прочиталась: ${r.history.error}`);
  } else {
    const { impressions, clicks, avg_position } = r.history.data;
    const queries = r.analytics_queries?.ok ? r.analytics_queries.data.rows : [];
    const pages = r.analytics_pages?.ok ? r.analytics_pages.data.rows : [];
    const failed = [
      r.analytics_queries && !r.analytics_queries.ok ? `запросы: ${r.analytics_queries.error}` : null,
      r.analytics_pages && !r.analytics_pages.ok ? `страницы: ${r.analytics_pages.error}` : null,
      !r.analytics_queries ? 'запросы: не читались' : null,
      !r.analytics_pages ? 'страницы: не читались' : null,
    ].filter((s): s is string => s !== null);
    if (impressions === null && clicks === null && queries.length === 0 && pages.length === 0) {
      raw = notMeasured('История показов без чисел, строк аналитики нет');
    } else if (queries.length === 0 && pages.length === 0 && (impressions ?? 0) > 0) {
      // Пустые строки при показах в истории — пробел источника, а не отсутствие спроса.
      raw = notMeasured(`Строки запросов и страниц пусты, хотя история показывает ${impressions} показов${failed.length ? ` (${failed.join('; ')})` : ''}`);
    } else {
      raw = {
        ...base, status: 'measured', window_days: opts.days,
        impressions, clicks, avg_position,
        queries: queries.map((q) => ({ query: q.value.slice(0, 1000), impressions: q.impressions, clicks: q.clicks, position: q.position })),
        pages: pages.map((p) => ({ url: pageUrl(p.value).slice(0, 2000), impressions: p.impressions, clicks: p.clicks, position: p.position })),
      };
    }
  }
  let parsed = parseMeasurement(raw);
  // Ответ Яндекса не лёг в формат — это «не измерено» с причиной, а не упавший прогон.
  if (!parsed.ok) parsed = parseMeasurement({ ...(notMeasured('') as object), status_reason: `Ответ Вебмастера не разобран: ${parsed.error}`.slice(0, 500) });
  if (!parsed.ok) throw new Error(`срез Вебмастера не в формате замера: ${parsed.error}`);
  return parsed.data;
}

export type PostResult = { ok: true; text: string } | { ok: false; error: string };

export async function postMeasurement(m: MeasurementInput, secret: string, fetchImpl: typeof fetch = fetch): Promise<PostResult> {
  try {
    const res = await fetchImpl(`${SITE_ORIGIN}${MEASUREMENTS_PATH}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${secret}` },
      body: JSON.stringify(m),
      signal: AbortSignal.timeout(30_000),
    });
    const body = (await res.json().catch(() => null)) as { error?: string; data?: { outcome?: string; id?: number; status?: string } } | null;
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}${body?.error ? `: ${body.error}` : ''}` };
    return { ok: true, text: `замер №${body?.data?.id} (${body?.data?.outcome}, ${body?.data?.status})` };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
