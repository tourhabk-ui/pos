'use client';

/**
 * Оценка маршрута на сегодня в навигаторе — блок карточки маршрута, а не
 * вторая вёрстка того же. Кнопку ведения он не запирает: тому, кто уже вышел,
 * линия и компас нужны (lib/routes/verdict-presentation).
 */
import RouteVerdict from '@/components/routes/RouteVerdict';
import type { RouteToday } from '@/hooks/use-route-today';

export function RouteTodayNotice({ routeId, today }: { routeId: string; today: RouteToday | undefined }) {
  if (!today) {
    return <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Проверяем обстановку на сегодня…</p>;
  }
  if (today.state === 'failed') {
    return (
      <p role="status" className="text-xs px-3 py-2 rounded-lg" style={{ background: 'var(--bg-hover)', color: 'var(--warning)' }}>
        Обстановку на сегодня узнать не удалось. Это не значит, что ограничений нет.
      </p>
    );
  }
  if (!today.data) return null;
  return <RouteVerdict routeId={routeId} data={today.data} cardWording />;
}

/** Слово у строки выбора: место «На карте» занимает ограничение дня. */
export function RouteTodayMark({ today, fallback }: { today: RouteToday | undefined; fallback: string }) {
  const v = today?.state === 'ok' ? today.data?.verdict : undefined;
  const color = v?.status === 'no' ? 'var(--danger)' : v?.status === 'caution' ? 'var(--warning)' : 'var(--ocean)';
  return <span className="text-xs font-semibold shrink-0" style={{ color }}>{v ? v.label : fallback}</span>;
}
