'use client';
/**
 * «Поправить в один тап» — чипы правок над днями готового плана
 * (Планер Ведара 2.0, этап 1; слово владельца «го», 18.12).
 *
 * Каждый чип меняет живой план на экране, смета пересчитывается сама
 * (она считается от дней и состава плана), а сохранение отправляет те же
 * дни в «Мои маршруты». Любую правку можно отменить одной кнопкой.
 */
import { useRef, useState } from 'react';
import { Loader2, Undo2 } from 'lucide-react';
import type { DayPlan } from './planner-types';
import { countEmptyPlanDays, fillFreePlanDays } from '@/lib/planner/fill-free-days';
import type { SelfPlace } from '@/lib/planner/self-place-day';
import { loadDayOptions } from './DayCompare';
import { dayWithOption, isMultiDayTourDay, type CompareDay } from '@/lib/planner/day-options';
import { swapDays, type PlanBDay } from '@/lib/planner/weather-plan-b';
import {
  REFINE_CHIPS, cheaperOption, oceanTargetDay, planHasOcean, weatherPlanB, type RefineChip,
} from '@/lib/planner/refine-chips';
import type { BudgetTier } from '@/lib/planner/constants';

type Tier = BudgetTier;

export interface RefineSnapshot {
  days: DayPlan[];
  tier: Tier;
}

export function PlanRefineChips({ days, tier, people, youngestChild, dateOf, onApply, onUndo }: {
  days: DayPlan[];
  tier: Tier;
  people: number;
  youngestChild: number | null;
  /** Дата дня по номеру, YYYY-MM-DD; пусто — дат нет. */
  dateOf: (day: number) => string;
  /** Месяц поездки для мест самостоятельного дня. */
  onApply: (next: RefineSnapshot) => void;
  onUndo: (prev: RefineSnapshot) => void;
}) {
  const [busy, setBusy] = useState<RefineChip | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const undoRef = useRef<RefineSnapshot | null>(null);
  const [canUndo, setCanUndo] = useState(false);

  const month = Number((dateOf(1) || '').slice(5, 7)) || new Date().getMonth() + 1;

  async function selfPlaces(): Promise<SelfPlace[] | null> {
    try {
      const r = await fetch(`/api/planner/self-places?month=${month}`);
      const j = (await r.json()) as { success?: boolean; places?: SelfPlace[] | null };
      return j?.success && Array.isArray(j.places) ? j.places : null;
    } catch {
      return null;
    }
  }

  function commit(before: RefineSnapshot, next: RefineSnapshot, text: string) {
    undoRef.current = before;
    setCanUndo(true);
    onApply(next);
    setNote(text);
  }

  async function run(chip: RefineChip) {
    if (busy) return;
    setBusy(chip);
    setNote(null);
    const before: RefineSnapshot = { days, tier };
    try {
      if (chip === 'fill') {
        const empty = countEmptyPlanDays(days);
        if (empty === 0) { setNote('Свободных дней в плане нет — все дни заполнены.'); return; }
        const places = await selfPlaces();
        if (!places || places.length === 0) { setNote('Места для самостоятельных дней сейчас не прочитались — план не менял.'); return; }
        const res = fillFreePlanDays(days, places, '');
        if (res.filled.length === 0) { setNote('Подходящих мест из базы для свободных дней не нашлось — план не менял.'); return; }
        const left = countEmptyPlanDays(res.days);
        commit(before, { days: res.days, tier }, `Свободные дни заполнены местами из базы Ведара: ${res.filled.map((n) => `день ${n}`).join(', ')}.${left > 0 ? ` Осталось свободных: ${left}.` : ''}`);
        return;
      }

      if (chip === 'budget') {
        const lower: Tier = tier === 'premium' ? 'comfort' : 'economy';
        const next = [...days];
        const changed: string[] = [];
        for (let i = 0; i < next.length; i++) {
          const d = next[i]!;
          if (!d.realTour || d.type !== 'activity') continue;
          if (isMultiDayTourDay(next as unknown as CompareDay[], d as unknown as CompareDay)) continue;
          const date = dateOf(d.day);
          if (!date) continue;
          const load = await loadDayOptions({ mode: 'same', activity_type: d.activityType, zone: d.zone, date, participants: String(people), exclude: d.realTour.tourId, limit: '4' });
          if (load.state !== 'done') continue;
          const pick = cheaperOption(d as unknown as CompareDay, load.options, people);
          if (!pick) continue;
          next[i] = dayWithOption(d, pick, people, youngestChild);
          changed.push(`день ${d.day}`);
        }
        if (changed.length === 0 && lower === tier) {
          setNote('Дешевле уже некуда: уровень жилья «Эконом», а туров дешевле на те же даты в каталоге нет.');
          return;
        }
        const tierText = lower !== tier ? ` Уровень жилья — «${lower === 'economy' ? 'Эконом' : 'Комфорт'}».` : '';
        commit(before, { days: next, tier: lower }, (changed.length > 0
          ? `Туры заменены на более дешёвые того же занятия: ${changed.join(', ')}.`
          : 'Туров дешевле на те же даты в каталоге нет — дни не менялись.') + tierText);
        return;
      }

      if (chip === 'ocean') {
        if (planHasOcean(days)) { setNote('Океан в плане уже есть.'); return; }
        const target = oceanTargetDay(days);
        if (!target) { setNote('Нет дня, куда поставить океан, не вытесняя тур: свободного, самостоятельного или дня отдыха.'); return; }
        const date = dateOf(target.day);
        if (date) {
          const load = await loadDayOptions({ mode: 'same', activity_type: 'boat_trip', zone: 'avachinsky', date, participants: String(people), limit: '3' });
          if (load.state === 'done' && load.options.length > 0) {
            const pick = load.options.find((o) => !o.otherZone) ?? load.options[0]!;
            const next = days.map((d) => (d.day === target.day ? dayWithOption(d, pick, people, youngestChild) : d));
            commit(before, { days: next, tier }, `Океан добавлен: день ${target.day} — «${pick.title}».`);
            return;
          }
        }
        const places = await selfPlaces();
        const coast = (places ?? []).filter((p) => ['beach', 'bay', 'cape'].includes(p.type)
          && !days.some((d) => d.placeHref && d.placeHref.endsWith(p.href)));
        if (coast.length === 0) { setNote('Морских туров на эту дату и мест у океана из базы сейчас не нашлось — план не менял.'); return; }
        const blank = days.map((d) => (d.day === target.day ? { ...d, type: 'rest' as const, title: 'Свободный день' } : d));
        const res = fillFreePlanDays(blank, coast, '');
        if (res.filled.length === 0) { setNote('Мест у океана из базы сейчас не нашлось — план не менял.'); return; }
        const put = res.days.find((d) => d.day === target.day)!;
        commit(before, { days: res.days, tier }, `Океан добавлен: день ${target.day} — «${put.title}».`);
        return;
      }

      // weather
      const plan = weatherPlanB(days as unknown as Array<PlanBDay & DayPlan>);
      if (plan.kind === 'none') { setNote(plan.note); return; }
      if (plan.kind === 'swap') {
        const { days: swapped } = swapDays(days as unknown as Array<PlanBDay & DayPlan & { zone: DayPlan['zone'] }>, plan.day, plan.with);
        commit(before, { days: swapped as unknown as DayPlan[], tier }, plan.note);
        return;
      }
      const d = days.find((x) => x.day === plan.day)!;
      const date = dateOf(d.day);
      if (!date) { setNote('Дат поездки нет — замену на дату не подобрать.'); return; }
      const load = await loadDayOptions({ mode: 'ground', zone: d.zone, date, participants: String(people), ...(d.realTour ? { exclude: d.realTour.tourId } : {}), limit: '2' });
      if (load.state !== 'done' || load.options.length === 0) {
        setNote(`${plan.note} В этой зоне на эту дату туров без вертолёта и моря в каталоге нет — день остался как был.`);
        return;
      }
      const pick = load.options[0]!;
      const next = days.map((x) => (x.day === d.day ? dayWithOption(x, pick, people, youngestChild) : x));
      commit(before, { days: next, tier }, `План Б: день ${d.day} «${d.title}» заменён на «${pick.title}» — этот выезд погода в воздухе и на море не отменяет.`);
    } finally {
      setBusy(null);
    }
  }

  function undo() {
    const prev = undoRef.current;
    if (!prev) return;
    undoRef.current = null;
    setCanUndo(false);
    onUndo(prev);
    setNote('Правка отменена — план как до неё.');
  }

  return (
    <section aria-label="Поправить в один тап" className="mb-3" data-testid="refine-chips">
      <p className="text-xs font-semibold text-[var(--text-secondary)] mb-1.5">Поправить в один тап</p>
      <div className="flex flex-wrap gap-2">
        {REFINE_CHIPS.map((c) => (
          <button key={c.id} type="button" onClick={() => void run(c.id)} disabled={busy !== null}
            className="inline-flex items-center gap-1.5 min-h-[44px] rounded-full border border-[var(--accent)] bg-[var(--bg-card)] px-3.5 text-sm font-medium text-[var(--accent)] disabled:opacity-60 hover:bg-[var(--bg-hover)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]">
            {busy === c.id && <Loader2 className="w-3.5 h-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />}
            {c.label}
          </button>
        ))}
        {canUndo && (
          <button type="button" onClick={undo}
            className="inline-flex items-center gap-1.5 min-h-[44px] rounded-full border border-dashed border-[var(--accent)] px-3.5 text-sm font-medium text-[var(--accent)]">
            <Undo2 className="w-3.5 h-3.5" aria-hidden="true" />Отменить правку
          </button>
        )}
      </div>
      {note && <p role="status" className="mt-2 text-xs leading-snug text-[var(--text-secondary)]">{note}</p>}
    </section>
  );
}
