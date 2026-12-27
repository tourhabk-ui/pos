'use client';

/**
 * Столбцы по дням с накоплением, на SVG. Значения не только цветом: подсказка
 * на столбце, легенда и таблица под графиком называют их словами.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { OTHER_SERIES, UNLINKED_SERIES, stackDays, type DayPoint, type StackedDay } from '@/lib/pr-studio/series';
import { day, num, shortDay } from './_words';

const LEFT = 36;
const TOP = 8;
const AXIS = 24;

/** Ширина контейнера: SVG рисуется в своих пикселях, иначе подписи сжимаются на телефоне. */
export function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const seen = new ResizeObserver(([e]) => { if (e.contentRect.width > 0) setWidth(Math.round(e.contentRect.width)); });
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  return { ref, width };
}

/** Верх шкалы: круглое число не меньше наибольшего значения, чётное — чтобы середина была целой. */
export function niceMax(max: number): number {
  if (max <= 2) return 2;
  const power = 10 ** Math.floor(Math.log10(max));
  const step = [1, 2, 4, 5, 6, 8, 10].map((m) => m * power).find((v) => v >= max) ?? 10 * power;
  return step % 2 === 0 ? step : step + 1;
}

/** Цвет ряда по его месту в slots; без места — «остальные». */
function colorOf(series: string, slots: readonly string[]): string {
  if (series === UNLINKED_SERIES) return 'var(--chart-none)';
  const i = slots.indexOf(series);
  return i < 0 ? 'var(--chart-other)' : `var(--chart-${i + 1})`;
}

/** Ряды одного дня в порядке цветов: свои площадки, остальные вместе, не связанные. */
function folded(d: StackedDay, slots: readonly string[]) {
  const value = (s: string) => d.parts.find((p) => p.series === s)?.value ?? 0;
  const rest = d.parts.filter((p) => !slots.includes(p.series) && p.series !== UNLINKED_SERIES).reduce((n, p) => n + p.value, 0);
  return [...slots.map((s) => ({ series: s, value: value(s) })), { series: OTHER_SERIES, value: rest }, { series: UNLINKED_SERIES, value: value(UNLINKED_SERIES) }]
    .filter((p) => p.value > 0);
}

function roundedTop(x: number, y: number, w: number, h: number): string {
  const r = Math.min(4, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

export default function Bars({ label, unit, days, points, slots, nameOf, height = 180 }: {
  /** О чём график — для подписи и таблицы. */
  label: string;
  /** Что считает столбец: «публикаций», «переходов». */
  unit: string;
  days: readonly string[];
  points: readonly DayPoint[];
  slots: readonly string[];
  nameOf: (series: string) => string;
  height?: number;
}) {
  const { ref, width } = useWidth();
  const [at, setAt] = useState<number | null>(null);
  const stacks = useMemo(() => stackDays(days, points), [days, points]);
  const max = niceMax(Math.max(0, ...stacks.map((d) => d.total)));
  const plot = height - TOP - AXIS;
  const band = (width - LEFT) / Math.max(1, days.length);
  const bar = Math.max(1, Math.min(24, band - (band > 6 ? 2 : 0.5)));
  const y = (v: number) => TOP + plot - (v / max) * plot;
  const every = Math.max(1, Math.ceil(days.length / Math.max(2, Math.floor((width - LEFT) / 56))));
  const legend = useMemo(() => {
    const seen = new Set(stacks.flatMap((d) => folded(d, slots).map((p) => p.series)));
    return [...slots, OTHER_SERIES, UNLINKED_SERIES].filter((s) => seen.has(s));
  }, [stacks, slots]);
  const shown = at === null ? null : stacks[at];
  const filled = stacks.filter((d) => d.total > 0);
  const total = filled.reduce((n, d) => n + d.total, 0);

  return (
    <div>
      {legend.length > 1 && (
        <ul aria-label="Обозначения" className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-[var(--text-secondary)]">
          {legend.map((s) => (
            <li key={s} className="flex items-center gap-2">
              <span aria-hidden="true" className="h-3 w-3 rounded-sm" style={{ background: colorOf(s, slots) }} />{nameOf(s)}
            </li>
          ))}
        </ul>
      )}
      <div ref={ref} className="relative" onPointerLeave={() => setAt(null)}>
        <svg width={width} height={height} role="img" aria-label={`${label}: ${num(total)} ${unit} за ${days.length} дн. Значения — в таблице под графиком.`} className="block max-w-full">
          {[0, max / 2, max].map((v) => (
            <g key={v}>
              <line x1={LEFT} x2={width} y1={y(v)} y2={y(v)} stroke="var(--border)" />
              <text x={LEFT - 8} y={y(v) + 4} textAnchor="end" className="fill-[var(--text-secondary)] text-xs tabular-nums">{num(v, 1)}</text>
            </g>
          ))}
          {stacks.map((d, i) => {
            const x = LEFT + i * band + (band - bar) / 2;
            let base = 0;
            const parts = folded(d, slots);
            return (
              <g key={d.day}>
                {at === i && <rect x={LEFT + i * band} y={TOP} width={band} height={plot} fill="var(--bg-hover)" />}
                {parts.map((p, n) => {
                  const top = y(base + p.value);
                  const full = y(base) - top;
                  base += p.value;
                  // Зазор 2 px между соседними рядами: различие держится не на одном цвете.
                  const h = Math.max(1, n > 0 && full > 4 ? full - 2 : full);
                  return n === parts.length - 1
                    ? <path key={p.series} d={roundedTop(x, top, bar, h)} fill={colorOf(p.series, slots)} />
                    : <rect key={p.series} x={x} y={top} width={bar} height={h} fill={colorOf(p.series, slots)} />;
                })}
                {i % every === 0 && LEFT + i * band + 32 <= width && (
                  <text x={LEFT + i * band + band / 2} y={height - 6} textAnchor="middle" className="fill-[var(--text-secondary)] text-xs tabular-nums">{shortDay(d.day)}</text>
                )}
                <rect x={LEFT + i * band} y={0} width={band} height={height} fill="transparent" onPointerEnter={() => setAt(i)} onPointerDown={() => setAt(i)} />
              </g>
            );
          })}
        </svg>
        {shown && at !== null && (
          <div
            className="pointer-events-none absolute top-0 z-10 w-max max-w-[220px] rounded-lg border border-[var(--border)] bg-[var(--bg-card)] p-3 text-xs shadow-lg"
            style={at > days.length / 2 ? { right: width - (LEFT + at * band) + 8 } : { left: LEFT + (at + 1) * band + 8 }}
          >
            <p className="font-semibold tabular-nums">{day(shown.day)}: {num(shown.total)}</p>
            {shown.parts.map((p) => (
              <p key={p.series} className="mt-1 flex items-center gap-2 text-[var(--text-secondary)]">
                <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-sm" style={{ background: colorOf(p.series, slots) }} />
                <span>{nameOf(p.series)}</span><span className="ml-auto pl-2 tabular-nums text-[var(--text-primary)]">{num(p.value)}</span>
              </p>
            ))}
          </div>
        )}
      </div>
      {filled.length > 0 && (
        <details className="mt-2 text-sm">
          <summary className="min-h-[44px] cursor-pointer py-3 text-[var(--text-secondary)]">Значения таблицей</summary>
          <table className="w-full border-collapse text-left">
            <caption className="sr-only">{label}, по дням</caption>
            <thead><tr className="border-b border-[var(--border)] text-[var(--text-secondary)]"><th scope="col" className="py-2 pr-4 font-semibold">День</th><th scope="col" className="py-2 pr-4 font-semibold">Всего</th><th scope="col" className="py-2 font-semibold">Из чего</th></tr></thead>
            <tbody>
              {filled.map((d) => (
                <tr key={d.day} className="border-b border-[var(--border)] align-top last:border-b-0">
                  <td className="py-2 pr-4 tabular-nums">{day(d.day)}</td>
                  <td className="py-2 pr-4 tabular-nums">{num(d.total)}</td>
                  <td className="py-2 text-[var(--text-secondary)]">{d.parts.map((p) => `${nameOf(p.series)} — ${num(p.value)}`).join(', ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </div>
  );
}
