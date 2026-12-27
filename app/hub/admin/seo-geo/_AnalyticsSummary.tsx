'use client';

/**
 * Аналитическая сводка рабочего места Сыщика (/hub/admin/seo-geo).
 * Компоновка Эскиза 27.12.2026: общая панель периода, поиск (плитки 2×2 и дневной
 * график), ИИ, растущие и падающие; задачи — сразу после сводки.
 * Только реальные дневные данные: нет данных за период — «нет данных», не ноль.
 */
import { useCallback, useEffect, useId, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import {
  dayMetric, enginePeriod, engineWindow, metricValue, moversFor, periodWindow, referralPeriod, sortMovers,
  PERIODS, type EnginePeriod, type Metric, type MoverMetric, type PeriodDays, type PeriodWindow,
} from '@/lib/seo-geo/daily';
import type { DailyStats, ItemChange, ItemDimension, SearchEngineKey } from '@/lib/seo-geo/daily-types';
import { buildAiCharts, chartDayRu, hasBrandQuestions, type AiSliceKind } from '@/lib/seo-geo/charts';
import type { Block, ChartMeasurementRow } from '@/lib/seo-geo/types';

const nf = (n: number, d = 0) => n.toLocaleString('ru-RU', { maximumFractionDigits: d, minimumFractionDigits: 0 });
const shortDay = (iso: string) => chartDayRu(iso).slice(0, 5);
const dm = (iso: string) => chartDayRu(iso);

const ENGINE_LABEL: Record<SearchEngineKey, string> = { google: 'Google', yandex: 'Яндекс' };
const ENGINE_COLOR: Record<SearchEngineKey, [string, string]> = { google: ['#0B6478', '#3FB3CC'], yandex: ['#A05E2F', '#E0A06A'] };
const AI_PALETTE: Array<[string, string]> = [['#0B6478', '#3FB3CC'], ['#2E7D6B', '#5CC2A8'], ['#3B6EA5', '#7FB0E6'], ['#8C5E9B', '#C79BD4'], ['#A05E2F', '#E0A06A']];

type Vars = CSSProperties & Record<`--${string}`, string>;
const colorVars = (c: [string, string]): Vars => ({ '--sg-c': c[0], '--sg-cd': c[1] });

const CSS = `
.sg-sum { --sg-grid: var(--border, #D0D7DE); }
.sg-c { color: var(--sg-c); }
.sg-bg { background: var(--sg-c); }
.sg-st { stroke: var(--sg-c); }
.sg-fl { fill: var(--sg-c); }
[data-theme="dark"] .sg-c { color: var(--sg-cd); }
[data-theme="dark"] .sg-bg { background: var(--sg-cd); }
[data-theme="dark"] .sg-st { stroke: var(--sg-cd); }
[data-theme="dark"] .sg-fl { fill: var(--sg-cd); }
.sg-btn { min-height: 44px; min-width: 44px; }
.sg-tile { min-height: 44px; }
`;

function Segmented<T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: Array<[T, string]>; onChange: (v: T) => void }) {
  return (
    <div role="group" aria-label={label} className="inline-flex rounded-lg border border-[var(--border)] p-0.5">
      {options.map(([v, text]) => (
        <button key={String(v)} type="button" aria-pressed={value === v} onClick={() => onChange(v)}
          className={`sg-btn whitespace-nowrap rounded-md px-2.5 text-sm sm:px-3 ${value === v ? 'bg-[var(--bg-hover)] font-semibold text-[var(--text-primary)]' : 'text-[var(--text-secondary)]'}`}>
          {text}
        </button>
      ))}
    </div>
  );
}

function Details({ children }: { children: ReactNode }) {
  return (
    <details className="mt-3 text-xs text-[var(--text-muted)]">
      <summary className="inline-flex min-h-11 cursor-pointer items-center text-[var(--text-secondary)]">Подробнее</summary>
      <div className="mt-1 space-y-1 break-words">{children}</div>
    </details>
  );
}

// ── Изменения ──────────────────────────────────────────────────────────

/** Изменение словами: стрелка, знак и спокойный цвет; для позиции меньше — лучше. */
function Change({ metric, cur, prev, prevComplete }: { metric: Metric; cur: number | null; prev: number | null; prevComplete: boolean }) {
  if (cur === null) return <span className="text-xs text-[var(--text-muted)]">нет данных</span>;
  if (!prevComplete || prev === null) return <span className="text-xs text-[var(--text-muted)]">прошлый период: нет данных</span>;
  const diff = cur - prev;
  const arrow = diff > 0 ? '↑' : diff < 0 ? '↓' : '→';
  const sign = diff > 0 ? '+' : diff < 0 ? '−' : '';
  let text: string;
  if (metric === 'ctr') text = `${sign}${nf(Math.abs(diff) * 100, 1)} п.п.`;
  else if (metric === 'position') {
    const places = Math.abs(diff);
    text = `${sign}${nf(places, 1)} ${pluralPlaces(places)}`;
  } else {
    text = prev > 0 ? `${sign}${nf(Math.abs(diff))} (${sign}${nf((Math.abs(diff) / prev) * 100, 0)}%)` : `${sign}${nf(Math.abs(diff))}`;
  }
  const better = metric === 'position' ? diff < 0 : diff > 0;
  const verdict = diff === 0 ? '' : metric === 'position' ? (better ? ', лучше' : ', хуже') : '';
  return <span className="text-xs tabular-nums text-[var(--text-secondary)]">{arrow} {text}{verdict}</span>;
}

function pluralPlaces(n: number): string {
  const r = Math.round(n * 10) / 10;
  if (!Number.isInteger(r)) return 'места';
  const n10 = r % 10, n100 = r % 100;
  if (n10 === 1 && n100 !== 11) return 'место';
  if (n10 >= 2 && n10 <= 4 && (n100 < 12 || n100 > 14)) return 'места';
  return 'мест';
}

const METRIC_LABEL: Record<Metric, string> = { clicks: 'Клики', impressions: 'Показы', ctr: 'CTR', position: 'Средняя позиция' };
const METRIC_ORDER: Metric[] = ['clicks', 'impressions', 'ctr', 'position'];

function fmtMetric(m: Metric, v: number | null): string {
  if (v === null) return 'нет данных';
  if (m === 'ctr') return `${nf(v * 100, 1)}%`;
  if (m === 'position') return nf(v, 1);
  return nf(v);
}

// ── График ─────────────────────────────────────────────────────────────

interface LineSeries {
  key: string;
  label: string;
  color: [string, string];
  dashed: boolean;
  /** Значения по дням текущего периода; null — нет данных. */
  values: Array<number | null>;
  /** Подпись дня для подсказки (у прошлого периода — его собственная дата). */
  tipDays: string[];
}

function useWidth<T extends HTMLElement>() {
  // Callback-ref: график может появиться позже (сначала «нет данных») или смениться новым элементом.
  const [el, setEl] = useState<T | null>(null);
  const ref = useCallback((node: T | null) => setEl(node), []);
  const [width, setWidth] = useState(320);
  useEffect(() => {
    if (!el) return;
    const update = () => setWidth(Math.max(240, Math.round(el.getBoundingClientRect().width)));
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return { ref, width };
}

function niceMax(v: number): number {
  if (v <= 0) return 1;
  const pow = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * pow >= v) return m * pow;
  return 10 * pow;
}

function DayChart({ days, series, metric, height = 210 }: { days: string[]; series: LineSeries[]; metric: Metric; height?: number }) {
  const { ref, width } = useWidth<HTMLDivElement>();
  const [activeRaw, setActive] = useState<number | null>(null);
  // Выбранный день мог быть у длинного периода: после перехода на короткий он вне графика.
  const active = activeRaw !== null && activeRaw < days.length ? activeRaw : null;
  const W = width, H = height, L = 46, R = 10, T = 10, B = 28;
  const rawMax = Math.max(0, ...series.flatMap((s) => s.values.map((v) => v ?? 0)));
  const max = metric === 'ctr' ? Math.max(0.01, niceMax(rawMax)) : niceMax(rawMax);
  const n = days.length;
  const x = (i: number) => (n === 1 ? (L + W - R) / 2 : L + (i * (W - L - R)) / (n - 1));
  // Позиция: меньше — лучше, но ось остаётся обычной: 1 сверху не рисуем, просто числа.
  const y = (v: number) => T + (H - T - B) * (1 - v / max);
  const ticks = [0, 0.5, 1].map((f) => f * max);
  const labelEvery = Math.max(1, Math.ceil(n / (W < 480 ? 4 : 7)));
  const tickText = (t: number) => (metric === 'ctr' ? `${nf(t * 100, 1)}%` : metric === 'position' ? nf(t, 1) : nf(t, 2));

  const segments = (vals: Array<number | null>) => {
    const out: string[][] = [];
    let cur: string[] = [];
    vals.forEach((v, i) => {
      if (v !== null) cur.push(`${x(i).toFixed(1)},${y(v).toFixed(1)}`);
      else if (cur.length) { out.push(cur); cur = []; }
    });
    if (cur.length) out.push(cur);
    return out;
  };

  const pick = (clientX: number, el: SVGSVGElement) => {
    const rect = el.getBoundingClientRect();
    const px = clientX - rect.left;
    let best = 0;
    for (let i = 1; i < n; i++) if (Math.abs(x(i) - px) < Math.abs(x(best) - px)) best = i;
    setActive(best);
  };

  const anyValue = series.some((s) => s.values.some((v) => v !== null));
  if (!anyValue) return <p className="mt-3 text-sm text-[var(--text-secondary)]">нет данных за этот период</p>;

  const tipLeft = active !== null ? x(active) : 0;
  return (
    <div ref={ref} className="relative mt-3 w-full">
      <div className="mb-1 flex min-h-9 flex-wrap items-center gap-x-3 gap-y-0.5 text-xs" aria-live="polite">
        {active !== null ? series.map((s) => (
          <span key={s.key} className="flex items-center gap-1.5 whitespace-nowrap">
            <span aria-hidden className={`sg-bg inline-block h-0.5 w-3 ${s.dashed ? 'opacity-60' : ''}`} style={colorVars(s.color)} />
            <span>{s.label}, {shortDay(s.tipDays[active])}:</span>
            <span className="tabular-nums">{s.values[active] === null ? 'нет данных' : fmtMetric(metric, s.values[active])}</span>
          </span>
        )) : <span className="text-[var(--text-muted)]">Коснитесь графика, чтобы увидеть день.</span>}
      </div>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="block touch-manipulation" role="img"
        aria-label={`${METRIC_LABEL[metric]} по дням`}
        onMouseMove={(e) => pick(e.clientX, e.currentTarget)} onMouseLeave={() => setActive(null)}
        onClick={(e) => pick(e.clientX, e.currentTarget)}
        onTouchStart={(e) => pick(e.touches[0].clientX, e.currentTarget)} onTouchMove={(e) => pick(e.touches[0].clientX, e.currentTarget)}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="var(--sg-grid)" strokeWidth={1} />
            <text x={L - 6} y={y(t) + 4} textAnchor="end" fontSize={12} fill="var(--text-muted)" style={{ fontVariantNumeric: 'tabular-nums' }}>{tickText(t)}</text>
          </g>
        ))}
        {days.map((d, i) => (i % labelEvery === 0 || i === n - 1) && (
          <text key={d} x={x(i)} y={H - 8} textAnchor={i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'} fontSize={12} fill="var(--text-muted)">{shortDay(d)}</text>
        ))}
        {active !== null && <line x1={x(active)} x2={x(active)} y1={T} y2={H - B} stroke="var(--text-muted)" strokeDasharray="3 3" />}
        {series.map((s) => (
          <g key={s.key} className="sg-c" style={colorVars(s.color)}>
            {segments(s.values).map((seg, i) => seg.length > 1
              ? <polyline key={i} className="sg-st" points={seg.join(' ')} fill="none" strokeWidth={s.dashed ? 1.5 : 2.25} strokeDasharray={s.dashed ? '5 4' : undefined} strokeLinejoin="round" strokeLinecap="round" opacity={s.dashed ? 0.75 : 1} />
              : null)}
            {s.values.map((v, i) => v !== null && (n <= 31 || active === i) && (
              <circle key={i} className="sg-fl" cx={x(i)} cy={y(v)} r={s.dashed ? 2.5 : 3.5} opacity={s.dashed ? 0.75 : 1} />
            ))}
          </g>
        ))}
      </svg>
    </div>
  );
}

// ── Поиск ──────────────────────────────────────────────────────────────

type EngineChoice = SearchEngineKey | 'both';

const range = (w: { from: string; to: string }) => dm(w.from) + '–' + dm(w.to);

function SearchSummary({ stats, days, engine, setEngine }: { stats: DailyStats; days: PeriodDays; engine: EngineChoice; setEngine: (e: EngineChoice) => void }) {
  const [metric, setMetric] = useState<Metric>('clicks');
  // Один поисковик — до своего последнего дня; «Оба» — общие даты.
  const windows = useMemo(() => ({
    google: engineWindow(stats, 'google', days),
    yandex: engineWindow(stats, 'yandex', days),
    both: periodWindow(stats, days),
  }), [stats, days]);
  const w: PeriodWindow | null = windows[engine];
  const periods = useMemo(() => {
    if (engine === 'both') {
      const c = windows.both;
      return c ? { google: enginePeriod(stats, 'google', c), yandex: enginePeriod(stats, 'yandex', c) } : null;
    }
    const own = windows[engine];
    if (!own) return null;
    return {
      google: enginePeriod(stats, 'google', engine === 'google' ? own : (windows.google ?? own)),
      yandex: enginePeriod(stats, 'yandex', engine === 'yandex' ? own : (windows.yandex ?? own)),
    };
  }, [stats, windows, engine]);

  const shown: SearchEngineKey[] = engine === 'both' ? ['google', 'yandex'] : [engine];
  const tileEngine: SearchEngineKey = engine === 'yandex' ? 'yandex' : 'google';
  const tp: EnginePeriod | null = periods ? periods[tileEngine] : null;
  const later = engine === 'both' && windows.both
    ? (['google', 'yandex'] as const).filter((e) => windows[e] && windows[e]!.to > windows.both!.to)
    : [];

  const series: LineSeries[] = [];
  if (periods && w) {
    for (const e of shown) {
      const p = periods[e];
      series.push({ key: e, label: ENGINE_LABEL[e], color: ENGINE_COLOR[e], dashed: false, values: p.currentDays.map((d) => dayMetric(d, metric)), tipDays: p.currentDays.map((d) => d.day) });
      if (p.previous.complete) {
        series.push({ key: `${e}-prev`, label: `${ENGINE_LABEL[e]}, прошлый период`, color: ENGINE_COLOR[e], dashed: true, values: p.previousDays.map((d) => dayMetric(d, metric)), tipDays: p.previousDays.map((d) => d.day) });
      }
    }
  }

  return (
    <section className="ds-card min-w-0 p-4" data-summary="search" aria-labelledby="sg-search-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="sg-search-title" className="font-semibold">Поиск</h2>
        <Segmented label="Поисковик" value={engine} onChange={setEngine} options={[['google', 'Google'], ['yandex', 'Яндекс'], ['both', 'Оба']]} />
      </div>
      {w && (
        <p className="mt-2 text-xs text-[var(--text-muted)]" data-summary="search-dates">
          {engine === 'both' ? 'Общие даты: ' : ENGINE_LABEL[engine] + ': '}{range(w)}, сравнение с {dm(w.prevFrom)}–{dm(w.prevTo)}
        </p>
      )}
      {!w || !periods || !tp ? (
        <p className="mt-3 text-sm text-[var(--text-secondary)]">Дневных данных {engine === 'both' ? 'поиска' : ENGINE_LABEL[engine]} пока нет.</p>
      ) : (
        <>
          {engine === 'both' && (
            <p className="mt-2 text-xs text-[var(--text-muted)]">
              Плитки — {ENGINE_LABEL[tileEngine]}; на графике оба поисковика за одни даты.
              {later.map((e) => ' У ' + (e === 'google' ? 'Google' : 'Яндекса') + ' есть дни по ' + dm(windows[e]!.to) + ' — они видны в режиме ' + ENGINE_LABEL[e] + '.').join('')}
            </p>
          )}
          <div className="mt-3 grid grid-cols-2 gap-2 lg:grid-cols-4" role="group" aria-label="Показатель графика">
            {METRIC_ORDER.map((m) => {
              const cur = metricValue(tp.current, m);
              const prev = metricValue(tp.previous, m);
              const selected = metric === m;
              return (
                <button key={m} type="button" aria-pressed={selected} onClick={() => setMetric(m)}
                  className={`sg-tile min-w-0 rounded-lg border px-3 py-2 text-left ${selected ? 'border-[var(--text-secondary)] bg-[var(--bg-hover)]' : 'border-[var(--border)]'}`}>
                  <span className="block text-xs text-[var(--text-secondary)]">{METRIC_LABEL[m]}</span>
                  <span className={`block tabular-nums text-2xl font-semibold leading-tight ${cur === null ? 'text-base font-normal text-[var(--text-muted)]' : ''}`}>{fmtMetric(m, cur)}</span>
                  <Change metric={m} cur={cur} prev={prev} prevComplete={tp.previous.complete} />
                </button>
              );
            })}
          </div>
          <DayChart days={periods[tileEngine].currentDays.map((d) => d.day)} series={series} metric={metric} />
          <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-[var(--text-secondary)]">
            {series.map((s) => (
              <li key={s.key} className="flex items-center gap-1.5">
                <span aria-hidden className={`sg-bg inline-block w-4 ${s.dashed ? 'h-0 border-t-2 border-dashed bg-transparent opacity-70' : 'h-0.5'}`} style={s.dashed ? { ...colorVars(s.color), borderColor: 'var(--sg-c)' } : colorVars(s.color)} />
                <span>{s.label}</span>
              </li>
            ))}
          </ul>
          <Details>
            <p>Плитки и график: {ENGINE_LABEL[tileEngine]}. Период {dm(w.from)}–{dm(w.to)}, прошлый период {dm(w.prevFrom)}–{dm(w.prevTo)}. Сплошная линия — текущий период, пунктир — прошлый, выровненный по дню периода. Google и Яндекс в своём режиме показаны до своего последнего дня; общие даты — только в режиме «Оба».</p>
            {(['google', 'yandex'] as const).map((e) => {
              const p = periods[e];
              return (
                <p key={e}>
                  {ENGINE_LABEL[e]}: дневные данные {p.coverage ? `${dm(p.coverage.from)}–${dm(p.coverage.to)}` : 'не записаны'}
                  {!p.current.complete && p.coverage ? `; за период известно дней: ${p.current.knownDays} из ${w.days}` : ''}.
                  
                </p>
              );
            })}
            <p>CTR — клики, делённые на показы за период. Средняя позиция — средняя по дням с весом показов. Источники: Google Search Console (окончательные данные) и API Яндекс Вебмастера (история показов по всем запросам).</p>
          </Details>
        </>
      )}
    </section>
  );
}

// ── ИИ ─────────────────────────────────────────────────────────────────

function AiSummary({ rows, stats, days }: { rows: ChartMeasurementRow[]; stats: DailyStats | null; days: PeriodDays }) {
  const brandAvailable = hasBrandQuestions(rows);
  const [slice, setSlice] = useState<AiSliceKind>('nonbrand');
  const current: AiSliceKind = brandAvailable ? slice : 'nonbrand';
  const { panels, skipped } = useMemo(() => buildAiCharts(rows, current), [rows, current]);
  const ref = stats ? referralPeriod(stats, days) : null;
  const rw = ref?.window ?? null;

  // Доля по каждому ассистенту на последнюю дату его панели.
  const assistants = panels.flatMap((panel) => panel.series.map((s, i) => {
    const last = [...s.points].reverse().find((p) => p.state !== 'missing');
    return { key: `${panel.key}|${s.key}`, label: s.label, panel: panel.summary, point: last, color: AI_PALETTE[i % AI_PALETTE.length], dates: s.points.filter((p) => p.state === 'value').length };
  }));
  const answered = assistants.reduce((a, x) => a + (x.point?.state === 'value' ? x.point.total ?? 0 : 0), 0);
  const cited = assistants.reduce((a, x) => a + (x.point?.state === 'value' ? x.point.cited ?? 0 : 0), 0);
  const maxDates = Math.max(0, ...assistants.map((a) => a.dates));

  return (
    <section className="ds-card min-w-0 p-4" data-summary="ai" aria-labelledby="sg-ai-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="sg-ai-title" className="font-semibold">Ответы ИИ</h2>
        {brandAvailable && <Segmented label="Какие вопросы" value={current} onChange={setSlice} options={[['nonbrand', 'Без бренда'], ['brand', 'Брендовые']]} />}
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <div className="min-w-0 rounded-lg border border-[var(--border)] px-3 py-2">
          <p className="text-xs text-[var(--text-secondary)]">Доля ответов с vedarai.ru</p>
          {answered > 0 ? (
            <>
              <p className="tabular-nums text-2xl font-semibold leading-tight">{nf((cited / answered) * 100, 0)}%</p>
              <p className="text-xs tabular-nums text-[var(--text-secondary)]">{nf(cited)} из {nf(answered)} ответов</p>
            </>
          ) : <p className="text-sm text-[var(--text-muted)]">нет данных</p>}
        </div>
        <div className="min-w-0 rounded-lg border border-[var(--border)] px-3 py-2">
          <p className="text-xs text-[var(--text-secondary)]">Переходы из ИИ</p>
          {rw && <p className="text-xs text-[var(--text-muted)]" data-summary="ai-dates">{range(rw)}</p>}
          {ref && ref.visits !== null ? (
            <>
              <p className="tabular-nums text-2xl font-semibold leading-tight">{nf(ref.visits)}</p>
              <p className="text-xs text-[var(--text-secondary)]">
                {ref.previous === null ? 'прошлый период: нет данных' : `прошлый период: ${nf(ref.previous)}`}
              </p>
            </>
          ) : <p className="text-sm text-[var(--text-muted)]">нет данных</p>}
        </div>
      </div>
      {assistants.length > 0 ? (
        <ul className="mt-3 space-y-2">
          {assistants.map((a) => {
            const p = a.point;
            const share = p?.state === 'value' && p.total ? (p.cited ?? 0) / p.total : null;
            return (
              <li key={a.key} className="min-w-0 text-sm">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-1.5"><span aria-hidden className="sg-bg inline-block h-2.5 w-2.5 shrink-0 rounded-full" style={colorVars(a.color)} /><span className="break-words">{a.label}</span></span>
                  <span className="shrink-0 tabular-nums text-[var(--text-secondary)]">
                    {p?.state === 'value' ? `${nf(p.cited ?? 0)} / ${nf(p.total ?? 0)} · ${nf((share ?? 0) * 100, 0)}%` : p?.state === 'not_measured' ? 'не замерялось' : 'нет данных'}
                    {p ? ` · ${shortDay(p.day)}` : ''}
                  </span>
                </div>
                <div className="mt-1 h-2 rounded bg-[var(--bg-hover)]" aria-hidden>
                  {share !== null && share > 0 && <div className="sg-bg h-2 rounded" style={{ ...colorVars(a.color), width: `${Math.max(2, share * 100)}%` }} />}
                </div>
              </li>
            );
          })}
        </ul>
      ) : <p className="mt-3 text-sm text-[var(--text-secondary)]">Замеров ответов ИИ пока нет.</p>}
      {maxDates < 2 && assistants.length > 0 && <p className="mt-2 text-xs text-[var(--text-muted)]">Динамика появится со второго замера: пока у каждого ассистента одна дата.</p>}
      <Details>
        {panels.map((p) => <p key={p.key}>{p.summary}: {p.note}.</p>)}
        {panels.length > 1 && <p>Разные наборы вопросов или условия — доли ассистентов из разных панелей между собой не сравниваются. Общая доля сложена из ответов всех панелей выбранной части.</p>}
        {skipped.map((s) => <p key={s.id}>Не на графике: {s.engine}, {dm(s.day)} — {s.why} (№{s.id}).</p>)}
        <p>Переходы из ИИ — визиты по данным Яндекс Метрики (счётчик 114292233), источник перехода — ИИ-ассистент{ref?.bySource.length ? `: ${ref.bySource.map((s) => `${s.source} — ${nf(s.visits)}`).join(', ')}` : ''}.</p>
      </Details>
    </section>
  );
}

// ── Растущие и падающие ────────────────────────────────────────────────

function signed(n: number): string {
  return (n > 0 ? '↑ +' : n < 0 ? '↓ −' : '→ ') + nf(Math.abs(n));
}

function Movers({ stats, days }: { stats: DailyStats; days: PeriodDays }) {
  const [engine, setEngine] = useState<SearchEngineKey>(() => {
    const cov = stats.coverage;
    const has = (k: string) => cov.some((c) => c.source_key === k);
    return !has('google') && has('yandex') ? 'yandex' : 'google';
  });
  const [dir, setDir] = useState<'rising' | 'falling'>('rising');
  const [dim, setDim] = useState<ItemDimension>('page');
  const [metric, setMetric] = useState<MoverMetric>('clicks');
  const [all, setAll] = useState(false);
  const res = moversFor(stats, engine, dim, days);
  const list = res.available ? sortMovers(res.changes, metric, dir) : [];
  const shown = all ? list : list.slice(0, 5);
  const mw = res.window;
  const by = metric === 'clicks' ? 'кликам' : 'показам';
  const cell = (label: string, value: number, delta: number, active: boolean) => (
    <span className={'block text-xs ' + (active ? 'text-[var(--text-primary)]' : 'text-[var(--text-secondary)]')}>
      <span className="text-[var(--text-muted)]">{label} </span>
      <span className={active ? 'font-semibold' : ''}>{nf(value)}</span>
      <span> {signed(delta)}</span>
    </span>
  );
  return (
    <section className="ds-card min-w-0 p-4" data-summary="movers" aria-labelledby="sg-movers-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="sg-movers-title" className="font-semibold">Растущие и падающие</h2>
        <Segmented label="Поисковик" value={engine} onChange={(v) => { setEngine(v); setAll(false); }} options={[['google', 'Google'], ['yandex', 'Яндекс']]} />
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        <Segmented label="Рост или падение" value={dir} onChange={(v) => { setDir(v); setAll(false); }} options={[['rising', 'Растут'], ['falling', 'Падают']]} />
        <Segmented label="Страницы или запросы" value={dim} onChange={(v) => { setDim(v); setAll(false); }} options={[['page', 'Страницы'], ['query', 'Запросы']]} />
        <Segmented label="По кликам или показам" value={metric} onChange={(v) => { setMetric(v); setAll(false); }} options={[['clicks', 'Клики'], ['impressions', 'Показы']]} />
      </div>
      {mw && (
        <p className="mt-2 text-xs text-[var(--text-muted)]" data-summary="movers-dates">
          {ENGINE_LABEL[engine]}: {range(mw)}, сравнение с {dm(mw.prevFrom)}–{dm(mw.prevTo)}.
          {mw.basis === 'weeks' ? ' Это две последние доступные недели ' + (engine === 'google' ? 'Google' : 'Яндекса') + ' по ' + (dim === 'page' ? 'страницам' : 'запросам') + ': выбранные ' + days + ' дней вместе с прошлым периодом в этих строках не помещаются.' : ''}
        </p>
      )}
      {!res.available ? (
        <p className="mt-3 text-sm text-[var(--text-secondary)]">нет данных. {res.why}</p>
      ) : list.length === 0 ? (
        <p className="mt-3 text-sm text-[var(--text-secondary)]">{dir === 'rising' ? 'Выросших по ' + by + ' нет.' : 'Упавших по ' + by + ' нет.'}</p>
      ) : (
        <>
          <ul className="mt-3 divide-y divide-[var(--border)]">
            {shown.map((r: ItemChange) => (
              <li key={r.item} className="flex items-start justify-between gap-3 py-2 text-sm">
                <span className="min-w-0 break-words [overflow-wrap:anywhere]">{dim === 'page' ? r.item.replace(/^https?:\/\/(www\.)?vedarai\.ru/, '') || '/' : r.item}</span>
                <span className="shrink-0 text-right tabular-nums">
                  {cell('клики', r.clicks, r.delta, metric === 'clicks')}
                  {cell('показы', r.impressions, r.deltaImpressions, metric === 'impressions')}
                </span>
              </li>
            ))}
          </ul>
          {list.length > 5 && (
            <button type="button" className="sg-btn mt-1 text-sm text-[var(--ocean)] underline" onClick={() => setAll((v) => !v)}>
              {all ? 'Свернуть' : 'Показать все (' + nf(list.length) + ')'}
            </button>
          )}
        </>
      )}
      {mw && <Details><p>Клики и показы за {range(mw)} и изменение к {dm(mw.prevFrom)}–{dm(mw.prevTo)}. Даты — по строкам страниц и запросов этого поисковика, они могут кончаться раньше его общих дневных данных. Страница или запрос без строки в одном из отрезков считается с нулём в нём, если источник отдал этот отрезок целиком.</p></Details>}
    </section>
  );
}

export default function AnalyticsSummary({ daily, aiRows, tasksTotal }: { daily?: Block<DailyStats>; aiRows: ChartMeasurementRow[]; tasksTotal: number | null }) {
  const id = useId();
  const [days, setDays] = useState<PeriodDays>(7);
  const stats = daily?.ok ? daily.data : null;
  // Если дневные данные есть только у Яндекса, открываем его, а не пустой Google.
  const [engine, setEngine] = useState<EngineChoice>(() => {
    const cov = stats?.coverage ?? [];
    const has = (k: string) => cov.some((c) => c.source_key === k);
    return !has('google') && has('yandex') ? 'yandex' : 'google';
  });
  const w = stats ? (engine === 'both' ? periodWindow(stats, days) : engineWindow(stats, engine, days)) : null;
  return (
    <div className="sg-sum space-y-4" aria-labelledby={id}>
      <style>{CSS}</style>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 id={id} className="sr-only">Сводка</h2>
          <Segmented label="Период" value={days} onChange={setDays} options={PERIODS.map((p) => [p, (p + ' дней')] as [PeriodDays, string])} />
          <p className="mt-1 text-xs text-[var(--text-muted)]" data-summary="period-dates">
            {w
              ? (engine === 'both' ? 'Поиск, общие даты: ' : 'Поиск, ' + ENGINE_LABEL[engine] + ': ') + range(w) + ', сравнение с ' + dm(w.prevFrom) + '–' + dm(w.prevTo)
              : stats ? 'Поиск, ' + (engine === 'both' ? 'общие даты' : ENGINE_LABEL[engine]) + ': дневных данных нет' : 'Дневные данные ещё не записаны'}
          </p>
        </div>
        <a href="#seo-geo-tasks" className="sg-btn inline-flex shrink-0 items-center whitespace-nowrap text-sm text-[var(--ocean)] underline">К задачам{tasksTotal !== null ? ' · ' + nf(tasksTotal) : ''}</a>
      </div>
      {daily && !daily.ok && <p className="ds-card p-4 text-sm" role="alert">Дневная статистика не загрузилась. Это сбой чтения, а не «данных нет».</p>}
      {stats && <SearchSummary stats={stats} days={days} engine={engine} setEngine={setEngine} />}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <AiSummary rows={aiRows} stats={stats} days={days} />
        {stats ? <Movers stats={stats} days={days} /> : <section className="ds-card p-4"><h2 className="font-semibold">Растущие и падающие</h2><p className="mt-3 text-sm text-[var(--text-secondary)]">нет данных</p></section>}
      </div>
    </div>
  );
}
