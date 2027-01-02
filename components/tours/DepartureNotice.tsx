'use client';

/**
 * «Сообщить, если появится выезд» у сохранённого тура (#5034). Кнопка — только
 * там, где на дни поездки выезда нет; просьба видна и без выбранных дней, её
 * можно отменить. Пишет крон wishlist-departures (lib/wishlist/departure-notice).
 */
import { useState } from 'react';
import { Bell } from 'lucide-react';
import { tripLabel, tripParam, type TripWindow } from '@/lib/tours/trip-window';

const WHERE: Record<string, string> = { max: 'в MAX', telegram: 'в Telegram', email: 'на почту' };
const FAILED = 'Не удалось сохранить. Попробуйте ещё раз.';
const SIGNED_OUT = 'Вход устарел, просьба не изменилась. Войдите снова и повторите.';

interface Reply { success?: boolean; error?: string; data?: { channel?: string } }

export function DepartureNotice({ tourId, trip, noDeparture, waiting, onChange }: {
  tourId: string;
  trip: TripWindow | null;
  /** Проверили дни поездки, и выезда в них нет. */
  noDeparture: boolean;
  waiting: TripWindow | null;
  onChange: (next: TripWindow | null) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [where, setWhere] = useState('');

  const same = trip !== null && waiting !== null && tripParam(trip) === tripParam(waiting);
  const canAsk = noDeparture && trip !== null && !same;
  // Выезд на эти дни уже нашёлся — «ждём» рядом с ним было бы неправдой.
  const showWaiting = waiting !== null && !(same && !noDeparture);

  const send = async (next: TripWindow | null) => {
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/tourist/wishlist', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ itemId: tourId, trip: next && tripParam(next) }),
      });
      if (res.status === 401) { setError(SIGNED_OUT); return; }
      const json = (await res.json()) as Reply;
      if (!res.ok || !json.success) { setError(json.error ?? FAILED); return; }
      setWhere(WHERE[json.data?.channel ?? ''] ?? '');
      onChange(next);
    } catch (err) {
      console.error('[departure-notice] просьба не сохранилась', err instanceof Error ? err.message : err);
      setError(FAILED);
    } finally {
      setBusy(false);
    }
  };

  if (!canAsk && !showWaiting) return null;
  return (
    <div className="text-sm text-[var(--text-primary)]">
      {showWaiting && waiting && (
        <p role="status">
          {`Ждём выезд ${tripLabel(waiting)}. Появится — напишем${where ? ` ${where}` : ''}.`}
          <button type="button" disabled={busy} onClick={() => send(null)} className="block min-h-[44px] text-left underline">
            Не сообщать
          </button>
        </p>
      )}
      {canAsk && trip && (
        <button
          type="button"
          disabled={busy}
          onClick={() => send(trip)}
          className="inline-flex min-h-[44px] items-center gap-2 text-left font-semibold text-[var(--accent)]"
        >
          <Bell className="h-4 w-4 shrink-0" aria-hidden />
          {waiting ? `Сообщить о выезде ${tripLabel(trip)}` : 'Сообщить, если появится выезд'}
        </button>
      )}
      {error && <p role="alert" className="text-[var(--danger)]">{error}</p>}
    </div>
  );
}
