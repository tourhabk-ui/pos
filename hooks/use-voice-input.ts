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
  onerror: ((e?: { error?: string }) => void) | null; onend: (() => void) | null;
  start(): void; stop(): void;
}

function recognitionCtor(): (new () => RecognitionLike) | null {
  const w = window as unknown as Record<string, unknown>;
  return ((w['SpeechRecognition'] || w['webkitSpeechRecognition']) as (new () => RecognitionLike) | undefined) ?? null;
}

export interface VoiceState { listening: boolean; problem: string | null }

/** Почему запись не вышла — словами. Сам остановил (`aborted`) — говорить нечего. */
export function voiceProblem(code: string | undefined): string | null {
  switch (code) {
    case 'aborted': return null;
    case 'not-allowed':
    case 'service-not-allowed': return 'Браузер не дал доступ к микрофону. Разрешите его в настройках сайта или напишите вопрос.';
    case 'audio-capture': return 'Микрофон не найден. Напишите вопрос.';
    case 'network': return 'Голос не распознан: нет связи с сервисом распознавания. Напишите вопрос.';
    case 'no-speech': return 'Ничего не услышал. Нажмите микрофон и повторите или напишите вопрос.';
    default: return 'Голос не распознан. Повторите или напишите вопрос.';
  }
}

const noop = (): (() => void) => () => {};

export function useVoiceInput(onText: (text: string) => void) {
  const supported = useSyncExternalStore(noop, () => recognitionCtor() !== null, () => false);
  const [listening, setListening] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const recRef = useRef<RecognitionLike | null>(null);
  const onTextRef = useRef(onText);
  useEffect(() => { onTextRef.current = onText; });
  // Поле, которое спрашивало голос, ушло — запоздалое слово писать некуда.
  useEffect(() => () => {
    const rec = recRef.current;
    if (!rec) return;
    rec.onresult = null; rec.onerror = null; rec.onend = null;
    rec.stop();
  }, []);

  const start = useCallback(() => {
    const Ctor = recognitionCtor();
    if (!Ctor) return;
    const rec = new Ctor();
    rec.lang = 'ru-RU'; rec.interimResults = false; rec.maxAlternatives = 1;
    rec.onresult = (e) => { onTextRef.current(e.results[0][0].transcript); setListening(false); };
    rec.onerror = (e) => { setProblem(voiceProblem(e?.error)); setListening(false); };
    rec.onend = () => setListening(false);
    setProblem(null);
    rec.start();
    recRef.current = rec;
    setListening(true);
  }, []);
  const stop = useCallback(() => { recRef.current?.stop(); setListening(false); }, []);

  return { supported, listening, problem, start, stop };
}
