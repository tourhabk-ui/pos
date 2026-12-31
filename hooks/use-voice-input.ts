'use client';

/**
 * Голосовой ввод браузера (`SpeechRecognition`) — один на чат Кузьмича и поиск
 * карты (#4932). `supported` — false до монтирования и там, где браузер этого
 * не умеет: кнопку, которая ничего не сделает, показывать нечестно.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';

interface RecognitionLike {
  lang: string; interimResults: boolean; maxAlternatives: number;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null; onend: (() => void) | null;
  start(): void; stop(): void;
}

function recognitionCtor(): (new () => RecognitionLike) | null {
  const w = window as unknown as Record<string, unknown>;
  return ((w['SpeechRecognition'] || w['webkitSpeechRecognition']) as (new () => RecognitionLike) | undefined) ?? null;
}

const noop = (): (() => void) => () => {};

export function useVoiceInput(onText: (text: string) => void) {
  const supported = useSyncExternalStore(noop, () => recognitionCtor() !== null, () => false);
  const [listening, setListening] = useState(false);
  const recRef = useRef<RecognitionLike | null>(null);
  const onTextRef = useRef(onText);
  useEffect(() => { onTextRef.current = onText; });
  useEffect(() => () => recRef.current?.stop(), []);

  const start = useCallback(() => {
    const Ctor = recognitionCtor();
    if (!Ctor) return;
    const rec = new Ctor();
    rec.lang = 'ru-RU'; rec.interimResults = false; rec.maxAlternatives = 1;
    rec.onresult = (e) => { onTextRef.current(e.results[0][0].transcript); setListening(false); };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    rec.start();
    recRef.current = rec;
    setListening(true);
  }, []);
  const stop = useCallback(() => { recRef.current?.stop(); setListening(false); }, []);

  return { supported, listening, start, stop };
}
