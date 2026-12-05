'use client';

/**
 * Выход и стойки вылета по раскрытию (владелец, 05.12.2026). Кнопка есть
 * только у вылета, который уходит в ближайшие 4 часа (решает сервер при
 * отрисовке и ещё раз — маршрут /api/flights/gate). Данные приходят после
 * нажатия, не раньше; без JS остаётся кнопка без действия, список рейсов цел.
 *
 * Пока ждём — одна строка «Уточняем выход…» (без спиннера на весь блок).
 * Нет связи или сервис не ответил — «Выход смотрите на табло в аэропорту».
 * Рейс вышел из окна (404) — ничего не рисуем. Выход и стойки — как на
 * табло, с временем получения данных в камчатском времени; своих догадок нет.
 */
import { useCallback, useId, useRef, useState } from 'react';
import { kamchatkaStamp } from '@/lib/flights/pkc-board';

type State =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'ok'; gate: string | null; counters: string | null; fetchedAt: string }
  | { kind: 'offline' }
  | { kind: 'none' };

/** Данные моложе этого при повторном раскрытии не перезапрашиваем (серверный кэш 2,5 мин). */
const REUSE_MS = 120_000;
const CLIENT_TIMEOUT_MS = 6_000;

export function FlightGate({ cardId }: { cardId: string }) {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<State>({ kind: 'idle' });
  const panelId = useId();
  const loadedAt = useRef(0);

  const load = useCallback(async () => {
    setState({ kind: 'loading' });
    try {
      const res = await fetch(`/api/flights/gate?id=${encodeURIComponent(cardId)}`, {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(CLIENT_TIMEOUT_MS),
      });
      if (res.status === 404) { setState({ kind: 'none' }); return; }
      if (!res.ok) { setState({ kind: 'offline' }); return; }
      const j = (await res.json()) as { gate?: unknown; counters?: unknown; fetchedAt?: unknown };
      if (typeof j.fetchedAt !== 'string' || Number.isNaN(Date.parse(j.fetchedAt))) { setState({ kind: 'offline' }); return; }
      loadedAt.current = Date.now();
      setState({
        kind: 'ok',
        gate: typeof j.gate === 'string' ? j.gate : null,
        counters: typeof j.counters === 'string' ? j.counters : null,
        fetchedAt: j.fetchedAt,
      });
    } catch {
      setState({ kind: 'offline' });
    }
  }, [cardId]);

  const toggle = useCallback(() => {
    const next = !open;
    setOpen(next);
    if (!next) return;
    const fresh = state.kind === 'ok' && Date.now() - loadedAt.current < REUSE_MS;
    if (state.kind === 'loading' || fresh || state.kind === 'none') return;
    void load();
  }, [open, state.kind, load]);

  return (
    <div className="gate">
      <button type="button" className="gate-btn" aria-expanded={open} aria-controls={panelId} onClick={toggle}>
        Выход и стойки
      </button>
      <div id={panelId} className="gate-out" role="status" aria-live="polite" hidden={!open}>
        {open && state.kind === 'loading' && <span>Уточняем выход…</span>}
        {open && state.kind === 'offline' && <span>Выход смотрите на табло в аэропорту</span>}
        {open && state.kind === 'ok' && <GateResult s={state} />}
      </div>
    </div>
  );
}

function GateResult({ s }: { s: Extract<State, { kind: 'ok' }> }) {
  const stamp = kamchatkaStamp(s.fetchedAt);
  const parts: string[] = [];
  if (s.gate) parts.push(`Выход ${s.gate}`);
  if (s.counters) parts.push(`стойки регистрации ${s.counters}`);
  return (
    <>
      <b>{parts.length > 0 ? parts.join(' · ') : 'Выход и стойки пока не указаны на табло'}</b>{' '}
      <span className="gate-at">
        по табло на <time dateTime={stamp.datetime}>{stamp.time}</time> (Камчатка)
      </span>
    </>
  );
}
