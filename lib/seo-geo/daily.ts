/**
 * Счёт аналитической сводки /hub/admin/seo-geo по дневной статистике. Без базы:
 * файл читает браузер.
 *
 * Период — N последних дней, которые есть у обоих поисковиков (общий конец —
 * меньший из последних дней покрытия Google и Яндекса), чтобы Google и Яндекс
 * сравнивались за одни и те же даты. Прошлый период — N дней перед ним.
 *
 * День без строки внутри покрытия Google — день без показов (Search Console не
 * отдаёт дни с нулём показов). У Яндекса дни приходят явно, поэтому пропуск
 * внутри покрытия остаётся пропуском. Вне покрытия день — «нет данных».
 * Итог периода считается, только если известен каждый его день; иначе «нет данных».
 */
import type { AiReferralRow, CoverageKey, CoverageRow, DailyItemRow, DailySearchRow, DailyStats, ItemDimension, SearchEngineKey } from './daily-types';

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

export interface Coverage { from: string; to: string; note: string | null }
export const coverageOf = (rows: CoverageRow[], key: CoverageKey): Coverage | null => {
  const r = rows.find((c) => c.source_key === key);
  return r ? { from: r.coverage_from, to: r.coverage_to, note: r.note } : null;
};

export interface PeriodWindow {
  days: PeriodDays;
  from: string;
  to: string;
  prevFrom: string;
  prevTo: string;
}

/** Общий конец периода: меньший из последних дней покрытия поисковиков. null — дневных данных нет ни у одного. */
export function periodWindow(stats: DailyStats, days: PeriodDays): PeriodWindow | null {
  const ends = (['google', 'yandex'] as const).map((e) => coverageOf(stats.coverage, e)?.to).filter((d): d is string => !!d);
  if (ends.length === 0) return null;
  const to = ends.sort()[0];
  const from = addDays(to, -(days - 1));
  return { days, from, to, prevFrom: addDays(from, -days), prevTo: addDays(from, -1) };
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
    const inside = cov !== null && day >= cov.from && day <= cov.to;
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
  if (!complete) return { complete: false, knownDays: known.length, impressions: null, clicks: null, ctr: null, position: null };
  let impressions = 0; let clicks = 0; let clicksKnown = true; let weighted = 0; let weight = 0;
  for (const p of known) {
    const imp = p.impressions ?? 0;
    impressions += imp;
    if (p.clicks === null) clicksKnown = false; else clicks += p.clicks;
    if (p.position !== null && imp > 0) { weighted += p.position * imp; weight += imp; }
  }
  return {
    complete: true,
    knownDays: known.length,
    impressions,
    clicks: clicksKnown ? clicks : null,
    ctr: clicksKnown && impressions > 0 ? clicks / impressions : null,
    position: weight > 0 ? weighted / weight : null,
  };
}

export function metricValue(t: PeriodTotals, m: Metric): number | null {
  if (!t.complete) return null;
  if (m === 'impressions') return t.impressions;
  if (m === 'clicks') return t.clicks;
  if (m === 'ctr') return t.ctr;
  return t.position;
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

// ── Страницы и запросы ─────────────────────────────────────────────────

export interface ItemChange {
  item: string;
  clicks: number;
  impressions: number;
  prevClicks: number;
  prevImpressions: number;
  /** clicks − prevClicks. */
  delta: number;
}

interface Agg { clicks: number; impressions: number; seen: boolean }

function aggregateItems(rows: DailyItemRow[], engine: SearchEngineKey, dim: ItemDimension, from: string, to: string): Map<string, Agg> {
  const map = new Map<string, Agg>();
  for (const r of rows) {
    if (r.engine !== engine || r.dimension !== dim || r.day < from || r.day > to) continue;
    const a = map.get(r.item) ?? { clicks: 0, impressions: 0, seen: true };
    a.clicks += r.clicks ?? 0;
    a.impressions += r.impressions ?? 0;
    map.set(r.item, a);
  }
  return map;
}

/** Покрытие строк по дням: есть ли строка за каждый день отрезка или день внутри покрытия источника строк. */
function itemsCover(stats: DailyStats, engine: SearchEngineKey, dim: ItemDimension, from: string, to: string): boolean {
  const cov = coverageOf(stats.coverage, `${engine}_items` as CoverageKey);
  if (!cov) return false;
  return from >= cov.from && to <= cov.to;
}

export interface MoversResult {
  available: boolean;
  /** Почему списка нет. */
  why: string | null;
  rising: ItemChange[];
  falling: ItemChange[];
}

export function movers(stats: DailyStats, engine: SearchEngineKey, dim: ItemDimension, w: PeriodWindow): MoversResult {
  const curOk = itemsCover(stats, engine, dim, w.from, w.to);
  const prevOk = itemsCover(stats, engine, dim, w.prevFrom, w.prevTo);
  if (!curOk || !prevOk) {
    const cov = coverageOf(stats.coverage, `${engine}_items` as CoverageKey);
    const label = engine === 'google' ? 'Google' : 'Яндекс';
    const why = !cov
      ? `Данных по ${dim === 'page' ? 'страницам' : 'запросам'} ${label} по дням пока нет.`
      : `${label} отдаёт ${dim === 'page' ? 'страницы' : 'запросы'} по дням за ${cov.from.split('-').reverse().join('.')}–${cov.to.split('-').reverse().join('.')}, а для сравнения нужны ${w.prevFrom.split('-').reverse().join('.')}–${w.to.split('-').reverse().join('.')}.`;
    return { available: false, why, rising: [], falling: [] };
  }
  const cur = aggregateItems(stats.items, engine, dim, w.from, w.to);
  const prev = aggregateItems(stats.items, engine, dim, w.prevFrom, w.prevTo);
  const keys = new Set([...cur.keys(), ...prev.keys()]);
  const all: ItemChange[] = [...keys].map((item) => {
    const c = cur.get(item); const p = prev.get(item);
    const clicks = c?.clicks ?? 0; const prevClicks = p?.clicks ?? 0;
    return { item, clicks, impressions: c?.impressions ?? 0, prevClicks, prevImpressions: p?.impressions ?? 0, delta: clicks - prevClicks };
  });
  const rising = all.filter((x) => x.delta > 0).sort((a, b) => b.delta - a.delta || b.clicks - a.clicks);
  const falling = all.filter((x) => x.delta < 0).sort((a, b) => a.delta - b.delta || b.prevClicks - a.prevClicks);
  return { available: true, why: null, rising, falling };
}

// ── Переходы из ИИ ─────────────────────────────────────────────────────

export interface ReferralPeriod {
  covered: boolean;
  visits: number | null;
  previous: number | null;
  bySource: Array<{ source: string; visits: number }>;
  days: Array<{ day: string; visits: number | null }>;
  coverage: Coverage | null;
}

export function referralPeriod(stats: DailyStats, w: PeriodWindow): ReferralPeriod {
  const cov = coverageOf(stats.coverage, 'metrika_ai');
  const sum = (from: string, to: string): number | null => {
    if (!cov || from < cov.from || to > cov.to) return null;
    return stats.ai_referrals.filter((r: AiReferralRow) => r.day >= from && r.day <= to).reduce((a, r) => a + r.visits, 0);
  };
  const visits = sum(w.from, w.to);
  const bySource = new Map<string, number>();
  if (visits !== null) {
    for (const r of stats.ai_referrals) if (r.day >= w.from && r.day <= w.to) bySource.set(r.source, (bySource.get(r.source) ?? 0) + r.visits);
  }
  const days = dayRange(w.from, w.to).map((day) => ({
    day,
    visits: cov && day >= cov.from && day <= cov.to ? stats.ai_referrals.filter((r) => r.day === day).reduce((a, r) => a + r.visits, 0) : null,
  }));
  return {
    covered: visits !== null,
    visits,
    previous: sum(w.prevFrom, w.prevTo),
    bySource: [...bySource].map(([source, v]) => ({ source, visits: v })).sort((a, b) => b.visits - a.visits),
    days,
    coverage: cov,
  };
}

export type { DailySearchRow };
