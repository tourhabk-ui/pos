/**
 * Данные двух графиков рабочего места Сыщика: поисковики (показы и клики) и
 * ответы ИИ (доля ответов с vedarai.ru). Без базы: файл читают сервер и браузер.
 *
 * Несопоставимое не ставится на одну шкалу:
 * - поиск: итог сайта за своё окно и свой способ съёма, язык и место — отдельная панель;
 *   замер без итога сайта (записаны только строки страниц) на график не идёт;
 * - ИИ: свой набор вопросов, язык, поиск в интернете, число прогонов и место — отдельная панель;
 *   брендовые вопросы (в вопросе назван Ведар) считаются отдельно от остальных.
 * «Не измерено» остаётся пропуском, нулём не становится.
 */
import type { AiAnswerSlice, ChartMeasurementRow, MeasurementRow } from './types';

/** Без lookbehind: модуль читает и браузер, а Safari < 16.4 падает на lookbehind при загрузке. Совпадение то же: слева начало строки или не буква и не цифра. Вопрос называет Ведар — тот же признак, что у brand_only в lib/ai/visibility-panel.ts. */
export const BRAND_QUESTION = /(?:^|[^\p{L}\p{N}])(?:ведар\p{L}{0,3}|vedar)(?![\p{L}\p{N}])|维达尔/iu;

interface StoredAnswer { question?: unknown; outcome?: unknown; cited?: unknown }

/** Делит ответы замера ИИ на брендовые и небрендовые вопросы. Неотвеченные не считаются. */
export function splitAiAnswers(items: unknown): { nonbrand: AiAnswerSlice; brand: AiAnswerSlice } | null {
  const answers = items && typeof items === 'object' ? (items as { answers?: unknown }).answers : null;
  if (!Array.isArray(answers)) return null;
  const nonbrand = { answered: 0, cited: 0 };
  const brand = { answered: 0, cited: 0 };
  for (const raw of answers as StoredAnswer[]) {
    if (!raw || typeof raw !== 'object' || raw.outcome === 'could_not_ask') continue;
    const slice = typeof raw.question === 'string' && BRAND_QUESTION.test(raw.question) ? brand : nonbrand;
    slice.answered += 1;
    if (raw.cited === true) slice.cited += 1;
  }
  return { nonbrand, brand };
}

export type PointState = 'value' | 'not_measured' | 'missing' | 'no_total';

export interface ChartPoint {
  day: string;
  state: PointState;
  value: number | null;
  /** Числитель и знаменатель доли ИИ. */
  cited?: number;
  total?: number;
  reason?: string | null;
}

export interface ChartSeries {
  key: string;
  label: string;
  color: string;
  darkColor: string;
  points: ChartPoint[];
}

export interface ChartPanel {
  key: string;
  /** Чем эта панель отличается от соседней: окно и способ съёма или набор вопросов. Техническая — только в «Подробнее». */
  note: string;
  /** Короткая подпись для основного вида: период («За 90 дней») или условия съёма. */
  summary: string;
  /** Короткая подпись условий, если панели различаются условиями, а не периодом. */
  condition?: string;
  days: string[];
  series: ChartSeries[];
}

export interface SkippedMeasurement { id: number; engine: string; day: string; why: string }

const SEARCH_COLORS: Record<string, [string, string]> = {
  google: ['#0B6478', '#3FB3CC'],
  yandex: ['#A05E2F', '#E0A06A'],
  bing: ['#3B6EA5', '#7FB0E6'],
};
const SEARCH_ORDER = ['google', 'yandex', 'bing'];

const AI_PALETTE: Array<[string, string]> = [
  ['#0B6478', '#3FB3CC'],
  ['#2E7D6B', '#5CC2A8'],
  ['#3B6EA5', '#7FB0E6'],
  ['#8C5E9B', '#C79BD4'],
  ['#A05E2F', '#E0A06A'],
];
const AI_ORDER = ['alisa', 'gigachat', 'arena-gpt', 'arena-gemini', 'arena-claude', 'arena-grok', 'chatgpt', 'gemini', 'claude', 'perplexity', 'grok'];

const AI_LABEL: Record<string, string> = {
  alisa: 'Алиса', gigachat: 'GigaChat', 'arena-gpt': 'Arena GPT', 'arena-gemini': 'Arena Gemini', 'arena-claude': 'Arena Claude',
  'arena-grok': 'Arena Grok', chatgpt: 'ChatGPT', gemini: 'Gemini', claude: 'Claude', perplexity: 'Perplexity', grok: 'Grok',
  google: 'Google', yandex: 'Яндекс', bing: 'Bing',
};
export const chartEngineLabel = (engine: string): string => AI_LABEL[engine] ?? engine;

const orderIndex = (order: string[], key: string) => (order.includes(key) ? order.indexOf(key) : order.length);

const dayRu = (iso: string) => iso.split('-').reverse().join('.');

function plural(n: number, one: string, few: string, many: string): string {
  const n10 = n % 10, n100 = n % 100;
  if (n10 === 1 && n100 !== 11) return one;
  if (n10 >= 2 && n10 <= 4 && (n100 < 12 || n100 > 14)) return few;
  return many;
}

/** «Накоплен 1 день», «Накоплено 2 дня» — подпись под столбиками, пока линии тренда рано. */
export function accumulatedDays(n: number): string {
  const verb = n % 10 === 1 && n % 100 !== 11 ? 'Накоплен' : 'Накоплено';
  return `${verb} ${n} ${plural(n, 'день', 'дня', 'дней')} — линия тренда появится с 3-го дня`;
}

const sortedDays = (rows: Array<{ measured_on: string }>) => [...new Set(rows.map((r) => r.measured_on))].sort();

/** Из нескольких строк одного движка за день берётся состоявшаяся, иначе последняя. */
function pickRow<T extends { status: string; id: number }>(rows: T[]): T | undefined {
  return [...rows].sort((a, b) => Number(b.status === 'measured') - Number(a.status === 'measured') || b.id - a.id)[0];
}

export interface SearchCharts { panels: Array<ChartPanel & { latest: Array<{ key: string; label: string; color: string; darkColor: string; day: string; impressions: number | null; clicks: number | null; window_days: number | null }> }>; skipped: SkippedMeasurement[] }

export function buildSearchCharts(rows: ChartMeasurementRow[], metric: 'impressions' | 'clicks'): SearchCharts {
  const search = rows.filter((r) => r.kind === 'search');
  const skipped: SkippedMeasurement[] = [];
  const measured = search.filter((r) => {
    if (r.status !== 'measured') return false;
    if (r.impressions === null) {
      skipped.push({ id: r.id, engine: r.engine, day: r.measured_on, why: 'итог по сайту не передан, записаны только строки' });
      return false;
    }
    return true;
  });

  const groupKey = (r: ChartMeasurementRow) => [r.window_days ?? '?', r.capture_path, r.lang ?? '', r.location_note ?? ''].join('|');
  const groups = new Map<string, ChartMeasurementRow[]>();
  for (const r of measured) groups.set(groupKey(r), [...(groups.get(groupKey(r)) ?? []), r]);

  // «Не измерено» встаёт пропуском только в ряд того же движка, способа съёма, языка и места — и только в одну панель.
  const gaps = search.filter((r) => r.status === 'not_measured');
  const usedGaps = new Set<number>();
  // Подходящие панели пропуска: тот же движок, способ съёма, язык и место; если у пропуска записано окно — и то же окно.
  // Если подходящих панелей несколько (один и тот же способ съёма с разными окнами), пропуск не приписывается ни одной
  // и остаётся в списке «Не на графике».
  const candidatesOf = (g: ChartMeasurementRow): string[] => [...groups]
    .filter(([, list]) => list.some((r) => r.engine === g.engine && r.capture_path === g.capture_path
      && (r.lang ?? '') === (g.lang ?? '') && (r.location_note ?? '') === (g.location_note ?? '')
      && (g.window_days === null || r.window_days === g.window_days)))
    .map(([k]) => k);

  const panels: SearchCharts['panels'] = [];
  for (const [key, list] of groups) {
    const engines = [...new Set(list.map((r) => r.engine))].sort((a, b) => orderIndex(SEARCH_ORDER, a) - orderIndex(SEARCH_ORDER, b) || a.localeCompare(b));
    // Пропуск идёт в эту панель, только если она для него единственная подходящая (см. candidatesOf).
    const panelGaps = gaps.filter((g) => {
      const c = candidatesOf(g);
      return c.length === 1 && c[0] === key;
    });
    panelGaps.forEach((g) => usedGaps.add(g.id));
    const days = sortedDays([...list, ...panelGaps]);
    const series: ChartSeries[] = engines.map((engine, i) => {
      const [color, darkColor] = SEARCH_COLORS[engine] ?? AI_PALETTE[i % AI_PALETTE.length];
      const points = days.map<ChartPoint>((day) => {
        const row = pickRow(list.filter((r) => r.engine === engine && r.measured_on === day));
        if (row) {
          const v = metric === 'impressions' ? row.impressions : row.clicks;
          return v === null ? { day, state: 'no_total', value: null } : { day, state: 'value', value: v };
        }
        const gap = pickRow(panelGaps.filter((r) => r.engine === engine && r.measured_on === day));
        return gap ? { day, state: 'not_measured', value: null, reason: gap.status_reason } : { day, state: 'missing', value: null };
      });
      return { key: engine, label: chartEngineLabel(engine), color, darkColor, points };
    });
    const latest = engines.map((engine, i) => {
      const last = [...list].filter((r) => r.engine === engine).sort((a, b) => b.measured_on.localeCompare(a.measured_on) || b.id - a.id)[0];
      return { key: engine, label: series[i].label, color: series[i].color, darkColor: series[i].darkColor, day: last.measured_on, impressions: last.impressions, clicks: last.clicks, window_days: last.window_days };
    });
    const first = list[0];
    const window = first.window_days === null ? 'окно не записано' : `окно ${first.window_days} ${plural(first.window_days, 'день', 'дня', 'дней')}`;
    const summary = first.window_days === null ? 'Период не записан' : `За ${first.window_days} ${plural(first.window_days, 'день', 'дня', 'дней')}`;
    panels.push({ key, note: `Итоги сайта: ${window} · ${first.capture_path}`, summary, days, series, latest });
  }
  for (const g of gaps) {
    if (!usedGaps.has(g.id)) skipped.push({ id: g.id, engine: g.engine, day: g.measured_on, why: `не измерено: ${g.status_reason ?? 'причина не записана'}` });
  }
  panels.sort((a, b) => ((b.days[b.days.length - 1]) ?? '').localeCompare((a.days[a.days.length - 1]) ?? '') || a.note.localeCompare(b.note, 'ru'));
  // Одинаковый период у разных способов съёма — коротко различаем их номером, подробности в «Подробнее».
  markSameSummary(panels, 'другой способ съёма');
  return { panels, skipped };
}

/** Панели с одинаковой короткой подписью получают пометку «подпись · другой … 2». */
function markSameSummary(panels: ChartPanel[], why: string): void {
  const count = new Map<string, number>();
  for (const p of panels) count.set(p.summary, (count.get(p.summary) ?? 0) + 1);
  const seen = new Map<string, number>();
  for (const p of panels) {
    if ((count.get(p.summary) ?? 0) < 2) continue;
    const n = (seen.get(p.summary) ?? 0) + 1;
    seen.set(p.summary, n);
    if (n > 1) p.summary = `${p.summary} · ${why} ${n}`;
  }
}

export type AiSliceKind = 'nonbrand' | 'brand';

export interface AiCharts { panels: ChartPanel[]; skipped: SkippedMeasurement[] }

export function buildAiCharts(rows: ChartMeasurementRow[], slice: AiSliceKind): AiCharts {
  const ai = rows.filter((r) => r.kind === 'ai');
  const skipped: SkippedMeasurement[] = [];
  const groupKey = (r: ChartMeasurementRow) => [r.question_set_sha256 ?? '', r.lang ?? '', r.web_search === null ? '?' : String(r.web_search), r.location_note ?? ''].join('|');

  // Прогонов на вопрос у «не измерено» нет: такой пропуск идёт в группу своего набора, если она одна.
  const baseOf = (r: ChartMeasurementRow) => groupKey(r);
  const groups = new Map<string, ChartMeasurementRow[]>();
  for (const r of ai.filter((x) => x.status === 'measured')) {
    const key = `${baseOf(r)}|${r.repeats ?? ''}`;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  const gaps = ai.filter((r) => r.status === 'not_measured');
  // У «не измерено» не записано, искал ли ИИ в интернете: если набор, язык и место совпали
  // ровно с одной группой, пропуск относится к ней.
  const looseOf = (r: ChartMeasurementRow) => [r.question_set_sha256 ?? '', r.lang ?? '', r.location_note ?? ''].join('|');
  const gapBase = (g: ChartMeasurementRow): string | null => {
    if (g.web_search !== null) return baseOf(g);
    const same = [...new Set([...groups.values()].map((l) => l[0]).filter((m) => looseOf(m) === looseOf(g)).map(baseOf))];
    return same.length === 1 ? same[0] : null;
  };

  const panels: ChartPanel[] = [];
  const usedGaps = new Set<number>();
  for (const [key, list] of groups) {
    const base = baseOf(list[0]);
    const siblings = [...groups.keys()].filter((k) => k.startsWith(`${base}|`)).length;
    const panelGaps = siblings === 1 ? gaps.filter((g) => gapBase(g) === base) : [];
    panelGaps.forEach((g) => usedGaps.add(g.id));

    const valueOf = (r: ChartMeasurementRow): { cited: number; total: number } | null => {
      const known = r.ai_nonbrand !== null || r.ai_brand !== null;
      if (known) {
        const s = slice === 'brand' ? r.ai_brand : r.ai_nonbrand;
        return s && s.answered > 0 ? { cited: s.cited, total: s.answered } : null;
      }
      // Сырья нет: брендовые вопросы не отделить, смешанную долю не показываем.
      return null;
    };

    const engines = [...new Set([...list, ...panelGaps].map((r) => r.engine))]
      .sort((a, b) => orderIndex(AI_ORDER, a) - orderIndex(AI_ORDER, b) || a.localeCompare(b));
    const days = sortedDays([...list, ...panelGaps]);
    const series: ChartSeries[] = engines.map((engine, i) => {
      const [color, darkColor] = AI_PALETTE[i % AI_PALETTE.length];
      const points = days.map<ChartPoint>((day) => {
        const row = pickRow(list.filter((r) => r.engine === engine && r.measured_on === day));
        if (row) {
          const v = valueOf(row);
          if (!v) return { day, state: 'no_total', value: null };
          return { day, state: 'value', value: (v.cited / v.total) * 100, cited: v.cited, total: v.total };
        }
        const gap = pickRow(panelGaps.filter((r) => r.engine === engine && r.measured_on === day));
        return gap ? { day, state: 'not_measured', value: null, reason: gap.status_reason } : { day, state: 'missing', value: null };
      });
      return { key: engine, label: chartEngineLabel(engine), color, darkColor, points };
    }).filter((s) => s.points.some((p) => p.state !== 'missing'));

    const first = list[0];
    const set = first.question_set_sha256 ? `набор вопросов ${first.question_set_sha256.slice(0, 8)}` : 'набор вопросов не записан';
    const web = first.web_search === true ? 'с поиском в интернете' : first.web_search === false ? 'без поиска в интернете' : 'поиск в интернете неизвестен';
    const lang = first.lang ? `язык ${first.lang}` : null;
    const reps = first.repeats ? `прогонов на вопрос: ${first.repeats}` : null;
    const webShort = first.web_search === true ? 'С поиском в интернете' : first.web_search === false ? 'Без поиска в интернете' : 'Поиск в интернете неизвестен';
    panels.push({ key, note: [set, web, lang, reps, first.location_note].filter(Boolean).join(' · '), summary: webShort, days, series });
  }
  for (const g of gaps) {
    if (!usedGaps.has(g.id)) skipped.push({ id: g.id, engine: g.engine, day: g.measured_on, why: `не измерено: ${g.status_reason ?? 'причина не записана'}` });
  }
  panels.sort((a, b) => ((b.days[b.days.length - 1]) ?? '').localeCompare((a.days[a.days.length - 1]) ?? '') || a.note.localeCompare(b.note, 'ru'));
  // Панели ИИ различаются прежде всего тем, какие ИИ в них сняты: короткая подпись — их имена.
  for (const p of panels) {
    const labels = p.series.map((x) => x.label);
    const who = labels.length > 1 && labels.every((l) => l.startsWith('Arena ')) ? 'Arena' : labels.join(', ');
    if (who) p.summary = `${who} · ${p.summary.charAt(0).toLowerCase()}${p.summary.slice(1)}`;
  }
  markSameSummary(panels, 'другой набор вопросов или условия');
  return { panels, skipped };
}

/** Есть ли в данных брендовые вопросы — тогда у графика ИИ есть переключатель. */
export function hasBrandQuestions(rows: ChartMeasurementRow[]): boolean {
  return rows.some((r) => r.kind === 'ai' && (r.ai_brand?.answered ?? 0) > 0);
}

/** Строки журнала без разбора сырья: запасной путь, если сервер не прислал данные графиков. */
export function asChartRows(rows: MeasurementRow[]): ChartMeasurementRow[] {
  return rows.map((r) => ({ ...r, ai_nonbrand: null, ai_brand: null }));
}

export { dayRu as chartDayRu };
