'use client';

/**
 * «Перед выездом» на странице плана (#5033): погода, предупреждения и коды
 * вулканов по дням за три дня до начала. Данные собирает сервер
 * (lib/trips/before-trip), поэтому блок попадает и в копию плана для офлайна —
 * время проверки названо, чтобы было видно, насколько она стара. С первого дня
 * поездки его сменяет «В поездке».
 */
import { useEffect, useState } from 'react';
import { AlertTriangle, CloudSnow, Info } from 'lucide-react';
import { kamchatkaDate } from '@/lib/analytics/kamchatka-day';
import { briefWeatherLine } from '@/lib/planner/day-brief';
import { dayDateShort } from '@/lib/planner/plan-notes';
import { kamchatkaStamp } from '@/lib/safety/place-day-status';
import type { BeforeTrip, BeforeTripDay } from '@/lib/trips/trip-now-types';

/** Дни, что видны сразу; дальше — свёрнуто, кроме дней с предупреждением. */
const DAYS_SHOWN = 3;

const NO_WEATHER: Record<BeforeTripDay['weather_state'], string> = {
  ok: 'Прогноз погоды получить не удалось.',
  unavailable: 'Прогноз погоды получить не удалось.',
  later: 'Прогноза на эту дату ещё нет — он появится ближе к дню.',
  no_point: 'Точка дня не записана — погоду и вулканы рядом не проверяли.',
};

const alertsOf = (d: BeforeTripDay): string[] => [...d.warnings, ...d.volcanoes];

/** Строка, одна на несколько дней, — один раз и с номерами дней, а не под каждым днём. */
function sharedAlerts(days: readonly BeforeTripDay[]): Map<string, number[]> {
  const byText = new Map<string, number[]>();
  for (const d of days) for (const t of new Set(alertsOf(d))) byText.set(t, [...(byText.get(t) ?? []), d.day]);
  return new Map([...byText].filter(([, nums]) => nums.length > 1));
}

function DayFacts({ d, allRead, shared }: { d: BeforeTripDay; allRead: boolean; shared: ReadonlyMap<string, number[]> }) {
  const weather = briefWeatherLine(d.weather);
  const all = alertsOf(d);
  const alerts = all.filter((t) => !shared.has(t));
  return (
    <li className="space-y-1 py-3 text-sm" data-before-day={d.day}>
      <p className="font-semibold text-[var(--text-primary)]">День {d.day}, {dayDateShort(d.date)} · {d.title}</p>
      <p className="flex items-start gap-1.5 text-[var(--text-secondary)]">
        <CloudSnow className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        {weather ?? NO_WEATHER[d.weather_state]}
      </p>
      {alerts.map((t) => (
        <p key={t} className="flex items-start gap-1.5 text-[var(--text-primary)]">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--warning)]" aria-hidden="true" />{t}
        </p>
      ))}
      {all.length === 0 && allRead && d.weather_state !== 'no_point' && (
        <p className="text-[var(--text-secondary)]">Предупреждений на этот день нет.</p>
      )}
      {d.park_unchecked && (
        <p className="text-[var(--text-secondary)]">Закрыт ли здесь природный парк, для этого дня не проверено.</p>
      )}
    </li>
  );
}

export function BeforeTripBlock({ data }: { data: BeforeTrip }) {
  // Копия для офлайна может открыться и в поездке: дату сверяем на устройстве
  // после монтирования, как у «В поездке».
  const [started, setStarted] = useState(false);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- дата клиента после монтирования, иначе гидрация спорит о сутках
    setStarted(kamchatkaDate(new Date()) >= data.starts);
  }, [data.starts]);
  if (started) return null;
  const shared = sharedAlerts(data.days);
  const shown = data.days.filter((d, i) => i < DAYS_SHOWN || d.weather?.bad === true || alertsOf(d).some((t) => !shared.has(t)));
  const rest = data.days.filter((d) => !shown.includes(d));
  const stamp = kamchatkaStamp(data.checked_at);
  return (
    <section aria-label="Перед выездом" data-before-trip className="rounded-lg border border-[var(--border)] bg-[var(--bg-card)] p-4">
      <h2 className="ds-h2">Перед выездом</h2>
      {stamp && <p className="mt-1 text-xs text-[var(--text-secondary)]">Проверено {stamp}. Обстановка меняется — посмотрите ещё раз в день выезда.</p>}
      {data.notes.length + shared.size > 0 && (
        <ul className="mt-3 space-y-2 text-sm text-[var(--text-primary)]">
          {[...shared].map(([t, nums]) => (
            <li key={t} className="flex items-start gap-1.5"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--warning)]" aria-hidden="true" /><span><strong className="font-semibold">Дни {nums.join(', ')}.</strong> {t}</span></li>
          ))}
          {data.notes.map((t) => (
            <li key={t} className="flex items-start gap-1.5"><Info className="mt-0.5 h-4 w-4 shrink-0 text-[var(--warning)]" aria-hidden="true" />{t}</li>
          ))}
        </ul>
      )}
      <ul className="mt-1 divide-y divide-[var(--border)]">
        {shown.map((d) => <DayFacts key={d.day} d={d} allRead={data.all_read} shared={shared} />)}
      </ul>
      {rest.length > 0 && (
        <details className="border-t border-[var(--border)]">
          <summary className="flex min-h-11 cursor-pointer items-center text-sm text-[var(--ocean)]">Остальные дни: {rest.length}</summary>
          <ul className="divide-y divide-[var(--border)]">
            {rest.map((d) => <DayFacts key={d.day} d={d} allRead={data.all_read} shared={shared} />)}
          </ul>
        </details>
      )}
    </section>
  );
}
