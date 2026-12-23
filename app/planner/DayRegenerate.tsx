'use client';
/**
 * «Пересобрать 1 день» — кнопка на карточке дня в /planner (Планер Ведара 2.0, этап 2).
 *
 * Заменяет только один выбранный день на следующую подходящую альтернативу
 * (проверенный тур или самостоятельное место из базы), не ломая остальной маршрут.
 * Повторное нажатие перебирает варианты по кругу; «Отменить» возвращает прежний день.
 */
import { useRef, useState } from 'react';
import { Loader2, RefreshCw, Undo2 } from 'lucide-react';
import type { DayPlan } from './planner-types';
import type { SelfPlace } from '@/lib/planner/self-place-day';
import { loadDayOptions } from './DayCompare';
import {
  applyRegenerateCandidate,
  buildRegeneratePool,
  canRegenerateDay,
  pickNextCandidate,
  type RegenerateCandidate,
} from '@/lib/planner/regenerate-day';

export async function fetchRegenerateCandidates(params: {
  day: DayPlan;
  days: readonly DayPlan[];
  date: string;
  people: number;
}): Promise<{ pool: RegenerateCandidate[]; hadError: boolean }> {
  const { day, days, date, people } = params;
  const month = Number((date || '').slice(5, 7)) || new Date().getMonth() + 1;

  const query: Record<string, string> = {
    mode: 'compare',
    activity_type: day.activityType || 'volcano',
    zone: day.zone || 'avachinsky',
    participants: String(Math.max(1, people)),
    limit: '8',
  };
  if (date) query.date = date;
  if (day.realTour?.tourId) query.exclude = day.realTour.tourId;

  const [tourRes, placesRes] = await Promise.all([
    loadDayOptions(query),
    fetch(`/api/planner/self-places?month=${month}`)
      .then((r) => r.json() as Promise<{ success?: boolean; places?: SelfPlace[] | null }>)
      .catch(() => null),
  ]);

  const tours = tourRes.state === 'done' ? tourRes.options : [];
  const places = placesRes?.success && Array.isArray(placesRes.places) ? placesRes.places : [];
  const hadError = tourRes.state === 'error' && places.length === 0;
  const pool = buildRegeneratePool(day, days, tours, places);
  return { pool, hadError };
}

export function DayRegenerate({
  day,
  days,
  date,
  people,
  youngestChild,
  onReplace,
}: {
  day: DayPlan;
  days: readonly DayPlan[];
  date: string;
  people: number;
  youngestChild: number | null;
  onReplace: (dayNum: number, next: DayPlan) => void;
}) {
  const eligibility = canRegenerateDay(days, day);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [canUndo, setCanUndo] = useState(false);

  const originalRef = useRef<DayPlan | null>(null);
  const poolRef = useRef<RegenerateCandidate[] | null>(null);
  const seenRef = useRef<string[]>([]);

  if (!eligibility.ok) return null;

  async function handleRegenerate() {
    if (busy) return;
    setBusy(true);
    setNote(null);

    try {
      if (!originalRef.current) {
        originalRef.current = day;
      }

      let pool = poolRef.current;
      if (!pool) {
        const res = await fetchRegenerateCandidates({ day, days, date, people });
        if (res.hadError) {
          setNote('Варианты сейчас не загрузились — проверьте связь.');
          return;
        }
        pool = res.pool;
        poolRef.current = pool;
      }

      const pick = pickNextCandidate(pool, seenRef.current);
      if (!pick.candidate) {
        setNote('Других свободных вариантов на этот день не нашлось.');
        return;
      }

      seenRef.current = pick.nextSeenIds;
      const nextDay = applyRegenerateCandidate(day, pick.candidate, { people, youngestChild });
      onReplace(day.day, nextDay);
      setCanUndo(true);
      setNote(
        pick.cycled
          ? `Круг вариантов начат заново: «${pick.candidate.label}».`
          : `Заменили на «${pick.candidate.label}».`,
      );
    } finally {
      setBusy(false);
    }
  }

  function handleUndo() {
    const prev = originalRef.current;
    if (!prev) return;
    onReplace(day.day, prev);
    originalRef.current = null;
    poolRef.current = null;
    seenRef.current = [];
    setCanUndo(false);
    setNote('Вернули исходный вариант дня.');
  }

  return (
    <div className="px-3 pb-2 flex flex-wrap items-center gap-2" data-day-regenerate={day.day}>
      <button
        type="button"
        disabled={busy}
        onClick={() => void handleRegenerate()}
        className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-card)] px-2.5 py-1.5 text-[11.5px] font-semibold text-[var(--accent)] hover:bg-[var(--accent-muted)] transition-colors disabled:opacity-50"
        data-day-regenerate-btn={day.day}
      >
        {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
        Пересобрать день
      </button>

      {canUndo && (
        <button
          type="button"
          onClick={handleUndo}
          className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--bg-card)] px-2.5 py-1.5 text-[11.5px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          data-day-regenerate-undo={day.day}
        >
          <Undo2 className="w-3.5 h-3.5" />
          Отменить
        </button>
      )}

      {note && (
        <span className="text-[11px] text-[var(--text-secondary)] leading-snug" data-day-regenerate-note>
          {note}
        </span>
      )}
    </div>
  );
}
