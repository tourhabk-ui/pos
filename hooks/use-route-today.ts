'use client';

/**
 * hooks/use-route-today.ts — оценка маршрутов на сегодня для навигатора.
 *
 * До 31.12 экран «На маршруте» о дне не спрашивал вовсе: первыми предлагались
 * «Ключевская сопка» и «Мутновский» в день, когда карточки тех же маршрутов
 * говорили «Не сегодня» по сводке МЧС. Правило здесь не своё: тот же ответ
 * `/api/routes/[id]/verdict` и тот же отбор, что у карточки (`routeCardVerdict`).
 *
 * Исходы (§4.0): ответа ещё нет — записи нет; `ok` с `data: null` — говорить
 * нечего; `failed` — узнать не удалось, и это не «ограничений нет».
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { routeCardVerdict, type CardVerdictInput } from '@/lib/routes/route-card-status';
import { logSwallowedFailure } from '@/lib/observability/swallowed';

export type RouteToday =
  | { state: 'ok'; data: CardVerdictInput | null }
  | { state: 'failed' };

/** Столько запросов идёт разом: каждый ответ сервер собирает из нескольких чтений. */
const PARALLEL = 3;

function isVerdict(d: unknown): d is CardVerdictInput {
  if (typeof d !== 'object' || d === null) return false;
  const { verdict, signals } = d as Record<string, unknown>;
  return typeof verdict === 'object' && verdict !== null && typeof signals === 'object' && signals !== null;
}

export async function fetchRouteToday(id: string): Promise<RouteToday> {
  try {
    const r = await fetch(`/api/routes/${encodeURIComponent(id)}/verdict`);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const d: unknown = await r.json();
    if (!isVerdict(d)) throw new Error('ответ не похож на оценку маршрута');
    return { state: 'ok', data: routeCardVerdict(d) };
  } catch (err) {
    logSwallowedFailure('trail', 'route verdict', err);
    return { state: 'failed' };
  }
}

/**
 * @param ids маршруты, которые человек сейчас видит
 * @param epoch номер получаса: сменился — ответы спрашиваются заново
 * @param online связь есть; вернулась — неудачные спрашиваются ещё раз
 */
export function useRouteToday(ids: readonly string[], epoch: number, online: boolean): Record<string, RouteToday> {
  const [known, setKnown] = useState<Record<string, RouteToday>>({});
  const asked = useRef(new Map<string, { epoch: number; failed: boolean }>());
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  const key = useMemo(() => [...new Set(ids)].join(','), [ids]);

  useEffect(() => {
    if (!key) return;
    const queue = key.split(',').filter((id) => {
      const a = asked.current.get(id);
      return !a || a.epoch !== epoch || (a.failed && online);
    });
    for (const id of queue) asked.current.set(id, { epoch, failed: false });
    const worker = async () => {
      for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
        const current = id;
        const res = await fetchRouteToday(current);
        if (res.state === 'failed') asked.current.set(current, { epoch, failed: true });
        if (!alive.current) return;
        setKnown((prev) => {
          const was = prev[current];
          // Запрет, узнанный раньше, отказ сети не снимает.
          if (res.state === 'failed' && was?.state === 'ok' && was.data) return prev;
          return { ...prev, [current]: res };
        });
      }
    };
    for (let i = 0; i < PARALLEL; i += 1) void worker();
  }, [key, epoch, online]);

  return known;
}
