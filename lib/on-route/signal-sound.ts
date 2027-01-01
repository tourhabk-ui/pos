/**
 * lib/on-route/signal-sound.ts — звук и вибрация сигнала схода.
 *
 * Тон собирается на месте (Web Audio), а не играется файлом: без сети файла
 * может не быть. Браузер разрешает звук только после касания страницы, поэтому
 * у звука три состояния (§4.0): готов, ждёт касания, в браузере его нет. Экран
 * называет то, что есть, а не обещает звук, которого не будет.
 */

import { logSwallowedFailure } from '@/lib/observability/swallowed';

export type SoundState = 'ready' | 'locked' | 'none';

/** Сколько ждать пробуждения звука: без касания браузер не отвечает вовсе. */
const RESUME_WAIT_MS = 500;
const BEEPS = 3;
const BEEP_S = 0.3;
const GAP_S = 0.15;
const VIBRATION_MS = [400, 150, 400, 150, 400];

let ctx: AudioContext | null = null;

function contextClass(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null;
  return window.AudioContext
    ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    ?? null;
}

export function soundState(): SoundState {
  if (!contextClass()) return 'none';
  return ctx?.state === 'running' ? 'ready' : 'locked';
}

export function vibrationSupported(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';
}

/** Будит звук. Зовётся из касания; без него звук останется «ждёт касания». */
export async function unlockSound(): Promise<SoundState> {
  const Ctx = contextClass();
  if (!Ctx) return 'none';
  try {
    // Закрытый контекст не оживает — нужен новый.
    if (!ctx || ctx.state === 'closed') ctx = new Ctx();
    if (ctx.state !== 'running') {
      await Promise.race([ctx.resume(), new Promise((ok) => { setTimeout(ok, RESUME_WAIT_MS); })]);
    }
  } catch (err) {
    logSwallowedFailure('trail', 'signal sound', err);
  }
  return soundState();
}

/** Подаёт сигнал и говорит, что из него вышло на деле. */
export async function playSignal(): Promise<{ sounded: boolean; vibrated: boolean }> {
  let vibrated = false;
  if (vibrationSupported()) {
    try { vibrated = navigator.vibrate(VIBRATION_MS); } catch (err) { logSwallowedFailure('trail', 'signal vibration', err); }
  }
  if (await unlockSound() !== 'ready' || !ctx) return { sounded: false, vibrated };
  try {
    for (let i = 0; i < BEEPS; i += 1) {
      const at = ctx.currentTime + i * (BEEP_S + GAP_S);
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'square';
      osc.frequency.value = 1000;
      gain.gain.value = 0.6;
      osc.connect(gain).connect(ctx.destination);
      osc.start(at);
      osc.stop(at + BEEP_S);
    }
    return { sounded: true, vibrated };
  } catch (err) {
    logSwallowedFailure('trail', 'signal tone', err);
    return { sounded: false, vibrated };
  }
}
