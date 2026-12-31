'use client';

/** Микрофон в поле поиска карты; браузер не умеет — кнопки нет. */
import { Mic, MicOff } from 'lucide-react';
import { useVoiceInput } from '@/hooks/use-voice-input';

export function MapVoiceButton({ onText, className = '' }: { onText: (text: string) => void; className?: string }) {
  const { supported, listening, start, stop } = useVoiceInput(onText);
  if (!supported) return null;
  return (
    <button
      type="button"
      onClick={listening ? stop : start}
      aria-pressed={listening}
      aria-label={listening ? 'Остановить запись' : 'Сказать, что ищем'}
      className={`w-11 h-11 shrink-0 flex items-center justify-center ${listening ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'} ${className}`}
    >
      {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
    </button>
  );
}
