'use client';

/**
 * Оценка маршрута на сегодня в навигаторе — блок карточки маршрута, а не
 * вторая вёрстка того же. Кнопку ведения он не запирает: тому, кто уже вышел,
 * линия и компас нужны (lib/routes/verdict-presentation).
 */
import { ChevronRight, CloudOff, OctagonX, TriangleAlert } from 'lucide-react';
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

/** Есть что сказать на ходу: запрет, «Осторожно» или «узнать не удалось». */
export function todayNeedsWords(today: RouteToday | undefined): boolean {
  return today !== undefined && (today.state === 'failed' || today.data !== null);
}

/**
 * Строка наверху экрана ведения, пока лист свёрнут. Запрет — в две строки и
 * красным, «Осторожно» и отказ — в одну: вес растёт с опасностью. Нажатие
 * разворачивает лист, где тот же ответ стоит целиком.
 */
export function RouteTodayStrip({ today, onOpen }: { today: RouteToday; onOpen: () => void }) {
  const v = today.state === 'ok' ? today.data?.verdict : undefined;
  if (today.state === 'ok' && !v) return null;
  const ban = v?.status === 'no';
  const Icon = ban ? OctagonX : v ? TriangleAlert : CloudOff;
  const text = v ? `${v.label}: ${v.reason}` : 'Обстановку на сегодня узнать не удалось';
  return (
    <button type="button" onClick={onOpen} data-field-today aria-label={`${text}. Подробнее`}
      className="flex items-center gap-2 min-h-[44px] text-left" style={{ color: ban ? 'var(--danger)' : 'var(--warning)' }}>
      <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
      <span className={`flex-1 min-w-0 ${ban ? 'line-clamp-2 font-semibold' : 'truncate'}`}>{text}</span>
      <ChevronRight className="w-4 h-4 shrink-0" aria-hidden="true" />
    </button>
  );
}
