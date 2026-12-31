'use client';

/**
 * Сход с маршрута: строка наверху экрана и строка настройки сигнала.
 *
 * Настройка говорит правду о трёх вещах (§4.0): есть ли у маршрута линия, на
 * которую можно звать; готов ли звук; что сигнал живёт, только пока открыт
 * экран. Человек, который рассчитывает на молчащий сигнал, хуже защищён, чем
 * тот, кто о нём не знает.
 */

import { BellOff, BellRing, ChevronRight, TriangleAlert } from 'lucide-react';
import type { SignalGap } from '@/lib/on-route/off-route-signal';
import type { OffRouteSignal } from '@/hooks/use-off-route-signal';

function metres(m: number): string {
  return m < 1000 ? `${Math.round(m / 10) * 10} м` : `${(m / 1000).toFixed(1).replace('.', ',')} км`;
}

export function OffRouteStrip({ offM, onShow, onMute }: { offM: number; onShow: () => void; onMute: () => void }) {
  return (
    <div role="alert" data-field-off-route className="flex items-center gap-1" style={{ color: 'var(--danger)' }}>
      <button type="button" onClick={onShow} className="flex-1 min-w-0 flex items-center gap-2 min-h-[44px] text-left">
        <TriangleAlert className="w-4 h-4 shrink-0" aria-hidden="true" />
        <span className="flex-1 min-w-0 line-clamp-2 font-semibold">Вы сошли с маршрута: до линии {metres(offM)}</span>
        <ChevronRight className="w-4 h-4 shrink-0" aria-hidden="true" />
      </button>
      <button type="button" onClick={onMute} aria-label="Иду в стороне намеренно, не сигналить"
        className="w-11 h-11 shrink-0 flex items-center justify-center rounded-lg">
        <BellOff className="w-4 h-4" aria-hidden="true" />
      </button>
    </div>
  );
}

const GAP_WORDS: Record<SignalGap, string> = {
  conflict: 'Сигнала схода сейчас нет: линия и точки маршрута описывают разное.',
  not_a_path: 'Сигнала схода на этом маршруте нет: его линия — не пеший путь.',
  unverified: 'Сигнала схода на этом маршруте нет: его линия не проверена.',
  unknown: 'Сигнала схода сейчас нет: проверена ли линия, станет известно при связи.',
};

export function OffRouteSignalRow({ gap, signal }: { gap: SignalGap | null; signal: OffRouteSignal }) {
  const box = 'w-full rounded-lg px-3.5 py-2.5 text-left';
  const boxStyle = { background: 'var(--bg-card)', border: '1px solid var(--border)' };
  if (gap) {
    return (
      <div className={`${box} flex items-start gap-2.5`} style={boxStyle}>
        <BellOff className="w-4 h-4 shrink-0 mt-0.5" style={{ color: 'var(--text-muted)' }} aria-hidden="true" />
        <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
          {GAP_WORDS[gap]} Сверяйтесь с местностью.
        </p>
      </div>
    );
  }
  const { enabled, sound, vibration } = signal;
  const note = !enabled ? 'Выключен. О сходе скажет только надпись на экране.'
    : sound === 'none' ? (vibration ? 'Только вибрация: звука в этом браузере нет.' : 'Ни звука, ни вибрации в этом браузере нет — следите за экраном.')
    : sound === 'locked' ? 'Звук ещё не включён: нажмите «Проверить».'
    : `${vibration ? 'Звук и вибрация' : 'Звук'}, если вы уйдёте от линии. Работает, пока этот экран открыт и не погас. Не слышно — прибавьте громкость.`;
  return (
    <div className={box} style={boxStyle}>
      <div className="flex items-center gap-2.5">
        <button type="button" role="switch" aria-checked={enabled} onClick={() => signal.setEnabled(!enabled)}
          className="flex-1 min-w-0 min-h-[44px] flex items-center gap-2.5 text-left text-sm font-medium" style={{ color: 'var(--text-primary)' }}>
          {enabled
            ? <BellRing className="w-4 h-4 shrink-0" style={{ color: 'var(--success)' }} aria-hidden="true" />
            : <BellOff className="w-4 h-4 shrink-0" style={{ color: 'var(--text-muted)' }} aria-hidden="true" />}
          <span className="flex-1 min-w-0">Сигнал схода с маршрута</span>
          <span className="text-xs shrink-0" style={{ color: 'var(--text-muted)' }}>{enabled ? 'включён' : 'выключен'}</span>
        </button>
        {enabled && (sound !== 'none' || vibration) && (
          <button type="button" onClick={signal.test} className="shrink-0 min-h-[44px] px-3 rounded-lg text-sm font-semibold"
            style={{ color: 'var(--ocean)', border: '1px solid var(--border)' }}>
            Проверить
          </button>
        )}
      </div>
      <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>{note}</p>
    </div>
  );
}
