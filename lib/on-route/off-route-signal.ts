/**
 * lib/on-route/off-route-signal.ts — когда звать человека обратно на маршрут.
 *
 * Слово владельца 31.12: «делай сигнал схода с маршрута». До этого дня о сходе
 * говорила только карточка в развёрнутом листе: телефон в кармане молчал.
 * AllTrails в том же случае шлёт уведомление через 50 м от линии.
 *
 * Правила, каждое — против ложной тревоги (она уводит с верной тропы не хуже
 * молчания):
 *  1. Сигнал — только о ПРОВЕРЕННОЙ линии. Звать на набросок или на линию без
 *     происхождения значит звать на непроверенный путь (lib/on-route/recovery).
 *  2. Сойти может тот, кто на линии БЫЛ. Человек, который едет к началу
 *     маршрута, с него не сошёл.
 *  3. Порог — не меньше 50 м и не меньше порога карточки «вы в стороне»:
 *     звук не спорит со словами экрана.
 *  4. Один фикс — не сход: нужны два подряд с разницей не меньше 10 секунд.
 *     Грубый фикс не считается вовсе, старый — тоже: последнюю известную
 *     точку телефон отдаёт первой, и человек на ней мог быть вчера.
 *  5. Расстояние — до ЛЮБОЙ части линии: перешёл на обратную ветку — на линии.
 *  6. Повтор раз в три минуты и не больше трёх сигналов на один сход.
 */

import { FIX_STALE_MS, fixUsableForNavigation, offTrackThresholdM } from '@/lib/on-route/fix-quality';
import type { NavigabilityVerdict } from '@/lib/routes/navigability';
import type { TrackFidelity } from '@/lib/routes/track-fidelity';

/** Ближе этого к линии сигнала нет, каким бы точным ни был фикс. */
export const SIGNAL_MIN_M = 50;
/** Сколько отход должен держаться, чтобы не быть скачком GPS. */
export const SIGNAL_CONFIRM_MS = 10_000;
export const SIGNAL_REPEAT_MS = 180_000;
export const SIGNAL_MAX_PER_DEPARTURE = 3;

/**
 * Можно ли по этой линии звать обратно: платформа разрешила вести по ней или
 * она записана снятой. Облёт — нет: с курса вертолёта не сходят. Запись,
 * которая маршрутом не является, — тоже нет.
 */
export function lineCanCallBack(fidelity: TrackFidelity, verdict: NavigabilityVerdict | null): boolean {
  if (verdict === 'not_on_foot' || verdict === 'not_a_route') return false;
  return verdict === 'navigable' || fidelity === 'surveyed';
}

/** Почему сигнала на маршруте нет. `null` — сигнал есть. */
export type SignalGap = 'conflict' | 'not_a_path' | 'unverified' | 'unknown';

export function signalGap(fidelity: TrackFidelity, verdict: NavigabilityVerdict | null, dataConflict: boolean): SignalGap | null {
  if (dataConflict) return 'conflict';
  if (lineCanCallBack(fidelity, verdict)) return null;
  if (verdict === 'not_on_foot' || verdict === 'not_a_route') return 'not_a_path';
  // Отметки нет: точки сохранены до её появления, а связи не было.
  return verdict === null ? 'unknown' : 'unverified';
}

export interface SignalState {
  /** Человек хоть раз был на линии. */
  joined: boolean;
  /** Время первого фикса вне линии подряд; null — на линии. */
  outSince: number | null;
  /** Сход подтверждён. */
  departed: boolean;
  signals: number;
  lastSignalAt: number | null;
  lastFixAt: number | null;
}

export const SIGNAL_IDLE: SignalState = {
  joined: false, outSince: null, departed: false, signals: 0, lastSignalAt: null, lastFixAt: null,
};

export interface SignalFix {
  /** До ближайшей части линии, метры. */
  offM: number;
  accuracyM: number | null;
  /** Время фикса, мс. */
  t: number;
  /** Сколько фиксу сейчас, мс. */
  ageMs: number;
}

/** Следующее состояние, надо ли сигналить сейчас и стоит ли человек на линии. */
export function stepSignal(s: SignalState, fix: SignalFix): { state: SignalState; signal: boolean; onLine?: true } {
  const usable = fixUsableForNavigation(fix.accuracyM) && Number.isFinite(fix.offM) && fix.ageMs < FIX_STALE_MS;
  if (!usable || (s.lastFixAt !== null && fix.t <= s.lastFixAt)) return { state: s, signal: false };

  const cardM = offTrackThresholdM(fix.accuracyM);
  // На линию возвращаются по порогу карточки, а сходят по порогу сигнала:
  // человек на границе не получает сигнал за сигналом.
  if (fix.offM <= cardM) {
    return { state: { ...SIGNAL_IDLE, joined: true, lastFixAt: fix.t }, signal: false, onLine: true };
  }
  if (!s.joined) return { state: { ...s, lastFixAt: fix.t }, signal: false };

  if (!s.departed) {
    if (fix.offM <= Math.max(SIGNAL_MIN_M, cardM)) {
      return { state: { ...s, outSince: null, lastFixAt: fix.t }, signal: false };
    }
    const outSince = s.outSince ?? fix.t;
    if (fix.t - outSince < SIGNAL_CONFIRM_MS) {
      return { state: { ...s, outSince, lastFixAt: fix.t }, signal: false };
    }
    return {
      state: { ...s, outSince, departed: true, signals: 1, lastSignalAt: fix.t, lastFixAt: fix.t },
      signal: true,
    };
  }

  const due = s.signals < SIGNAL_MAX_PER_DEPARTURE
    && s.lastSignalAt !== null && fix.t - s.lastSignalAt >= SIGNAL_REPEAT_MS;
  return {
    state: due
      ? { ...s, signals: s.signals + 1, lastSignalAt: fix.t, lastFixAt: fix.t }
      : { ...s, lastFixAt: fix.t },
    signal: due,
  };
}
