'use client';

/** Доли по дням замера — две линии: ответы со ссылкой на сайт и ответы, где назван домен. */
import type { AiShare } from '@/lib/pr-studio/analytics-calc';
import { niceMax, useWidth } from './_Bars';
import { day, percent, shortDay } from './_words';

const HEIGHT = 180;
const LEFT = 48;
const TOP = 12;
const PLOT = HEIGHT - TOP - 24;
const LINES = [
  { field: 'link', label: 'Со ссылкой на сайт', color: 'var(--chart-1)' },
  { field: 'domain', label: 'С упоминанием домена', color: 'var(--chart-2)' },
] as const;

/** days — весь период по порядку: точка стоит на своём дне, а не через равный шаг. */
export default function Shares({ days, points }: { days: readonly string[]; points: ReadonlyArray<AiShare & { day: string }> }) {
  const { ref, width } = useWidth();
  const share = (p: AiShare, f: 'link' | 'domain') => (p.answers === 0 ? 0 : (p[f] / p.answers) * 100);
  const max = Math.min(100, niceMax(Math.max(...points.flatMap((p) => [share(p, 'link'), share(p, 'domain')]))));
  const inner = width - LEFT - 12;
  const x = (d: string) => LEFT + (days.indexOf(d) / Math.max(1, days.length - 1)) * inner;
  const y = (v: number) => TOP + PLOT - (v / max) * PLOT;
  // Подписи дат не наезжают друг на друга: первая, последняя и те, что помещаются.
  const labels: string[] = [];
  for (const p of points) if (labels.length === 0 || x(p.day) - x(labels[labels.length - 1]) >= 48) labels.push(p.day);
  return (
    <div>
      <ul aria-label="Обозначения" className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-[var(--text-secondary)]">
        {LINES.map((l) => <li key={l.field} className="flex items-center gap-2"><span aria-hidden="true" className="h-0.5 w-4" style={{ background: l.color }} />{l.label}</li>)}
      </ul>
      <div ref={ref}>
        <svg width={width} height={HEIGHT} role="img" aria-label="Доля ответов ИИ со ссылкой на сайт и с упоминанием домена по дням замера. Значения — в таблице под графиком." className="block max-w-full">
          {[0, max / 2, max].map((v) => (
            <g key={v}>
              <line x1={LEFT} x2={width} y1={y(v)} y2={y(v)} stroke="var(--border)" />
              <text x={LEFT - 8} y={y(v) + 4} textAnchor="end" className="fill-[var(--text-secondary)] text-xs tabular-nums">{percent(v, 100)}</text>
            </g>
          ))}
          {LINES.map((l) => (
            <g key={l.field}>
              <polyline fill="none" stroke={l.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" points={points.map((p) => `${x(p.day)},${y(share(p, l.field))}`).join(' ')} />
              {points.map((p) => (
                <circle key={p.day} cx={x(p.day)} cy={y(share(p, l.field))} r={5} fill={l.color} stroke="var(--bg-card)" strokeWidth={2}>
                  <title>{`${day(p.day)} — ${l.label.toLowerCase()}: ${p[l.field]} из ${p.answers}`}</title>
                </circle>
              ))}
            </g>
          ))}
          {labels.map((d) => <text key={d} x={x(d)} y={HEIGHT - 6} textAnchor={x(d) > width - 40 ? 'end' : x(d) < LEFT + 20 ? 'start' : 'middle'} className="fill-[var(--text-secondary)] text-xs tabular-nums">{shortDay(d)}</text>)}
        </svg>
      </div>
      <details className="mt-2 text-sm">
        <summary className="min-h-[44px] cursor-pointer py-3 text-[var(--text-secondary)]">Значения таблицей</summary>
        <table className="w-full border-collapse text-left">
          <caption className="sr-only">Ответы ИИ по дням замера</caption>
          <thead><tr className="border-b border-[var(--border)] text-[var(--text-secondary)]">{['День', 'Ответов', 'Со ссылкой', 'С доменом'].map((h) => <th key={h} scope="col" className="py-2 pr-4 font-semibold">{h}</th>)}</tr></thead>
          <tbody>{points.map((p) => (
            <tr key={p.day} className="border-b border-[var(--border)] tabular-nums last:border-b-0">
              <td className="py-2 pr-4">{day(p.day)}</td><td className="py-2 pr-4">{p.answers}</td><td className="py-2 pr-4">{p.link}</td><td className="py-2">{p.domain}</td>
            </tr>
          ))}</tbody>
        </table>
      </details>
    </div>
  );
}
