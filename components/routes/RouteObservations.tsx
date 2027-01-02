'use client';

/**
 * Наблюдения туристов у маршрута за две недели (#5040, часть 1).
 *
 * Блок не исчезает, когда наблюдений нет или их не удалось прочитать: пустое
 * место читалось бы как «на тропе всё спокойно, никто ничего не видел». Три
 * исхода называются разными словами (§4.0). Правило отбора — на самой
 * странице: одобрено модератором, за 2 недели, в пределах 3 км от точек
 * маршрута; текст — со слов туриста.
 */
import { useEffect, useState } from 'react';
import { MessageSquareText } from 'lucide-react';
import {
  OBSERVATION_RADIUS_KM,
  OBSERVATION_WINDOW_DAYS,
  daysAgoWords,
  observationsFrom,
  type RouteObservations as Observations,
} from '@/lib/routes/route-observations';

type Loaded = Observations | { state: 'network' };

export function useRouteObservations(routeId: string): Loaded | null {
  // Ответ хранится вместе с id маршрута, для которого он пришёл: после
  // перехода на другой маршрут прежний ответ не показывается под новым, пока
  // идёт новый запрос (наблюдения — это опасности, чужая тропа тут хуже пустоты).
  const [loaded, setLoaded] = useState<{ routeId: string; data: Loaded } | null>(null);
  useEffect(() => {
    if (!routeId) return;
    let alive = true;
    const put = (data: Loaded) => { if (alive) setLoaded({ routeId, data }); };
    fetch(`/api/routes/${encodeURIComponent(routeId)}/observations`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`ответ ${r.status}`))))
      // Чужая форма ответа — «не прочитано», а не «наблюдений нет».
      .then((body: unknown) => put(observationsFrom(body) ?? { state: 'unknown', reason: 'db' }))
      .catch(() => put({ state: 'network' }));
    return () => { alive = false; };
  }, [routeId]);
  return loaded && loaded.routeId === routeId ? loaded.data : null;
}

const WEEKS = OBSERVATION_WINDOW_DAYS / 7;

function kmWords(km: number): string {
  if (km < 0.1) return 'у точки маршрута';
  return `${km.toLocaleString('ru-RU', { maximumFractionDigits: 1 })} км от точки маршрута`;
}

function unknownWords(data: Loaded): string {
  if (data.state === 'network') return 'Наблюдения туристов не проверены: нет связи.';
  if (data.state === 'unknown' && data.reason === 'no_points') {
    return 'Наблюдения туристов не проверены: у маршрута нет координат, их не к чему привязать.';
  }
  return 'Наблюдения туристов не проверены: не удалось прочитать.';
}

export function RouteObservationsView({ data }: { data: Loaded }) {
  return (
    <section
      className="rounded-xl border border-[var(--border)] bg-[var(--bg-card)] px-3.5 py-3"
      data-testid="route-observations"
      aria-labelledby="route-observations-title"
    >
      <div className="flex items-start gap-2.5">
        <MessageSquareText className="w-4 h-4 mt-0.5 shrink-0 text-[var(--ocean)]" aria-hidden="true" />
        <div className="min-w-0 text-sm">
          <h2 id="route-observations-title" className="font-semibold text-[var(--text-primary)] text-balance">
            Наблюдения туристов за {WEEKS} недели
          </h2>
          {data.state === 'ok' ? (
            <>
              <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                Одобрены модератором, в пределах {OBSERVATION_RADIUS_KM} км от точек маршрута.
                Со слов туриста, не проверено.
              </p>
              {data.items.length === 0 ? (
                <p className="mt-2 text-[var(--text-secondary)]" data-testid="route-observations-empty">
                  За {WEEKS} недели наблюдений рядом с маршрутом нет.
                </p>
              ) : (
                <ul className="mt-2 space-y-2">
                  {data.items.map((o) => (
                    <li key={o.id}>
                      <p className="text-xs text-[var(--text-muted)] tabular-nums">
                        <span className="font-semibold text-[var(--text-primary)]">{o.typeLabel}</span>
                        {' · '}{daysAgoWords(o.daysAgo)}{' · '}{kmWords(o.km)}
                      </p>
                      {/* Отметка без описания уходит под своим названием — не повторяем его. */}
                      {o.text.trim() !== o.typeLabel && (
                        <p className="text-[var(--text-secondary)] break-words">{o.text}</p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </>
          ) : (
            <p className="mt-1 text-[var(--text-secondary)]" data-testid="route-observations-unknown">
              {unknownWords(data)}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}

export function RouteObservations({ routeId }: { routeId: string }) {
  const data = useRouteObservations(routeId);
  // Пока ответа нет — ничего: «загрузка» здесь не факт о тропе.
  if (!data) return null;
  return <RouteObservationsView data={data} />;
}
