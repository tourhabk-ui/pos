'use client';

/** Строка «повернуть до …» на экране «На маршруте» (lib/field/turn-back). */
import { turnBack, type WayOut } from '@/lib/field/turn-back';

export function TurnBackLine({ way, now, onlyPast = false, className = '' }: {
  /** Путь идущей записи; null — запись не идёт или едут на машине. */
  way: WayOut | null;
  now: number;
  /** Свёрнутый лист: только когда крайнее время прошло. */
  onlyPast?: boolean;
  className?: string;
}) {
  const t = turnBack(way, now);
  if (!t || (onlyPast && !t.past)) return null;
  return (
    <p className={`text-xs tabular-nums text-[var(--text-secondary)] ${className}`} data-field-turn-back>
      {t.text}
    </p>
  );
}
