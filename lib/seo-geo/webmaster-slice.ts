/**
 * Перепись Вебмастера → замер рабочего места Сыщика.
 *
 * На проде токена Вебмастера нет, у раннера нет базы: срез уходит на сайт
 * запросом POST с CRON_SECRET. Не прочиталось — «не измерено» с причиной, а не
 * нули: 26.11 Яндекс отвечал HOST_NOT_LOADED на все разделы.
 */
import type { CensusResult } from '@/lib/seo/webmaster-census';
import { censusOutcome } from '@/lib/seo/webmaster-census-report';
import { parseMeasurement, type MeasurementInput } from './schema';
import { SITE_ORIGIN } from './words';

export const WEBMASTER_CAPTURE = 'API Яндекс Вебмастера, популярные запросы';
const MEASUREMENTS_PATH = '/api/admin/seo-geo/measurements';

export function webmasterMeasurement(r: CensusResult, opts: { today: string; days: number }): MeasurementInput {
  const base = {
    kind: 'search', engine: 'yandex', measured_on: opts.today, capture_path: WEBMASTER_CAPTURE, source_routine: 'webmaster-census',
  };
  const q = r.queries;
  const site = r.hosts?.ok ? r.hosts.data.site : null;
  const reason = q?.ok
    // http-версия сайта пуста по построению: её нули — не показы Ведара.
    ? (site?.url.startsWith('https://') ? null : 'В Вебмастере добавлена только http-версия сайта')
    : q ? `Запросы не прочитались: ${q.error}` : censusOutcome(r).message;
  let raw: unknown = { ...base, status: 'not_measured', status_reason: (reason ?? '').slice(0, 500) };
  if (reason === null && q?.ok) {
    const { top, total } = q.data;
    // Итог — только когда список полный: сумма по части запросов не равна показам сайта.
    const whole = total === top.length;
    // Хоть у одного запроса числа нет — итог неизвестен, а не меньше.
    const sum = (pick: (t: (typeof top)[number]) => number | null) =>
      top.reduce<number | null>((s, t) => { const v = pick(t); return s === null || v === null ? null : s + v; }, 0);
    raw = {
      ...base, status: 'measured', window_days: opts.days,
      impressions: whole ? sum((t) => t.shows) : null,
      clicks: whole ? sum((t) => t.clicks) : null,
      queries: top.filter((t) => t.query?.trim()).map((t) => ({ query: t.query.trim().slice(0, 1000), impressions: t.shows, clicks: t.clicks, position: t.show_pos })),
    };
  }
  let parsed = parseMeasurement(raw);
  // Ответ Яндекса не лёг в формат — это «не измерено» с причиной, а не упавший прогон.
  if (!parsed.ok) parsed = parseMeasurement({ ...base, status: 'not_measured', status_reason: `Ответ Вебмастера не разобран: ${parsed.error}`.slice(0, 500) });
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
