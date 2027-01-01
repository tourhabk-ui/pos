'use client';

/**
 * Кнопка «☆» у рейса и однострочная подсказка. Порядок строк и запись
 * в localStorage — только на клиенте; без JS табло читается как раньше,
 * кнопки не действуют, подсказка остаётся на месте.
 */
import { funnelBeacon } from '@/lib/funnel/beacon';
import { useEffect } from 'react';
import {
  FLIGHT_PIN_EVENT, flightPinLabel, readFlightPin, writeFlightPin,
} from '@/lib/flights/flight-pin';

function StarIcon() {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false">
      <path
        d="M12 3.4 14.4 9l6.1.6-4.6 4 1.4 6-5.3-3.2L6.7 19.6l1.4-6-4.6-4L9.6 9 12 3.4z"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function applyFlightPin(): void {
  if (typeof document === 'undefined') return;
  let id = readFlightPin();
  const rows = [...document.querySelectorAll<HTMLTableRowElement>('tr[data-pin-id]')];
  const present = id ? rows.filter((row) => row.getAttribute('data-pin-id') === id) : [];
  if (id && present.length === 0) {
    const boardOk = document.querySelector('.flights-board[data-board="ok"]');
    if (boardOk) {
      writeFlightPin(null);
      id = null;
    }
  }
  // Если табло не прочиталось, закрепление не трогаем: рейс мог остаться.
  const pinnedId = present.length > 0 ? id : (document.querySelector('.flights-board[data-board="ok"]') ? null : id);

  for (const tbody of document.querySelectorAll('.flights-board table.t tbody')) {
    const list = [...tbody.querySelectorAll<HTMLTableRowElement>('tr[data-pin-order]')];
    const pinned = pinnedId ? list.filter((row) => row.getAttribute('data-pin-id') === pinnedId) : [];
    const rest = list
      .filter((row) => row.getAttribute('data-pin-id') !== pinnedId)
      .sort((a, b) => Number(a.getAttribute('data-pin-order')) - Number(b.getAttribute('data-pin-order')));
    for (const row of [...pinned, ...rest]) tbody.appendChild(row);
  }

  document.querySelectorAll<HTMLButtonElement>('button.pin[data-pin-for]').forEach((btn) => {
    const on = Boolean(pinnedId) && btn.getAttribute('data-pin-for') === pinnedId;
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    const label = on ? btn.getAttribute('data-label-on') : btn.getAttribute('data-label-off');
    if (label) btn.setAttribute('aria-label', label);
  });

  const hint = document.querySelector<HTMLElement>('[data-pin-hint]');
  if (hint) hint.hidden = Boolean(pinnedId);
}

export function FlightPinButton({
  id, flight, city, time,
}: {
  id: string;
  flight: string;
  city: string;
  time: string;
}) {
  const off = flightPinLabel({ flight, city, time }, false);
  const on = flightPinLabel({ flight, city, time }, true);
  return (
    <button
      type="button"
      className="pin"
      aria-pressed="false"
      aria-label={off}
      data-pin-for={id}
      data-label-off={off}
      data-label-on={on}
      onClick={() => {
        const cur = readFlightPin();
        const next = cur === id ? null : id;
        const ok = writeFlightPin(next);
        if (ok && next) funnelBeacon('tool_flights', 'pin');
        const status = document.querySelector<HTMLElement>('[data-pin-status]');
        if (status) status.textContent = ok ? '' : 'Не удалось сохранить на этом телефоне.';
        applyFlightPin();
      }}
    >
      <StarIcon />
    </button>
  );
}

export function FlightPinHint() {
  return (
    <div className="pin-hint-wrap">
      <p className="pin-hint" data-pin-hint>
        ☆ Закрепите свой рейс — он будет сверху
      </p>
      <p className="pin-status" data-pin-status role="status" />
    </div>
  );
}

export function FlightPinSync() {
  useEffect(() => {
    applyFlightPin();
    const on = () => applyFlightPin();
    window.addEventListener(FLIGHT_PIN_EVENT, on);
    window.addEventListener('storage', on);
    return () => {
      window.removeEventListener(FLIGHT_PIN_EVENT, on);
      window.removeEventListener('storage', on);
    };
  }, []);
  return null;
}
