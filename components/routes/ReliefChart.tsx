/**
 * components/routes/ReliefChart.tsx
 *
 * График высот всего маршрута для карточки /routes/[id].
 *
 * До 03.10 на карточке были только четыре числа (набор, сброс, мин, макс), а
 * сам профиль сервер уже считал и отдавал полем `relief` — им пользовался
 * только экран «На маршруте» (срез «впереди»). У Organic Maps и Gaia профиль
 * стоит на карточке, и решение «осилю ли я этот подъём» человек принимает
 * дома, а не на тропе.
 *
 * Правило то же, что у среза в поле: рисуем только `reliable` профиль. Высот в
 * данных нет — графика нет вовсе, а не ровная линия из ничего. Высоты из
 * модели рельефа подписаны словами: у модели нет ям, троп и свежих осыпей.
 */

export interface ReliefPointView { dM: number; zM: number }

interface Props {
  points: ReliefPointView[];
  minM: number | null;
  maxM: number | null;
  /** Откуда высоты: null — из самого трека, строка — дозаполнены моделью. */
  source: string | null;
  /**
   * Подпись, когда длина маршрута на карточке взята из паспорта, а не из
   * линии (`reliefPassportNote`, #3568): ось профиля может с ней не совпадать.
   */
  note?: string | null;
  /** Подпись графика; по умолчанию «Профиль высот». */
  title?: string;
  /** Где человек, метры от начала линии. Нет — отметки нет: место неизвестно. */
  hereM?: number | null;
}

const W = 320;
const H = 112;
const TOP = 10;
const BOTTOM = 102;

/** Точка профиля на нужном расстоянии: между отсчётами — по прямой. */
function spotOn(points: ReliefPointView[], dM: number): ReliefPointView {
  const i = points.findIndex((p) => p.dM >= dM);
  if (i <= 0) return { dM, zM: points[i === 0 ? 0 : points.length - 1].zM };
  const a = points[i - 1];
  const b = points[i];
  const t = b.dM === a.dM ? 0 : (dM - a.dM) / (b.dM - a.dM);
  return { dM, zM: Math.round(a.zM + (b.zM - a.zM) * t) };
}

export default function ReliefChart({ points, minM, maxM, source, note, title = 'Профиль высот', hereM = null }: Props) {
  if (points.length < 2) return null;
  const maxD = points[points.length - 1].dM || 1;
  const zs = points.map((p) => p.zM);
  const lo = Math.min(...zs);
  const hi = Math.max(...zs);
  const range = Math.max(1, hi - lo);
  const xy = points.map((p) => ({
    x: (p.dM / maxD) * W,
    y: BOTTOM - ((p.zM - lo) / range) * (BOTTOM - TOP),
  }));
  const line = xy.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const km = maxD / 1000;
  const top = Math.round(maxM ?? hi);
  const bottom = Math.round(minM ?? lo);
  const here = hereM === null ? null : spotOn(points, Math.max(0, Math.min(maxD, hereM)));

  return (
    <figure className="m-0">
      <figcaption className="flex items-baseline justify-between mb-1.5 text-[11px] text-[var(--text-muted)]">
        <span>
          {title}
          {source && <span> · по модели рельефа</span>}
        </span>
        <span className="tabular-nums">{km < 10 ? km.toFixed(1) : Math.round(km)} км</span>
      </figcaption>
      {/* Подписи высот — в своей колонке слева, а не поверх графика: линия
          профиля начинается у левого края и перечёркивала «487 м» / «490 м»
          (13.12). Колонка стоит рядом с графиком, а не над ним: линия подписей не касается. */}
      <div className="flex w-full h-28 rounded-lg overflow-hidden border border-[var(--border)]"
        style={{ background: 'color-mix(in srgb, var(--success) 6%, var(--bg-card))' }}>
        <div className="flex w-14 shrink-0 flex-col whitespace-nowrap justify-between border-r border-[var(--border)] bg-[var(--bg-card)] px-1.5 py-1.5 text-[10px] tabular-nums leading-none text-[var(--text-secondary)]" data-testid="relief-axis">
          <span>{top} м</span>
          <span>{bottom} м</span>
        </div>
        <div className="relative h-full min-w-0 flex-1">
        <svg className="h-full w-full" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none"
          role="img" aria-label={`Профиль высот: от ${bottom} до ${top} м на ${km.toFixed(1)} км${here ? `. Вы на ${(here.dM / 1000).toFixed(1)} км, высота около ${here.zM} м` : ''}`}>
          <polyline points={`0,${H} ${line} ${W},${H}`}
            fill="color-mix(in srgb, var(--success) 14%, transparent)" stroke="none" />
          <polyline points={line} fill="none" stroke="var(--success)" strokeWidth="2"
            strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        </svg>
        {/* Отметка — поверх графика, а не внутри него: график растянут по
            ширине, и круг в нём стал бы овалом. Пройденное приглушено. */}
        {here && (
          <>
            <span aria-hidden="true" className="absolute inset-y-0 left-0 opacity-50 bg-[var(--bg-card)]"
              style={{ width: `${(here.dM / maxD) * 100}%` }} />
            <span aria-hidden="true" data-relief-here
              className="absolute w-3 h-3 -ml-1.5 -mt-1.5 rounded-full border-2 border-[var(--bg-card)] bg-[var(--accent)]"
              style={{ left: `${(here.dM / maxD) * 100}%`, top: `${((BOTTOM - ((here.zM - lo) / range) * (BOTTOM - TOP)) / H) * 100}%` }} />
          </>
        )}
        </div>
      </div>
      {note && <p className="mt-1.5 text-[11px] text-[var(--text-muted)] leading-snug">{note}</p>}
    </figure>
  );
}
