'use client';

/**
 * Высоты всего пути на экране «На маршруте».
 *
 * «Профиль впереди» показывает подъём только до следующей точки. Силы же
 * считают на весь остаток: сколько ещё вверх и сколько вниз. График — тот же,
 * что на карточке маршрута (ReliefChart), с отметкой «вы здесь».
 *
 * Место на графике говорится, только когда оно известно (§4.0): человек на
 * линии, GPS живой, и путь не проходит здесь дважды.
 */

import { useMemo } from 'react';
import ReliefChart from '@/components/routes/ReliefChart';
import { remainingRelief, type PlaceOnTrack, type ReliefPoint } from '@/lib/routes/relief';

export interface RouteHeightsRelief {
  ascentM: number;
  descentM: number;
  points: ReliefPoint[];
  source: string | null;
}

export function RouteHeights({ relief, place }: { relief: RouteHeightsRelief; place: PlaceOnTrack | null }) {
  const { points } = relief;
  const hereM = place?.kind === 'at' ? place.dM : null;
  const left = useMemo(
    () => (hereM === null || points.length < 2 ? null : remainingRelief(points, hereM, points[points.length - 1].dM)),
    [points, hereM],
  );
  if (points.length < 2) return null;
  return (
    <section data-field-route-heights className="w-full">
      <ReliefChart title="Высоты всего пути" points={points} minM={null} maxM={null} source={relief.source} hereM={hereM} />
      <dl className="mt-1.5 space-y-0.5 text-xs text-[var(--text-secondary)]">
        <div className="flex justify-between gap-3">
          <dt>Весь путь</dt>
          <dd className="tabular-nums whitespace-nowrap">↑ {relief.ascentM} м · ↓ {relief.descentM} м</dd>
        </div>
        {left && left.points.length >= 2 && (
          <div className="flex justify-between gap-3 font-medium text-[var(--text-primary)]">
            <dt>От вас до конца линии</dt>
            <dd className="tabular-nums whitespace-nowrap">↑ {left.ascentM} м · ↓ {left.descentM} м</dd>
          </div>
        )}
      </dl>
      {hereM === null && (
        <p className="mt-1 text-xs text-[var(--text-muted)]">
          {place?.kind === 'ambiguous'
            ? 'Путь проходит здесь дважды: по координатам не понять, туда вы идёте или обратно.'
            : 'Отметка «вы здесь» появится, когда вы будете на линии и GPS даст точное место.'}
        </p>
      )}
    </section>
  );
}
