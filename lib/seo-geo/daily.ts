/**
 * Счёт аналитической сводки /hub/admin/seo-geo по дневной статистике. Без базы:
 * файл читает браузер.
 *
 * Период в режиме одного поисковика — N последних дней, которые есть у него
 * самого: Google показывается до своего последнего дня, Яндекс — до своего.
 * Общий конец (меньший из последних дней Google и Яндекса) используется только
 * в режиме «Оба», где оба поисковика стоят на одних датах. Прошлый период —
 * N дней перед текущим. Даты каждого режима подписаны на экране.
 *
 * День без строки внутри покрытия Google — день без показов (Search Console не
 * отдаёт дни с нулём показов). У Яндекса дни приходят явно, поэтому пропуск
 * внутри покрытия остаётся пропуском. Вне покрытия день — «нет данных».
 * Итог периода считается, только если известен каждый его день; иначе «нет данных».
 */
import type { AiReferralRow, CompactMoversBundle, CoverageKey, CoverageRow, DailyItemRow, DailySearchRow, DailyStats, ItemChange, ItemDimension, MoversBundle, MoversResult, MoversWindow, PeriodKey, SearchEngineKey } from './daily-types';

export const PERIODS = [7, 28, 90] as const;
export type PeriodDays = (typeof PERIODS)[number];
export type Metric = 'impressions' | 'clicks' | 'ctr' | 'position';

const DAY_MS = 86_400_000;
export const addDays = (iso: string, n: number): string => new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
export const daysBetween = (a: string, b: string): number => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
export function dayRange(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

export interface CoverageSpan { from: string; to: string }
export interface Coverage { from: string; to: string; note: string | null; spans: CoverageSpan[] }
/** Покрытие источника: from..to — отрезок, который кончается позже; spans — все известные отрезки. */
export const coverageOf = (rows: CoverageRow[], key: CoverageKey): Coverage | null => {
  const r = rows.find((c) => c.source_key === key);
  if (!r) return null;
  const spans = r.spans && r.spans.length ? r.spans : [{ from: r.coverage_from, to: r.coverage_to }];
  return { from: r.coverage_from, to: r.coverage_to, note: r.note, spans };
};
export const inCoverage = (cov: Coverage | null, day: string): boolean => cov !== null && cov.spans.some((sp) => day >= sp.from && day <= sp.to);
/** Весь отрезок лежит внутри одного известного отрезка покрытия. */
export const spanCovered = (cov: Coverage | null, from: string, to: string): boolean => cov !== null && cov.spans.some((sp) => from >= sp.from && to <= sp.to);

/** Отрезки после добавления новой выгрузки: пересекающиеся и примыкающие сливаются, отделённые разрывом сохраняются отдельно. */
export function mergeSpans(spans: CoverageSpan[], next: CoverageSpan): CoverageSpan[] {
  const all = [...spans, next].sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
  const out: CoverageSpan[] = [];
  for (const sp of all) {
    const last = out[out.length - 1];
    if (last && sp.from <= addDays(last.to, 1)) last.to = last.to > sp.to ? last.to : sp.to;
    else out.push({ from: sp.from, to: sp.to });
  }
  return out;
}

export interface PeriodWindow {
  days: PeriodDays;
  from: string;
  to: string;
  prevFrom: string;
  prevTo: string;
}

export function windowEnding(to: string, days: PeriodDays): PeriodWindow {
  const from = addDays(to, -(days - 1));
  return { days, from, to, prevFrom: addDays(from, -days), prevTo: addDays(from, -1) };
}

/** Общий конец периода: меньший из последних дней покрытия поисковиков. Только для режима «Оба». null — дневных данных нет ни у одного. */
export function periodWindow(stats: DailyStats, days: PeriodDays): PeriodWindow | null {
  const ends = (['google', 'yandex'] as const).map((e) => coverageOf(stats.coverage, e)?.to).filter((d): d is string => !!d);
  if (ends.length === 0) return null;
  return windowEnding(ends.sort()[0], days);
}

/** Период одного поисковика: N дней до его собственного последнего дня. */
export function engineWindow(stats: DailyStats, engine: SearchEngineKey, days: PeriodDays): PeriodWindow | null {
  const cov = coverageOf(stats.coverage, engine);
  return cov ? windowEnding(cov.to, days) : null;
}

export interface DayPoint {
  day: string;
  impressions: number | null;
  clicks: number | null;
  position: number | null;
  /** known — день известен (в том числе без показов), missing — нет данных. */
  state: 'known' | 'missing';
}

/** Дни поисковика в отрезке. */
export function engineDays(stats: DailyStats, engine: SearchEngineKey, from: string, to: string): DayPoint[] {
  const cov = coverageOf(stats.coverage, engine);
  const byDay = new Map(stats.search.filter((r) => r.engine === engine).map((r) => [r.day, r]));
  return dayRange(from, to).map((day) => {
    const r = byDay.get(day);
    if (r) return { day, impressions: r.impressions, clicks: r.clicks, position: r.avg_position, state: 'known' as const };
    const inside = inCoverage(cov, day);
    if (inside && engine === 'google') return { day, impressions: 0, clicks: 0, position: null, state: 'known' as const };
    return { day, impressions: null, clicks: null, position: null, state: 'missing' as const };
  });
}

export interface PeriodTotals {
  complete: boolean;
  knownDays: number;
  impressions: number | null;
  clicks: number | null;
  /** Доля, 0..1. */
  ctr: number | null;
  position: number | null;
}

export function totalsOf(points: DayPoint[]): PeriodTotals {
  const known = points.filter((p) => p.state === 'known');
  const complete = points.length > 0 && known.length === points.length;
  // Итог считается по известным дням, даже если часть периода не покрыта: плитка подписывает, за какие даты он посчитан.
  // Нет ни одного известного дня — итога нет.
  if (known.length === 0) return { complete: false, knownDays: 0, impressions: null, clicks: null, ctr: null, position: null };
  let impressions = 0; let clicks = 0; let clicksKnown = true; let weighted = 0; let weight = 0;
  for (const p of known) {
    const imp = p.impressions ?? 0;
    impressions += imp;
    if (p.clicks === null) clicksKnown = false; else clicks += p.clicks;
    if (p.position !== null && imp > 0) { weighted += p.position * imp; weight += imp; }
  }
  return {
    complete,
    knownDays: known.length,
    impressions,
    clicks: clicksKnown ? clicks : null,
    ctr: clicksKnown && impressions > 0 ? clicks / impressions : null,
    position: weight > 0 ? weighted / weight : null,
  };
}

export function metricValue(t: PeriodTotals, m: Metric): number | null {
  if (t.knownDays === 0) return null;
  if (m === 'impressions') return t.impressions;
  if (m === 'clicks') return t.clicks;
  if (m === 'ctr') return t.ctr;
  return t.position;
}

/** Отрезки известных дней периода подряд — для подписи, за какие даты посчитаны плитки. */
export function knownSpans(points: DayPoint[]): Array<{ from: string; to: string }> {
  const out: Array<{ from: string; to: string }> = [];
  let open = false;
  for (const p of points) {
    if (p.state === 'known') {
      if (open) out[out.length - 1].to = p.day;
      else { out.push({ from: p.day, to: p.day }); open = true; }
    } else open = false;
  }
  return out;
}

/** Значение дня для графика выбранного показателя. */
export function dayMetric(p: DayPoint, m: Metric): number | null {
  if (p.state !== 'known') return null;
  if (m === 'impressions') return p.impressions;
  if (m === 'clicks') return p.clicks;
  if (m === 'ctr') return p.impressions && p.clicks !== null ? p.clicks / p.impressions : null;
  return p.position;
}

export interface EnginePeriod {
  engine: SearchEngineKey;
  current: PeriodTotals;
  previous: PeriodTotals;
  currentDays: DayPoint[];
  previousDays: DayPoint[];
  coverage: Coverage | null;
}

export function enginePeriod(stats: DailyStats, engine: SearchEngineKey, w: PeriodWindow): EnginePeriod {
  const currentDays = engineDays(stats, engine, w.from, w.to);
  const previousDays = engineDays(stats, engine, w.prevFrom, w.prevTo);
  return { engine, current: totalsOf(currentDays), previous: totalsOf(previousDays), currentDays, previousDays, coverage: coverageOf(stats.coverage, engine) };
}

/**
 * Накопленное покрытие. Новый интервал, который пересекается с прежним или примыкает к нему,
 * расширяет прежний. При разрыве объединять нельзя: пропущенные дни стали бы «известными».
 * Тогда остаётся интервал, который кончается позже (при равном конце — прежний).
 */
export function mergeCoverage(prev: { from: string; to: string } | null, next: { from: string; to: string }): { from: string; to: string; gap: boolean } {
  if (!prev) return { ...next, gap: false };
  const touches = next.from <= addDays(prev.to, 1) && prev.from <= addDays(next.to, 1);
  if (touches) return { from: prev.from < next.from ? prev.from : next.from, to: prev.to > next.to ? prev.to : next.to, gap: false };
  return next.to > prev.to ? { ...next, gap: true } : { ...prev, gap: true };
}

// ── Страницы и запросы ─────────────────────────────────────────────────

export type { ItemChange, MoversResult, MoversWindow };

/** Покрытие строк по дням отдельно для страниц и запросов; старый общий ключ *_items — запасной. */
export function itemsCoverage(stats: DailyStats, engine: SearchEngineKey, dim: ItemDimension): Coverage | null {
  const own = coverageOf(stats.coverage, (engine + (dim === 'page' ? '_pages' : '_queries')) as CoverageKey);
  return own ?? coverageOf(stats.coverage, (engine + '_items') as CoverageKey);
}

function aggregateItems(rows: DailyItemRow[], engine: SearchEngineKey, dim: ItemDimension, from: string, to: string): Map<string, { clicks: number; impressions: number }> {
  const map = new Map<string, { clicks: number; impressions: number }>();
  for (const r of rows) {
    if (r.engine !== engine || r.dimension !== dim || r.day < from || r.day > to) continue;
    const a = map.get(r.item) ?? { clicks: 0, impressions: 0 };
    a.clicks += r.clicks ?? 0;
    a.impressions += r.impressions ?? 0;
    map.set(r.item, a);
  }
  return map;
}

const ru = (iso: string) => iso.split('-').reverse().join('.');

/**
 * Отрезки сравнения для списков. Конец — последний день строк этого поисковика и этого вида
 * (страницы или запросы), а не общий период. Если выбранная длина вместе с прошлым отрезком
 * не помещается в покрытие, берутся две последние доступные недели и это помечается basis: 'weeks'.
 */
export function moversWindow(cov: Coverage | null, days: PeriodDays): MoversWindow | null {
  if (!cov) return null;
  // Считаем по отрезку, который кончается позже: через разрыв сравнивать нельзя.
  const latest = cov.spans.reduce((a, b) => (b.to > a.to ? b : a), cov.spans[0] ?? { from: cov.from, to: cov.to });
  const span = daysBetween(latest.from, latest.to) + 1;
  if (span >= days * 2) {
    const to = cov.to;
    const from = addDays(to, -(days - 1));
    return { from, to, prevFrom: addDays(from, -days), prevTo: addDays(from, -1), basis: 'selected' };
  }
  if (span >= 14) {
    const to = cov.to;
    const from = addDays(to, -6);
    return { from, to, prevFrom: addDays(from, -7), prevTo: addDays(from, -1), basis: 'weeks' };
  }
  return null;
}

export function movers(stats: DailyStats, engine: SearchEngineKey, dim: ItemDimension, days: PeriodDays): MoversResult {
  const cov = itemsCoverage(stats, engine, dim);
  const label = engine === 'google' ? 'Google' : 'Яндекс';
  const what = dim === 'page' ? 'страницы' : 'запросы';
  const w = moversWindow(cov, days);
  if (!cov || !w) {
    const why = !cov
      ? 'Данных по ' + (dim === 'page' ? 'страницам' : 'запросам') + ' ' + label + ' по дням пока нет.'
      : label + ' отдаёт ' + what + ' по дням за ' + ru(cov.from) + '–' + ru(cov.to) + ': для сравнения двух отрезков нужно хотя бы 14 дней.';
    return { available: false, why, window: null, changes: [] };
  }
  const rows = stats.items ?? [];
  const cur = aggregateItems(rows, engine, dim, w.from, w.to);
  const prev = aggregateItems(rows, engine, dim, w.prevFrom, w.prevTo);
  const keys = new Set([...cur.keys(), ...prev.keys()]);
  const changes: ItemChange[] = [];
  for (const item of keys) {
    const c = cur.get(item); const p = prev.get(item);
    const clicks = c?.clicks ?? 0; const prevClicks = p?.clicks ?? 0;
    const impressions = c?.impressions ?? 0; const prevImpressions = p?.impressions ?? 0;
    if (clicks === prevClicks && impressions === prevImpressions) continue;
    changes.push({ item, clicks, impressions, prevClicks, prevImpressions, delta: clicks - prevClicks, deltaImpressions: impressions - prevImpressions });
  }
  return { available: true, why: null, window: w, changes };
}

export type MoverMetric = 'clicks' | 'impressions';

export function sortMovers(changes: ItemChange[], metric: MoverMetric, dir: 'rising' | 'falling'): ItemChange[] {
  const d = (x: ItemChange) => (metric === 'clicks' ? x.delta : x.deltaImpressions);
  const v = (x: ItemChange) => (metric === 'clicks' ? x.clicks : x.impressions);
  const pv = (x: ItemChange) => (metric === 'clicks' ? x.prevClicks : x.prevImpressions);
  return dir === 'rising'
    ? changes.filter((x) => d(x) > 0).sort((a, b) => d(b) - d(a) || v(b) - v(a) || a.item.localeCompare(b.item))
    : changes.filter((x) => d(x) < 0).sort((a, b) => d(a) - d(b) || pv(b) - pv(a) || a.item.localeCompare(b.item));
}

/** Все списки для экрана: поисковик × вид × длина периода. Считается на сервере, сырые строки в браузер не уходят. */
export function buildMovers(stats: DailyStats): MoversBundle {
  const out = {} as MoversBundle;
  for (const e of ['google', 'yandex'] as const) {
    out[e] = { page: {} as MoversBundle[SearchEngineKey]['page'], query: {} as MoversBundle[SearchEngineKey]['query'] };
    for (const dim of ['page', 'query'] as const) {
      for (const days of PERIODS) out[e][dim][String(days) as PeriodKey] = movers(stats, e, dim, days);
    }
  }
  return out;
}

/** Сжатый вид списков для ответа сервера: строки массивами, одинаковые отрезки — ссылкой на первый период. */
export function compactMovers(bundle: MoversBundle): CompactMoversBundle {
  const out = {} as CompactMoversBundle;
  for (const e of ['google', 'yandex'] as const) {
    out[e] = { page: {} as CompactMoversBundle[SearchEngineKey]['page'], query: {} as CompactMoversBundle[SearchEngineKey]['query'] };
    for (const dim of ['page', 'query'] as const) {
      const seen = new Map<string, PeriodKey>();
      for (const days of PERIODS) {
        const key = String(days) as PeriodKey;
        const r = bundle[e][dim][key];
        const sig = JSON.stringify([r.available, r.why, r.window]);
        const first = seen.get(sig);
        if (first) { out[e][dim][key] = { same: first }; continue; }
        seen.set(sig, key);
        out[e][dim][key] = { available: r.available, why: r.why, window: r.window, changes: r.changes.map((c) => [c.item, c.clicks, c.impressions, c.prevClicks, c.prevImpressions]) };
      }
    }
  }
  return out;
}

/** Список для экрана: посчитанный сервером или, если пришли сырые строки, посчитанный здесь. */
export function moversFor(stats: DailyStats, engine: SearchEngineKey, dim: ItemDimension, days: PeriodDays): MoversResult {
  const group = stats.movers?.[engine]?.[dim];
  let pre = group?.[String(days) as PeriodKey];
  if (pre && 'same' in pre) pre = group?.[pre.same];
  if (pre && !('same' in pre)) {
    return {
      available: pre.available,
      why: pre.why,
      window: pre.window,
      changes: pre.changes.map(([item, clicks, impressions, prevClicks, prevImpressions]) => ({
        item, clicks, impressions, prevClicks, prevImpressions, delta: clicks - prevClicks, deltaImpressions: impressions - prevImpressions,
      })),
    };
  }
  return movers(stats, engine, dim, days);
}

// ── Переходы из ИИ ─────────────────────────────────────────────────────

export interface ReferralPeriod {
  covered: boolean;
  visits: number | null;
  previous: number | null;
  bySource: Array<{ source: string; visits: number }>;
  days: Array<{ day: string; visits: number | null }>;
  coverage: Coverage | null;
  window: PeriodWindow | null;
  /** Последний полный день Метрики, до которого показаны переходы. */
  lastFullDay: string | null;
}

/**
 * Последний полный день Метрики: покрытие, но не позже вчерашнего дня по Камчатке —
 * сегодняшний день ещё не закончился, и его число неполное.
 */
export function metrikaLastFullDay(stats: DailyStats): string | null {
  const cov = coverageOf(stats.coverage, 'metrika_ai');
  if (!cov) return null;
  if (!stats.today) return cov.to;
  const yesterday = addDays(stats.today, -1);
  const last = cov.to < yesterday ? cov.to : yesterday;
  return inCoverage(cov, last) ? last : null;
}

/** Переходы из ИИ за N дней до последнего полного дня Метрики, независимо от дат поисковиков. */
export function referralPeriod(stats: DailyStats, days: PeriodDays): ReferralPeriod {
  const cov = coverageOf(stats.coverage, 'metrika_ai');
  const last = metrikaLastFullDay(stats);
  const w = last ? windowEnding(last, days) : null;
  const sum = (from: string, to: string): number | null => {
    if (!cov || !last || to > last || !spanCovered(cov, from, to)) return null;
    return stats.ai_referrals.filter((r: AiReferralRow) => r.day >= from && r.day <= to).reduce((a, r) => a + r.visits, 0);
  };
  const visits = w ? sum(w.from, w.to) : null;
  const bySource = new Map<string, number>();
  if (w && visits !== null) {
    for (const r of stats.ai_referrals) if (r.day >= w.from && r.day <= w.to) bySource.set(r.source, (bySource.get(r.source) ?? 0) + r.visits);
  }
  const dayList = w ? dayRange(w.from, w.to).map((day) => ({
    day,
    visits: cov && last && day <= last && inCoverage(cov, day) ? stats.ai_referrals.filter((r) => r.day === day).reduce((a, r) => a + r.visits, 0) : null,
  })) : [];
  return {
    covered: visits !== null,
    visits,
    previous: w ? sum(w.prevFrom, w.prevTo) : null,
    bySource: [...bySource].map(([source, v]) => ({ source, visits: v })).sort((a, b) => b.visits - a.visits),
    days: dayList,
    coverage: cov,
    window: w,
    lastFullDay: last,
  };
}

export type { DailySearchRow };
