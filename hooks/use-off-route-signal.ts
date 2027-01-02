'use client';

/**
 * hooks/use-off-route-signal.ts — сигнал схода на экране «На маршруте».
 *
 * Правило — lib/on-route/off-route-signal, звук — lib/on-route/signal-sound.
 * Здесь только связка: фиксы GPS → правило → звук и вибрация, выключатель
 * человека и пробуждение звука касанием.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { projectOnTrack } from '@/lib/on-route/approach';
import { SIGNAL_IDLE, stepSignal, type SignalState } from '@/lib/on-route/off-route-signal';
import { playSignal, soundState, unlockSound, vibrationSupported, type SoundState } from '@/lib/on-route/signal-sound';
import { logSwallowedFailure } from '@/lib/observability/swallowed';

/** Выключен человеком. Записи нет — включён. */
const OFF_KEY = 'field_off_route_signal_off_v1';

export interface OffRouteSignal {
  /** Человек сошёл с линии, и это подтверждено. */
  departed: boolean;
  /** До линии, метры; null — не сошёл. */
  offM: number | null;
  enabled: boolean;
  setEnabled: (on: boolean) => void;
  sound: SoundState;
  vibration: boolean;
  /** Подать сигнал сейчас — человек проверяет громкость. */
  test: () => void;
}

export function useOffRouteSignal(input: {
  coords: { lat: number; lng: number; accuracy?: number | null; t?: number } | null;
  track: Array<[number, number]> | null;
  /** По линии можно звать обратно, и человек идёт по этому маршруту. */
  active: boolean;
  /** «Продолжить намеренно»: идёт в стороне осознанно. */
  muted: boolean;
  /** Встал на линию: осознанный отход закончился. */
  onReturn: () => void;
}): OffRouteSignal {
  const { coords, track, active, muted, onReturn } = input;
  const [enabled, setEnabledState] = useState(true);
  const [sound, setSound] = useState<SoundState>('locked');
  const [vibration, setVibration] = useState(false);
  const [offM, setOffM] = useState<number | null>(null);
  const state = useRef<SignalState>(SIGNAL_IDLE);
  const latest = useRef({ enabled, muted, onReturn });
  useEffect(() => { latest.current = { enabled, muted, onReturn }; });
  // Линия сравнивается по содержанию: возврат на экран перечитывает маршрут и
  // приносит ту же линию новым массивом. Счёт схода от этого не начинается
  // заново — человек, который уже в стороне, остался бы без сигнала.
  const lineKey = useMemo(() => (track ? JSON.stringify(track) : null), [track]);
  const line = useMemo(
    () => (lineKey ? (JSON.parse(lineKey) as Array<[number, number]>).map(([lat, lng]) => ({ lat, lng })) : null),
    [lineKey],
  );

  useEffect(() => {
    setSound(soundState());
    setVibration(vibrationSupported());
    try { setEnabledState(window.localStorage.getItem(OFF_KEY) !== '1'); } catch (err) { logSwallowedFailure('trail', 'read signal switch', err); }
  }, []);

  const setEnabled = useCallback((on: boolean) => {
    setEnabledState(on);
    try {
      if (on) window.localStorage.removeItem(OFF_KEY);
      else window.localStorage.setItem(OFF_KEY, '1');
    } catch (err) { logSwallowedFailure('trail', 'write signal switch', err); }
  }, []);

  const signal = useCallback(async () => {
    await playSignal();
    setSound(soundState());
  }, []);
  const test = useCallback(() => { void signal(); }, [signal]);

  // Другая линия или вести больше не по чему — прежний сход не про неё.
  useEffect(() => { state.current = SIGNAL_IDLE; setOffM(null); }, [line, active]);

  useEffect(() => {
    if (!active || !line || line.length < 2 || !coords || coords.t === undefined) return;
    // Телефон усыпляет звук сам (звонок, блокировка) — экран говорит, как есть.
    setSound(soundState());
    const p = projectOnTrack(coords, line);
    if (!p) return;
    const was = state.current;
    const m = p.offTrackKm * 1000;
    const next = stepSignal(was, { offM: m, accuracyM: coords.accuracy ?? null, t: coords.t, ageMs: Date.now() - coords.t });
    if (next.state === was) return;
    state.current = next.state;
    setOffM(next.state.departed ? m : null);
    // Не только после подтверждённого схода: «иду намеренно» нажимают и по
    // дороге к линии, и дальше оно глушило бы уже настоящий сход.
    if (next.onLine && latest.current.muted) latest.current.onReturn();
    if (next.signal && latest.current.enabled && !latest.current.muted) void signal();
  }, [coords, line, active, signal]);

  // Звук просыпается только от касания, а телефон усыпляет его снова (звонок,
  // блокировка) — поэтому будим на каждом, пока он не готов.
  useEffect(() => {
    if (!active || !enabled) return;
    const wake = () => {
      if (soundState() === 'locked') void unlockSound().then(setSound);
    };
    const events = ['click', 'touchend', 'keydown'] as const;
    for (const e of events) window.addEventListener(e, wake, true);
    return () => { for (const e of events) window.removeEventListener(e, wake, true); };
  }, [active, enabled]);

  return { departed: offM !== null, offM, enabled, setEnabled, sound, vibration, test };
}
