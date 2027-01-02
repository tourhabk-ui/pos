'use client';

/**
 * «Даты» рядом с поиском каталога (01.01.2027) и в избранном: день приезда и день отъезда.
 * Отбор — lib/tours/trip-window; здесь только ввод. Туры меняются по кнопке, а
 * не на каждую дату: иначе список прыгает, пока человек выбирает вторую.
 */
import { useId, useState } from 'react';
import { CalendarDays } from 'lucide-react';
import { kamchatkaDate, shiftDate } from '@/lib/analytics/kamchatka-day';
import { TRIP_MAX_DAYS, tripWindow, type TripWindow } from '@/lib/tours/trip-window';

export function TripDates({
  trip, onChange, hint = 'Покажем туры, которые помещаются в вашу поездку.', applyLabel = 'Показать туры',
}: {
  trip: TripWindow | null;
  onChange: (next: TripWindow | null) => void;
  hint?: string;
  applyLabel?: string;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [error, setError] = useState('');

  const toggle = () => {
    setFrom(trip?.from ?? '');
    setTo(trip?.to ?? '');
    setError('');
    setOpen((v) => !v);
  };
  const apply = () => {
    if (!from || !to) { setError('Укажите день приезда и день отъезда'); return; }
    const next = tripWindow(from, to, kamchatkaDate(new Date()));
    if (!next) {
      setError(to < from ? 'Отъезд раньше приезда — проверьте даты' : `Нужны будущие даты, не дальше года и не длиннее ${TRIP_MAX_DAYS} дней`);
      return;
    }
    onChange(next);
    setOpen(false);
  };
  const today = open ? kamchatkaDate(new Date()) : '';

  return (
    <>
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        aria-controls={`${id}-panel`}
        data-testid="trip-dates-button"
        className={`inline-flex shrink-0 items-center gap-2 min-h-[44px] rounded-xl border px-4 text-sm font-semibold transition-colors ${
          trip
            ? 'bg-[var(--accent)] text-[var(--on-accent)] border-[var(--accent)]'
            : 'bg-[var(--bg-card)] text-[var(--text-primary)] border-[var(--border-strong)] hover:bg-[var(--bg-hover)]'
        }`}
      >
        <CalendarDays size={16} aria-hidden />
        Даты
      </button>
      {open && (
        <div
          id={`${id}-panel`}
          role="group"
          aria-label="Даты поездки"
          className="basis-full rounded-xl border border-[var(--border)] bg-[var(--bg-card)] p-4"
        >
          <p className="mb-3 text-sm text-[var(--text-secondary)]">{hint}</p>
          <div className="grid grid-cols-2 gap-3 sm:max-w-md">
            <label className="min-w-0 text-sm text-[var(--text-primary)]">
              Приезд
              <input
                type="date"
                value={from}
                min={today}
                max={shiftDate(today, 365)}
                onChange={(e) => { setFrom(e.target.value); setError(''); }}
                className="ds-input mt-1 w-full min-w-0 min-h-[44px] px-2 text-base"
              />
            </label>
            <label className="min-w-0 text-sm text-[var(--text-primary)]">
              Отъезд
              <input
                type="date"
                value={to}
                min={from || today}
                onChange={(e) => { setTo(e.target.value); setError(''); }}
                className="ds-input mt-1 w-full min-w-0 min-h-[44px] px-2 text-base"
              />
            </label>
          </div>
          {error && <p role="alert" className="mt-2 text-sm text-[var(--danger)]">{error}</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" onClick={apply} className="ds-btn ds-btn-primary px-5">{applyLabel}</button>
            {trip && (
              <button type="button" onClick={() => { onChange(null); setOpen(false); }} className="ds-btn ds-btn-secondary px-4">
                Убрать даты
              </button>
            )}
          </div>
        </div>
      )}
    </>
  );
}
