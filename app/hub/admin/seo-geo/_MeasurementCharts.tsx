'use client';

/**
 * Два графика рабочего места Сыщика: поисковики (показы и клики) и ответы ИИ
 * (доля ответов с vedarai.ru). Дизайн согласован с Эскизом 26.12.2026.
 * Поисковики: при одной дате — компактная плитка без столбика (панели с разными
 * периодами считают свой максимум, и столбики выглядели бы равными), при двух —
 * столбики, с 3-го дня — линия. Ответы ИИ: при 1–2 датах столбики, с 3-го — линия.
 * «Не измерено» — пропуск, а не ноль.
 * В основном виде — только короткие подписи (период, даты, условия);
 * способ съёма, набор вопросов и профиль — в свёрнутом «Подробнее».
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

/** Короткая шапка панели: период или условия, у одной даты — и сама дата. */
function PanelHead({ panel }: { panel: ChartPanel }) {
  const oneDay = panel.days.length === 1;
  return (
    <p className="mt-2 flex flex-wrap gap-x-2 text-xs text-[var(--text-secondary)]">
      <span className="font-medium text-[var(--text-primary)]">{panel.summary}</span>
      {oneDay && <span className="text-[var(--text-muted)]">{chartDayRu(panel.days[0])}</span>}
    </p>
  );
}

/**
 * Столбики при 1–2 датах. Число подписано один раз — над столбиком.
 * Подпись пропуска переносится по словам и не выходит за свой столбец.
 */
function Bars({ panel, series, kind, slice }: { panel: ChartPanel; series: ChartSeries[]; kind: 'search' | 'ai'; slice: AiSliceKind }) {
  const max = kind === 'ai' ? 100 : Math.max(1, ...series.flatMap((s) => s.points.map((p) => p.value ?? 0)));
  const many = panel.days.length > 1;
  return (
    <div className="mt-1.5 grid gap-3" style={{ gridTemplateColumns: `repeat(${panel.days.length}, minmax(0, 1fr))` }}>
      {panel.days.map((day, di) => (
        <div key={day} className="min-w-0">
          {many && <p className="text-xs text-[var(--text-muted)]">{chartDayRu(day)}</p>}
          <div className="flex items-end justify-center gap-1.5 border-b border-[var(--border)] sm:gap-3" style={{ height: 124 }}>
            {series.map((s) => {
              const p = s.points[di];
              const has = p.state === 'value';
              const h = has ? Math.max(p.value! > 0 ? 4 : 2, Math.round((p.value! / max) * 80)) : 0;
              return (
                <div key={s.key} className="flex h-full min-w-0 max-w-24 flex-1 flex-col items-center justify-end" title={`${s.label}, ${chartDayRu(day)}: ${stateWords(p, kind, slice)}`}>
                  {has ? (
                    <span className="sg-series tabular-nums text-xl font-semibold leading-tight" style={seriesVars(s)}>
                      {kind === 'ai' ? pct(p.value!) : num(p.value!)}
                    </span>
                  ) : (
                    <span className="block w-full hyphens-auto break-words text-center text-[11px] leading-tight text-[var(--text-muted)] [overflow-wrap:anywhere]">
                      {stateWords(p, kind, slice)}
                    </span>
                  )}
                  {has && kind === 'ai' && <span className="tabular-nums text-xs text-[var(--text-secondary)]">{num(p.cited ?? 0)} / {num(p.total ?? 0)}</span>}
                  {has && <span aria-hidden className="sg-fill mt-1 block w-full max-w-14 rounded-t" style={{ ...seriesVars(s), height: h }} />}
                  <span data-bar-label className="mt-1 block w-full break-words text-center text-[11px] leading-tight text-[var(--text-secondary)] sm:text-xs">{s.label}</span>
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * Поисковики при одной дате: компактная плитка на ряд — название, крупное число,
 * период и дата. Без столбика: высота столбика при одном замере ничего не показывает.
 */
function Tiles({ panel, series }: { panel: ChartPanel; series: ChartSeries[] }) {
  const day = panel.days[0];
  return (
    <div className="mt-2 grid gap-2" style={{ gridTemplateColumns: `repeat(${series.length}, minmax(0, 1fr))` }}>
      {series.map((s) => {
        const p = s.points[0];
        const has = p.state === 'value';
        return (
          <div key={s.key} data-tile className="min-w-0 rounded-lg border border-[var(--border)] px-3 py-2">
            <p className="flex items-center gap-1.5 text-xs text-[var(--text-secondary)] sm:text-sm">
              <Swatch s={s} /><span className="break-words">{s.label}</span>
            </p>
            {has ? (
              <p className="sg-series tabular-nums text-2xl font-semibold leading-tight" style={seriesVars(s)}>{num(p.value!)}</p>
            ) : (
              <p className="break-words text-sm text-[var(--text-muted)]">{stateWords(p, 'search', 'nonbrand')}</p>
            )}
            <p className="mt-0.5 flex flex-wrap gap-x-1.5 text-xs text-[var(--text-muted)]">
              <span>{panel.summary}</span>
              <span>{chartDayRu(day)}</span>
            </p>
          </div>
        );
      })}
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
    if (rect.width <= 0 || rect.height <= 0) return;
    // viewBox 0 0 W H при preserveAspectRatio по умолчанию (xMidYMid meet): на карточке шире 360 px
    // рисунок масштабируется по высоте и стоит по центру, по бокам — пустые поля.
    const scale = Math.min(rect.width / W, rect.height / H);
    const offsetX = (rect.width - W * scale) / 2;
    const px = (clientX - rect.left - offsetX) / scale;
    let best = 0;
    for (let i = 1; i < n; i++) if (Math.abs(x(i) - px) < Math.abs(x(best) - px)) best = i;
    setActive(best);
  };

  return (
    <div className="relative mt-2">
      <svg viewBox={`0 0 ${W} ${H}`} className="block h-[170px] w-full touch-manipulation" role="img"
        aria-label={`${kind === 'ai' ? 'Доля ответов ИИ с vedarai.ru' : 'Поисковики'} по дням: ${series.map((s) => s.label).join(', ')}`}
        onMouseMove={(e) => pick(e.clientX, e.currentTarget)} onMouseLeave={() => setActive(null)}
        onClick={(e) => pick(e.clientX, e.currentTarget)}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="var(--sg-grid)" strokeWidth={1} />
            <text x={L - 6} y={y(t) + 4} textAnchor="end" fontSize={11} fill="var(--text-muted)" style={{ fontVariantNumeric: 'tabular-nums' }}>
              {kind === 'ai' ? `${tick(t)}%` : tick(t)}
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

/** Подпись деления оси без округления: середина шкалы 5 или 25 — это 2,5 или 12,5, а не 3 или 13. */
const tick = (t: number) => t.toLocaleString('ru-RU', { maximumFractionDigits: 2 });

function niceMax(v: number): number {
  if (v <= 0) return 1;
  const pow = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * pow >= v) return m * pow;
  return 10 * pow;
}

/** Свёрнутые технические подробности: способ съёма, набор вопросов, профиль, пропуски. */
function Details({ children }: { children: ReactNode }) {
  return (
    <details className="mt-2 text-xs text-[var(--text-muted)]">
      <summary className="inline-flex min-h-11 cursor-pointer items-center text-[var(--text-secondary)] lg:min-h-8">Подробнее</summary>
      <div className="mt-1 space-y-1 break-words">{children}</div>
    </details>
  );
}

function SkippedList({ rows }: { rows: SkippedMeasurement[] }) {
  if (rows.length === 0) return null;
  return (
    <ul className="space-y-0.5">
      {rows.map((r) => <li key={r.id}>Не на графике: {chartEngineLabel(r.engine)}, {chartDayRu(r.day)} — {r.why} (№{r.id}).</li>)}
    </ul>
  );
}

function SearchCard({ rows }: { rows: ChartMeasurementRow[] }) {
  const [metric, setMetric] = useState<'impressions' | 'clicks'>('impressions');
  const { panels, skipped } = buildSearchCharts(rows, metric);
  const few = panels.some((p) => p.days.length < 3);
  const sideBySide = panels.length > 1 && panels.every((p) => p.days.length < 3 && p.series.length === 1);
  return (
    <div className="ds-card min-w-0 p-4" data-chart="search">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">Поисковики: Google и Яндекс</h3>
        <Segmented label="Что показать" value={metric} onChange={setMetric} options={[['impressions', 'Показы'], ['clicks', 'Клики']]} />
      </div>
      {panels.length === 0 && <p className="mt-3 text-sm text-[var(--text-secondary)]">Состоявшихся замеров поисковиков с итогом по сайту пока нет.</p>}
      <div className={sideBySide ? 'grid grid-cols-2 gap-3' : ''}>
        {panels.map((panel) => (
          <div key={panel.key} className="min-w-0">
            {panel.days.length > 1 && <PanelHead panel={panel} />}
            {panel.days.length === 1
              ? <Tiles panel={panel} series={panel.series} />
              : panel.days.length === 2
                ? <Bars panel={panel} series={panel.series} kind="search" slice="nonbrand" />
              : (
                <>
                  <Lines panel={panel} series={panel.series} kind="search" slice="nonbrand" />
                  <ul className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-xs">
                    {panel.series.map((s) => <li key={s.key} className="flex items-center gap-1.5"><Swatch s={s} /><span>{s.label}</span></li>)}
                  </ul>
                </>
              )}
          </div>
        ))}
      </div>
      {panels.length > 1 && <p className="mt-2 text-xs text-[var(--text-muted)]">Разные периоды или способы съёма — числа рядом не сравниваются.</p>}
      {(panels.length > 0 || skipped.length > 0) && (
        <Details>
          {panels.map((panel) => (
            <p key={panel.key}>
              {panel.summary}: {panel.note}. {metric === 'impressions' ? 'Клики' : 'Показы'} за последнюю дату:{' '}
              {panel.latest.map((l) => {
                const v = metric === 'impressions' ? l.clicks : l.impressions;
                return `${l.label} ${v === null ? 'не переданы' : num(v)}`;
              }).join(', ')}.
            </p>
          ))}
          {few && <p>{accumulatedDays(Math.max(...panels.map((p) => p.days.length)))}</p>}
          <SkippedList rows={skipped} />
        </Details>
      )}
    </div>
  );
}

function AiCard({ rows }: { rows: ChartMeasurementRow[] }) {
  const brandAvailable = hasBrandQuestions(rows);
  const [slice, setSlice] = useState<AiSliceKind>('nonbrand');
  const [hidden, setHidden] = useState<Record<string, boolean>>({});
  const current: AiSliceKind = brandAvailable ? slice : 'nonbrand';
  const { panels, skipped } = buildAiCharts(rows, current);
  const few = panels.some((p) => p.days.length < 3);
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
        const bars = panel.days.length < 3;
        const anyHidden = panel.series.some((s) => hidden[`${panel.key}|${s.key}`]);
        return (
          <div key={panel.key} className="mt-1">
            <PanelHead panel={panel} />
            {/* На столбиках имя ряда уже стоит под столбиком; чипы — легенда линии и способ вернуть скрытый ряд. */}
            {(!bars || anyHidden) && (
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {panel.series.map((s) => {
                  const off = !!hidden[`${panel.key}|${s.key}`];
                  return (
                    <button key={s.key} type="button" aria-pressed={!off} onClick={() => setHidden((h) => ({ ...h, [`${panel.key}|${s.key}`]: !off }))}
                      className={`inline-flex min-h-9 items-center gap-1.5 rounded-full border border-[var(--border)] px-2.5 text-xs ${off ? 'opacity-50 line-through' : ''}`}>
                      <Swatch s={s} /><span>{s.label}</span>
                    </button>
                  );
                })}
              </div>
            )}
            {visible.length === 0
              ? <p className="mt-3 text-sm text-[var(--text-secondary)]">Все ряды скрыты — нажмите на подпись, чтобы вернуть.</p>
              : bars
                ? <Bars panel={panel} series={visible} kind="ai" slice={current} />
                : <Lines panel={panel} series={visible} kind="ai" slice={current} />}
          </div>
        );
      })}
      {panels.length > 1 && <p className="mt-2 text-xs text-[var(--text-muted)]">Разные наборы вопросов или условия — доли рядом не сравниваются.</p>}
      {(panels.length > 0 || skipped.length > 0) && (
        <Details>
          {panels.map((panel) => <p key={panel.key}>{panel.summary}: {panel.note}.</p>)}
          {few && <p>{accumulatedDays(Math.max(...panels.map((p) => p.days.length)))}</p>}
          <SkippedList rows={skipped} />
        </Details>
      )}
    </div>
  );
}

export default function MeasurementCharts({ rows, charts }: { rows: MeasurementRow[]; charts?: Block<ChartMeasurementRow[]> }) {
  const id = useId();
  const data = charts?.ok ? charts.data : asChartRows(rows);
  return (
    <div className="sg-charts" aria-labelledby={id}>
      <style>{CSS}</style>
      <h2 id={id} className="ds-h2 mb-3 pt-1">Динамика: поиск и ответы ИИ</h2>
      {charts && !charts.ok && <p className="mb-2 text-xs text-[var(--text-muted)]">Полная история для графиков не прочиталась, показан журнал.</p>}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <SearchCard rows={data} />
        <AiCard rows={data} />
      </div>
    </div>
  );
}
