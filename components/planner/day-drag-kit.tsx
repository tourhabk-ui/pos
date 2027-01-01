'use client';

import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import type { DayPlan } from '@/app/planner/planner-types';
import { logSwallowedFailure } from '@/lib/observability/swallowed';

/**
 * Перетаскивание дней плана — отдельным файлом (01.01).
 *
 * Библиотека перетаскивания весит 58 КБ, а нужна только готовому плану: до
 * этого дня её качал каждый, кто открыл планер. Теперь она просится вместе со
 * сборкой плана. Исходов три (§4.0): ещё грузится, приехала, не приехала. Не
 * приехала (нет сети, выкат посреди сеанса) — дни показаны без ручки
 * перетаскивания: план важнее возможности его переставить.
 */
export interface DayListProps {
  values: DayPlan[];
  onReorder: (days: DayPlan[]) => void;
  className?: string;
  children: ReactNode;
}

export interface DayItemProps {
  value: DayPlan;
  onDragEnd?: () => void;
  className?: string;
  style?: CSSProperties;
  'data-day-continuation'?: 'true';
  /** Начало перетаскивания для ручки; null — переставлять нечем. */
  children: (startDrag: ((e: React.PointerEvent) => void) | null) => ReactNode;
}

export interface DayDragKit {
  List: (props: DayListProps) => ReactNode;
  Item: (props: DayItemProps) => ReactNode;
}

export const PLAIN_DAY_KIT: DayDragKit = {
  List: ({ className, children }) => <ul className={className}>{children}</ul>,
  Item: ({ className, style, children, 'data-day-continuation': continuation }) => (
    <li className={className} style={style} data-day-continuation={continuation}>{children(null)}</li>
  ),
};

/** Дольше этого план не ждёт: показывается без перетаскивания. */
export const DRAG_WAIT_MS = 3000;

let loaded: DayDragKit | null = null;

/** Загрузить набор заранее: следующий список получит его с первого кадра. */
export async function loadDayDragKit(): Promise<DayDragKit> {
  loaded ??= (await import('./DayDrag')).DRAG_DAY_KIT;
  return loaded;
}

/**
 * null — ещё грузится. Набор, с которым список показан, до конца страницы не
 * меняется: смена компонента пересоздала бы карточки вместе с тем, что человек
 * в них открыл.
 */
export function useDayDragKit(needed: boolean): DayDragKit | null {
  const [kit, setKit] = useState<DayDragKit | null>(loaded);
  useEffect(() => {
    if (!needed || kit) return;
    let alive = true;
    const settle = (next: DayDragKit) => { if (alive) { alive = false; setKit(next); } };
    const timer = setTimeout(() => settle(PLAIN_DAY_KIT), DRAG_WAIT_MS);
    loadDayDragKit()
      .then(settle)
      .catch((err: unknown) => { logSwallowedFailure('planner-day-drag', 'загрузка перетаскивания дней', err); settle(PLAIN_DAY_KIT); });
    return () => { alive = false; clearTimeout(timer); };
  }, [needed, kit]);
  return kit;
}
