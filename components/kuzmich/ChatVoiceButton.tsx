'use client';

/**
 * Микрофон в поле чата Кузьмича (#5037). Речь распознаёт браузер; слова встают
 * в поле, отправляет их человек: названия мест распознаются с ошибками.
 * Браузер не умеет или связи нет — кнопки нет: распознавание идёт через сеть.
 */
import { useEffect, useSyncExternalStore } from 'react';
import { Mic, Square } from 'lucide-react';
import { useVoiceInput, type VoiceState } from '@/hooks/use-voice-input';

function subscribeOnline(cb: () => void): () => void {
  window.addEventListener('online', cb);
  window.addEventListener('offline', cb);
  return () => { window.removeEventListener('online', cb); window.removeEventListener('offline', cb); };
}

export function ChatVoiceButton({ onText, onState, hidden }: {
  onText: (text: string) => void;
  /** Идёт запись или почему не вышло — это показывает само поле. */
  onState: (state: VoiceState) => void;
  /** В поле уже пишут: кнопка уступает место тексту, но идущую запись не прячет. */
  hidden: boolean;
}) {
  const { supported, listening, problem, start, stop } = useVoiceInput(onText);
  const online = useSyncExternalStore(subscribeOnline, () => navigator.onLine !== false, () => true);
  useEffect(() => { onState({ listening, problem }); }, [listening, problem, onState]);
  if (!supported || (!listening && (hidden || !online))) return null;
  return (
    <button
      type="button"
      onClick={listening ? stop : start}
      aria-pressed={listening}
      aria-label={listening ? 'Остановить запись' : 'Сказать вопрос голосом'}
      title={listening ? 'Остановить запись' : 'Сказать вопрос голосом'}
      className={`w-11 h-11 -mr-2 shrink-0 flex items-center justify-center rounded-lg transition-colors ${
        listening ? 'bg-[var(--accent)]/10 text-[var(--accent)]' : 'text-[var(--text-muted)] hover:text-[var(--accent)]'
      }`}
    >
      {listening ? <Square size={16} fill="currentColor" aria-hidden="true" /> : <Mic size={18} aria-hidden="true" />}
    </button>
  );
}
