'use client';

/**
 * Два графика журнала замеров: поисковики (показы и клики) и ответы ИИ
 * (доля ответов с vedarai.ru). Дизайн согласован с Эскизом 26.12.2026.
 * При 1–2 датах — компактные столбики, с 3-го дня — линия на SVG.
 * «Не измерено» — пропуск, а не ноль.
 */
import { useId, useState, type CSSProperties, type ReactNode } from 'react';
import {
  accumulatedDays, asChartRows, buildAiCharts, buildSearchCharts, chartDayRu, chartEngineLabel, hasBrandQuestions,
  type AiSliceKind, type ChartPanel, type ChartPoint, type ChartSeries, type SkippedMeasurement,
} from '@/lib/seo-geo/charts';
import type { Block, ChartMeasurementRow, MeasurementRow } from '@/lib/seo-geo/types';

const num = (n: number) => n.toLocaleString('ru-RU');
const pct = (v: number) => `${v.toLocaleString('ru-RU', { maximumFractionDigits: 1 })}%`;
const shortDay = (iso: string) => chartDayRu(iso).slice(0, 5);

type Vars = CSSProperties & Record<`--${string}`, string>;
const seriesVars = (s: { color: string; darkColor: string }): Vars => ({ '--sg-c': s.color, '--sg-cd': s.darkColor });

const CSS = `
.sg-charts { --sg-grid: var(--border, #D0D7DE); }
.sg-series { color: var(--sg-c); }
.sg-fill { background: var(--sg-c); }
.sg-stroke { stroke: var(--sg-c); }
.sg-dot { fill: var(--sg-c); }
[data-theme="dark"] .sg-series { color: var(--sg-cd); }
[data-theme="dark"] .sg-fill { background: var(--sg-cd); }
[data-theme="dark"] .sg-stroke { stroke: var(--sg-cd); }
[data-theme="dark"] .sg-dot { fill: var(--sg-cd); }
.sg-seg { min-height: 44px; }
@media (min-width: 1024px) { .sg-seg { min-height: 36px; } }
`;

function stateWords(p: ChartPoint, kind: 'search' | 'ai', slice: AiSliceKind): string {
  if (p.state === 'not_measured') return 'не замерялось';
  if (p.state === 'missing') return 'замера нет';
  if (p.state === 'no_total') {
    if (kind === 'search') return 'клики не переданы';
    return slice === 'brand' ? 'брендовых вопросов не было' : 'небрендовых вопросов нет или сырьё не сохранилось';
  }
  if (kind === 'ai') return `${num(p.cited ?? 0)} / ${num(p.total ?? 0)} · ${pct(p.value ?? 0)}`;
  return num(p.value ?? 0);
}

function Swatch({ s }: { s: { color: string; darkColor: string } }) {
  return <span aria-hidden className="sg-fill inline-block h-2.5 w-2.5 shrink-0 rounded-full" style={seriesVars(s)} />;
}

function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: Array<[T, string]>; onChange: (v: T) => void }) {
  return (
    <div role="group" aria-label={label} className="inline-flex rounded-lg border border-[var(--border)] p-0.5">
      {options.map(([v, text]) => (
        <button key={v} type="button" aria-pressed={value === v} onClick={() => onChange(v)}
          className={`sg-seg rounded-md px-3 text-sm ${value === v ? 'bg-[var(--bg-hover)] font-semibold text-[var(--text-primary)]' : 'text-[var(--text-secondary)]'}`}>
          {text}
        </button>
      ))}
    </div>
  );
}

/** Столбики при 1–2 датах: крупные числа, пропуск подписан словами. */
function Bars({ panel, series, kind, slice }: { panel: ChartPanel; series: ChartSeries[]; kind: 'search' | 'ai'; slice: AiSliceKind }) {
  const max = kind === 'ai' ? 100 : Math.max(1, ...series.flatMap((s) => s.points.map((p) => p.value ?? 0)));
  return (
    <div className="mt-3 grid gap-3" style={{ gridTemplateColumns: `repeat(${panel.days.length}, minmax(0, 1fr))` }}>
      {panel.days.map((day, di) => (
        <div key={day} className="min-w-0">
          <p className="text-xs text-[var(--text-muted)]">{chartDayRu(day)}</p>
          <div className="mt-1 flex items-end gap-3 border-b border-[var(--border)] pb-0" style={{ height: 132 }}>
            {series.map((s) => {
              const p = s.points[di];
              const has = p.state === 'value';
              const h = has ? Math.max(p.value! > 0 ? 4 : 2, Math.round((p.value! / max) * 84)) : 0;
              return (
                <div key={s.key} className="flex min-w-0 flex-1 flex-col items-center justify-end" title={`${s.label}, ${chartDayRu(day)}: ${stateWords(p, kind, slice)}`}>
                  {has ? (
                    <span className="sg-series tabular-nums text-xl font-semibold leading-tight" style={seriesVars(s)}>
                      {kind === 'ai' ? pct(p.value!) : num(p.value!)}
                    </span>
                  ) : (
                    <span className="text-center text-xs leading-tight text-[var(--text-muted)]">{stateWords(p, kind, slice)}</span>
                  )}
                  {has && kind === 'ai' && <span className="tabular-nums text-xs text-[var(--text-secondary)]">{num(p.cited ?? 0)} / {num(p.total ?? 0)}</span>}
                  {has && <span aria-hidden className="sg-fill mt-1 block w-full max-w-14 rounded-t" style={{ ...seriesVars(s), height: h }} />}
                  <span className="mt-1 max-w-full truncate text-xs text-[var(--text-secondary)]">{s.label}</span>
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

/** Линия с 3-го дня: нативный SVG, точки r=4, пропуски рвут линию. */
function Lines({ panel, series, kind, slice }: { panel: ChartPanel; series: ChartSeries[]; kind: 'search' | 'ai'; slice: AiSliceKind }) {
  const [active, setActive] = useState<number | null>(null);
  const W = 360, H = 170, L = kind === 'ai' ? 40 : 46, R = 12, T = 10, B = 24;
  const rawMax = Math.max(0, ...series.flatMap((s) => s.points.map((p) => p.value ?? 0)));
  const max = kind === 'ai' ? Math.max(100, Math.ceil(rawMax / 10) * 10) : niceMax(rawMax);
  const n = panel.days.length;
  const x = (i: number) => (n === 1 ? (L + W - R) / 2 : L + (i * (W - L - R)) / (n - 1));
  const y = (v: number) => T + (H - T - B) * (1 - v / max);
  const ticks = [0, 0.5, 1].map((f) => f * max);
  const labelEvery = Math.max(1, Math.ceil(n / 5));

  const segments = (s: ChartSeries) => {
    const out: string[][] = [];
    let cur: string[] = [];
    s.points.forEach((p, i) => {
      if (p.state === 'value') cur.push(`${x(i).toFixed(1)},${y(p.value!).toFixed(1)}`);
      else if (cur.length) { out.push(cur); cur = []; }
    });
    if (cur.length) out.push(cur);
    return out;
  };

  const pick = (clientX: number, el: SVGSVGElement) => {
    const rect = el.getBoundingClientRect();
    const px = ((clientX - rect.left) / rect.width) * W;
    let best = 0;
    for (let i = 1; i < n; i++) if (Math.abs(x(i) - px) < Math.abs(x(best) - px)) best = i;
    setActive(best);
  };

  return (
    <div className="relative mt-3">
      <svg viewBox={`0 0 ${W} ${H}`} className="block h-[170px] w-full touch-manipulation" role="img"
        aria-label={`${kind === 'ai' ? 'Доля ответов ИИ с vedarai.ru' : 'Поисковики'} по дням: ${series.map((s) => s.label).join(', ')}`}
        onMouseMove={(e) => pick(e.clientX, e.currentTarget)} onMouseLeave={() => setActive(null)}
        onClick={(e) => pick(e.clientX, e.currentTarget)}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="var(--sg-grid)" strokeWidth={1} />
            <text x={L - 6} y={y(t) + 4} textAnchor="end" fontSize={11} fill="var(--text-muted)" style={{ fontVariantNumeric: 'tabular-nums' }}>
              {kind === 'ai' ? `${Math.round(t)}%` : num(Math.round(t))}
            </text>
          </g>
        ))}
        {panel.days.map((d, i) => (i % labelEvery === 0 || i === n - 1) && (
          <text key={d} x={x(i)} y={H - 6} textAnchor={i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'} fontSize={11} fill="var(--text-muted)">{shortDay(d)}</text>
        ))}
        {active !== null && <line x1={x(active)} x2={x(active)} y1={T} y2={H - B} stroke="var(--text-muted)" strokeDasharray="3 3" />}
        {series.map((s) => (
          <g key={s.key} className="sg-series" style={seriesVars(s)}>
            {segments(s).map((seg, i) => seg.length > 1
              ? <polyline key={i} className="sg-stroke" points={seg.join(' ')} fill="none" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
              : null)}
            {s.points.map((p, i) => p.state === 'value' && (
              <circle key={p.day} className="sg-dot" cx={x(i)} cy={y(p.value!)} r={4} stroke="var(--bg-card)" strokeWidth={1.5} />
            ))}
          </g>
        ))}
      </svg>
      {active !== null && (
        <div role="status" className="pointer-events-none absolute top-1 z-10 rounded-md border border-[var(--border)] bg-[var(--bg-card)] px-2 py-1 text-xs shadow"
          style={{ left: `${(x(active) / W) * 100}%`, transform: x(active) > W / 2 ? 'translateX(-105%)' : 'translateX(5%)' }}>
          <p className="font-semibold">{chartDayRu(panel.days[active])}</p>
          {series.map((s) => (
            <p key={s.key} className="flex items-center gap-1.5 whitespace-nowrap">
              <Swatch s={s} /><span>{s.label}:</span>
              <span className="tabular-nums">{stateWords(s.points[active], kind, slice)}</span>
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

function niceMax(v: number): number {
  if (v <= 0) return 1;
  const pow = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * pow >= v) return m * pow;
  return 10 * pow;
}

function Skipped({ rows }: { rows: SkippedMeasurement[] }) {
  if (rows.length === 0) return null;
  return (
    <ul className="mt-2 space-y-0.5 text-xs text-[var(--text-muted)]">
      {rows.map((r) => <li key={r.id}>Не на графике: {chartEngineLabel(r.engine)}, {chartDayRu(r.day)} — {r.why} (№{r.id}).</li>)}
    </ul>
  );
}

function PanelNote({ panel, children }: { panel: ChartPanel; children?: ReactNode }) {
  return (
    <>
      <p className="mt-2 break-words text-xs text-[var(--text-muted)]">{panel.note}</p>
      {children}
      {panel.days.length < 3 && <p className="mt-2 text-xs text-[var(--text-secondary)]">{accumulatedDays(panel.days.length)}</p>}
    </>
  );
}

function SearchCard({ rows }: { rows: ChartMeasurementRow[] }) {
  const [metric, setMetric] = useState<'impressions' | 'clicks'>('impressions');
  const { panels, skipped } = buildSearchCharts(rows, metric);
  return (
    <div className="ds-card min-w-0 p-4" data-chart="search">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">Поисковики: Google и Яндекс</h3>
        <Segmented label="Что показать" value={metric} onChange={setMetric} options={[['impressions', 'Показы'], ['clicks', 'Клики']]} />
      </div>
      {panels.length === 0 && <p className="mt-3 text-sm text-[var(--text-secondary)]">Состоявшихся замеров поисковиков с итогом по сайту пока нет.</p>}
      {panels.map((panel) => (
        <div key={panel.key} className="mt-2">
          {panel.days.length < 3
            ? <Bars panel={panel} series={panel.series} kind="search" slice="nonbrand" />
            : <Lines panel={panel} series={panel.series} kind="search" slice="nonbrand" />}
          <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
            {panel.latest.map((l) => (
              <li key={l.key} className="flex items-center gap-1.5">
                <Swatch s={l} />
                <span>{l.label}</span>
                <span className="tabular-nums text-[var(--text-secondary)]">
                  показы {l.impressions === null ? 'не переданы' : num(l.impressions)}, клики {l.clicks === null ? 'не переданы' : num(l.clicks)} · {chartDayRu(l.day)}
                </span>
              </li>
            ))}
          </ul>
          <PanelNote panel={panel} />
        </div>
      ))}
      {panels.length > 1 && <p className="mt-2 text-xs text-[var(--text-muted)]">Панели сняты за разные окна или разными способами — между собой их числа не сравниваются.</p>}
      <Skipped rows={skipped} />
    </div>
  );
}

function AiCard({ rows }: { rows: ChartMeasurementRow[] }) {
  const brandAvailable = hasBrandQuestions(rows);
  const [slice, setSlice] = useState<AiSliceKind>('nonbrand');
  const [hidden, setHidden] = useState<Record<string, boolean>>({});
  const { panels, skipped } = buildAiCharts(rows, brandAvailable ? slice : 'nonbrand');
  const current: AiSliceKind = brandAvailable ? slice : 'nonbrand';
  return (
    <div className="ds-card min-w-0 p-4" data-chart="ai">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">Ответы ИИ с vedarai.ru</h3>
        {brandAvailable && (
          <Segmented label="Какие вопросы" value={slice} onChange={setSlice} options={[['nonbrand', 'Без бренда'], ['brand', 'Брендовые']]} />
        )}
      </div>
      <p className="mt-1 text-xs text-[var(--text-muted)]">
        {current === 'brand' ? 'Доля ответов с vedarai.ru на вопросы, где назван Ведар.' : 'Доля ответов с vedarai.ru на вопросы без названия Ведара.'}
      </p>
      {panels.length === 0 && <p className="mt-3 text-sm text-[var(--text-secondary)]">Состоявшихся замеров ответов ИИ пока нет.</p>}
      {panels.map((panel) => {
        const visible = panel.series.filter((s) => !hidden[`${panel.key}|${s.key}`]);
        return (
          <div key={panel.key} className="mt-2">
            <div className="mt-2 flex flex-wrap gap-2">
              {panel.series.map((s) => {
                const last = [...s.points].reverse().find((p) => p.state === 'value');
                const off = !!hidden[`${panel.key}|${s.key}`];
                const frac = last
                    ? `${num(last.cited ?? 0)}/${num(last.total ?? 0)}`
                    : s.points.some((p) => p.state === 'not_measured') ? 'не замерялось'
                      : s.points.some((p) => p.state === 'no_total') ? (current === 'brand' ? 'брендовых вопросов не было' : 'нет данных')
                        : 'нет данных';
                return (
                  <button key={s.key} type="button" aria-pressed={!off} onClick={() => setHidden((h) => ({ ...h, [`${panel.key}|${s.key}`]: !off }))}
                    className={`inline-flex min-h-11 items-center gap-1.5 rounded-full border border-[var(--border)] px-3 text-xs ${off ? 'opacity-50 line-through' : ''}`}>
                    <Swatch s={s} /><span>{s.label} · <span className="tabular-nums">{frac}</span></span>
                  </button>
                );
              })}
            </div>
            {visible.length === 0
              ? <p className="mt-3 text-sm text-[var(--text-secondary)]">Все ряды скрыты — нажмите на подпись, чтобы вернуть.</p>
              : panel.days.length < 3
                ? <Bars panel={panel} series={visible} kind="ai" slice={current} />
                : <Lines panel={panel} series={visible} kind="ai" slice={current} />}
            <PanelNote panel={panel} />
          </div>
        );
      })}
      {panels.length > 1 && <p className="mt-2 text-xs text-[var(--text-muted)]">Панели сняты на разных наборах вопросов или в разных условиях — между собой их доли не сравниваются.</p>}
      <Skipped rows={skipped} />
    </div>
  );
}

export default function MeasurementCharts({ rows, charts }: { rows: MeasurementRow[]; charts?: Block<ChartMeasurementRow[]> }) {
  const id = useId();
  const data = charts?.ok ? charts.data : asChartRows(rows);
  return (
    <div className="sg-charts" aria-labelledby={id}>
      <style>{CSS}</style>
      <p id={id} className="sr-only">Графики замеров</p>
      {charts && !charts.ok && <p className="mb-2 text-xs text-[var(--text-muted)]">Полная история для графиков не прочиталась, показан журнал.</p>}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <SearchCard rows={data} />
        <AiCard rows={data} />
      </div>
    </div>
  );
}
