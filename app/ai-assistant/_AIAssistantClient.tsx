'use client';

import { useState, useRef, useEffect, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  Bot, Send, Loader2, User, MapPin, ChevronRight,
  Mic, MicOff, Star, Clock, Ruler, AlertTriangle,
  Car, Bookmark, RefreshCw,
} from 'lucide-react';
import { Header } from '@/components/layout/Header';
import BottomNav from '@/components/shared/BottomNav';
import EmergencyAction from '@/components/shared/EmergencyAction';
import Link from 'next/link';
import { OperatorNameLink } from '@/components/operators/OperatorNameLink';
import Image from 'next/image';
import { paceIsShowable } from '@/lib/routes/route-contradiction';
import { tourPhotoPosition } from '@/lib/tours/photo-focus';
import { tourPath } from '@/lib/tours/tour-url';
import { PRICE_AT_OPERATOR, priceWithUnitWordsOrSay } from '@/lib/tours/price-label';
import { randomUuid } from '@/lib/security/random-uuid';
import { browserOffline, isOfflineFailure, offlineKuzmichReply } from '@/lib/kuzmich/offline-answer';
import { askedOfflineCaption, waitingReply, waitingStrip, type AskedOffline } from '@/lib/kuzmich/offline-queue';
import { useKuzmichWaiting } from '@/hooks/use-kuzmich-waiting';
import { useLiftAboveConsent } from '@/hooks/useLiftAboveConsent';
import ChatText from '@/components/kuzmich/ChatText';
import { readSavedRouteFacts } from '@/lib/offline/route-facts';
import { photoSrc } from '@/lib/images/variant';

interface TourSuggestion {
  id: number;
  slug?: string | null;
  title: string;
  description: string | null;
  /** Число от сервера (lib/ai/chat-tour-cards); цены нет — null (#3955). */
  base_price: number | null;
  /** За что назначена цена — словами печатает priceWithUnitWords. */
  price_unit?: string | null;
  activity_type: string | null;
  location: string | null;
  tour_image: string | null;
  operator_name: string;
  /** partners.slug / partners.is_public — страница оператора; закрыта или без адреса — имя текстом (13.10). */
  operator_slug?: string | null;
  operator_public?: boolean | null;
}

interface RouteRec {
  id: string;
  title: string;
  difficulty?: string | null;
  durationHours?: number | null;
  distanceKm?: number | null;
  rating?: number | null;
  imageUrl?: string | null;
  fromLocation?: string | null;
  fromMinutes?: number | null;
}

interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  tours?: TourSuggestion[];
  routes?: RouteRec[];
  warning?: string | null;
  /** Запрос пользователя для фолбэк-ссылки в каталог, когда AI недоступен. */
  searchFallback?: string;
  /** Сервер распознал признаки ЧП — ответ содержит SOS-блок, рендерим заметно. */
  emergency?: boolean;
  /** Вопрос задан без сети и ушёл из очереди, когда связь вернулась. */
  askedOffline?: AskedOffline;
}

/** Панель ввода `sticky` и на компьютере стоит выше низа окна — считаем по её настоящему месту, с зазором 10 px над полосой согласия. */
const LIFT_INPUT_ABOVE_CONSENT = { anchor: 'element', gap: 10 } as const;

// Фолбэк-ответы AI-конвейера: чат не смог — даём человеку прямой путь в каталог.
// Ошибка может прятаться за SOS-префиксом (ЧП + мёртвый конвейер) — поэтому
// проверяем и начало строки, и начало абзаца после блока.
const AI_ERROR_PREFIXES = ['Извините, сервис временно недоступен', 'Сервис временно недоступен', 'Извините, не удалось получить ответ', 'Сервер недоступен'];
const isAiErrorReply = (text: string) => AI_ERROR_PREFIXES.some(p => text.startsWith(p) || text.includes(`\n${p}`));

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null;
}

function isTourSuggestion(v: unknown): v is TourSuggestion {
  return isRecord(v) && typeof v.id === 'number' && typeof v.title === 'string';
}

function isRouteRec(v: unknown): v is RouteRec {
  return isRecord(v) && typeof v.id === 'string' && typeof v.title === 'string';
}

const DIFFICULTY_LABELS: Record<string, string> = {
  easy: 'Лёгкий',
  medium: 'Средний',
  hard: 'Сложный',
  extreme: 'Экстремальный',
};

function RouteCard({ route }: { route: RouteRec }) {
  const paceShowable = paceIsShowable({
    title: route.title,
    activityType: null,
    season: null,
    distanceKm: route.distanceKm ?? null,
    durationHours: route.durationHours ?? null,
    elevationGainM: null,
    description: null,
  });
  return (
    <Link
      href={`/routes/${route.id}`}
      className="block rounded-xl overflow-hidden border border-[var(--border)] bg-[var(--bg-card)] hover:border-[var(--accent)]/40 transition-all"
    >
      <div className="relative h-36 bg-[var(--bg-hover)]">
        {route.imageUrl ? (
          <Image
            src={photoSrc(route.imageUrl, 640)}
            alt={route.title}
            fill
            sizes="(max-width: 600px) 100vw, 480px"
            className="object-cover"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center">
            <MapPin className="w-8 h-8 text-[var(--text-muted)]" />
          </div>
        )}
      </div>
      <div className="p-3">
        <h4 className="font-semibold text-sm text-[var(--text-primary)] mb-1">{route.title}</h4>
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-[var(--text-secondary)] mb-1.5">
          {route.difficulty && (
            <span>{DIFFICULTY_LABELS[route.difficulty] ?? route.difficulty}</span>
          )}
          {/*
            Пара «длина и время» показывается только если она возможна.
            Разбор корпуса 07.09 нашёл пять карточек с темпом 12-20 км/ч
            пешком; по такому числу человек планирует выход и не успевает
            до темноты. Судья один — lib/routes/route-contradiction, своих
            порогов здесь нет.
          */}
          {paceShowable ? (
            <>
              {route.durationHours && (
                <>
                  {route.difficulty && <span>•</span>}
                  <span className="flex items-center gap-0.5">
                    <Clock className="w-3 h-3" />{route.durationHours} ч
                  </span>
                </>
              )}
              {route.distanceKm && (
                <>
                  <span>•</span>
                  <span className="flex items-center gap-0.5">
                    <Ruler className="w-3 h-3" />{route.distanceKm} км
                  </span>
                </>
              )}
            </>
          ) : (
            <>
              {route.difficulty && <span>•</span>}
              <span className="text-[var(--text-muted)]">
                длина и время в записи не сходятся — не планируйте по ним
              </span>
            </>
          )}
        </div>
        {route.fromLocation && route.fromMinutes && (
          <p className="text-xs text-[var(--text-muted)] mb-2">
            От {route.fromLocation}: {route.fromMinutes} мин на авто
          </p>
        )}
        <div className="flex items-center justify-between">
          {route.rating ? (
            <div className="flex items-center gap-1 text-xs" style={{ color: 'var(--warning)' }}>
              <Star className="w-3 h-3 fill-current" />
              {route.rating.toFixed(1)}
            </div>
          ) : <span />}
          <span className="text-xs font-medium text-[var(--accent)]">Подробнее →</span>
        </div>
      </div>
    </Link>
  );
}

function WarningCard({ text }: { text: string }) {
  return (
    <div
      className="flex items-start gap-2 p-3 rounded-lg border text-sm"
      style={{
        background: 'color-mix(in srgb, var(--warning) 10%, var(--bg-card))',
        borderColor: 'color-mix(in srgb, var(--warning) 30%, transparent)',
        color: 'var(--text-primary)',
      }}
    >
      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" style={{ color: 'var(--warning)' }} />
      <p>{text}</p>
    </div>
  );
}

// Экспорт — для теста рендером: цена приходит числом или null (#3955).
export function TourCard({ tour }: { tour: TourSuggestion }) {
  return (
    <div
      className="group relative flex items-start gap-3 p-3 rounded-lg border border-[var(--border)] bg-[var(--bg-primary)] hover:border-[var(--accent)]/40 hover:bg-[var(--bg-hover)] transition-all"
    >
      {/* Ссылка на тур — слоем, имя оператора — своей ссылкой поверх (13.10). */}
      <Link href={tourPath(tour)} className="absolute inset-0 z-[1] rounded-lg" aria-label={tour.title} />
      <div className="relative z-[2] pointer-events-none w-16 h-16 rounded-md overflow-hidden shrink-0 bg-[var(--bg-hover)]">
        {tour.tour_image ? (
          <Image src={photoSrc(tour.tour_image, 320)} alt={tour.title} fill sizes="64px" className="object-cover" style={{ objectPosition: tourPhotoPosition(tour.tour_image) }} />
        ) : (
          <div className="w-full h-full flex items-center justify-center">
            <MapPin className="w-5 h-5 text-[var(--text-muted)]" />
          </div>
        )}
      </div>
      <div className="relative z-[2] pointer-events-none flex-1 min-w-0">
        <p className="text-sm font-semibold text-[var(--text-primary)] truncate">{tour.title}</p>
        <p className="text-xs text-[var(--text-secondary)] truncate"><OperatorNameLink name={tour.operator_name} slug={tour.operator_slug} isPublic={tour.operator_public} className="pointer-events-auto" /></p>
        {tour.description && (
          <p className="text-xs text-[var(--text-muted)] mt-0.5 line-clamp-2">{tour.description}</p>
        )}
        <p className="text-xs font-medium text-[var(--accent)] mt-1">{priceWithUnitWordsOrSay(tour.base_price, tour.price_unit, PRICE_AT_OPERATOR)}</p>
      </div>
      <ChevronRight className="relative z-[2] pointer-events-none w-4 h-4 text-[var(--text-muted)] group-hover:text-[var(--accent)] shrink-0 mt-1 transition-colors" />
    </div>
  );
}

function AIAssistantContent({ initialQuery }: { initialQuery: string | null }) {
  const [messages, setMessages] = useState<ChatMessage[]>(() => {
    if (typeof window === 'undefined') return [];
    try {
      const raw = localStorage.getItem('th_ai_chat_history');
      return raw ? (JSON.parse(raw) as ChatMessage[]) : [];
    } catch { return []; }
  });
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [listening, setListening] = useState(false);
  const [isOffline, setIsOffline] = useState(false);
  const [sessionId] = useState(() => {
    if (typeof window === 'undefined') return '';
    const key = 'th_ai_assistant_session';
    let id = localStorage.getItem(key);
    // Только криптостойкий id (старый браузер — через getRandomValues). Нет
    // источника — пустой id: угадываемый не подставляем.
    if (!id) { id = randomUuid(); if (id) localStorage.setItem(key, id); }
    return id ?? '';
  });
  const [limitReached, setLimitReached] = useState(false);
  const [remainingFree, setRemainingFree] = useState<number | null>(null);
  const [routeSaveState, setRouteSaveState] = useState<'idle' | 'saving' | 'saved' | 'auth' | 'error'>('idle');
  const endRef = useRef<HTMLDivElement>(null);
  const inputBarRef = useRef<HTMLDivElement>(null);
  const inputLift = useLiftAboveConsent(inputBarRef, true, LIFT_INPUT_ABOVE_CONSENT);
  const recognitionRef = useRef<{ stop(): void } | null>(null);
  // Вопросы без сети (шаг 3): ждут во вкладке и уходят по признаку связи.
  const waitingApi = useKuzmichWaiting('ai-assistant', sessionId, !loading && !limitReached,
    (text, asked) => { void sendMessage(text, asked); });

  useEffect(() => {
    setIsOffline(!navigator.onLine);
    const onOnline = () => setIsOffline(false);
    const onOffline = () => setIsOffline(true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => { window.removeEventListener('online', onOnline); window.removeEventListener('offline', onOffline); };
  }, []);

  useEffect(() => {
    if (messages.length === 0) return;
    try {
      // Ошибки конвейера показываем в сессии, но не переносим между визитами —
      // иначе человек открывает чат и видит стену «сервис недоступен».
      const toSave = messages.filter(m => m.role !== 'assistant' || !isAiErrorReply(m.content)).slice(-50);
      localStorage.setItem('th_ai_chat_history', JSON.stringify(toSave));
    } catch { /* ignore localStorage errors */ }
  }, [messages]);

  // История восстанавливается из localStorage — без прокрутки вниз на маунте
  // человек попадал в НАЧАЛО старой переписки, а свежий автоотправленный
  // запрос уезжал за экран («чат открылся сверху, запрос не попал»).
  // На чистом стартовом чате прокрутка вниз уводила заголовок под шапку
  // (390 px, после Пакета 1). Вниз на маунте — только если восстановлена
  // переписка (хотя бы вопрос и ответ) или пришёл запрос ?q=.
  const scrollDownOnMount = messages.length > 1 || Boolean(initialQuery);
  useEffect(() => {
    if (!scrollDownOnMount) return;
    endRef.current?.scrollIntoView({ behavior: 'auto' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!initialQuery) return;
    setInput(initialQuery);
    const t = setTimeout(() => { void sendMessage(initialQuery); }, 200);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function startVoice() {
    const w = window as unknown as Record<string, unknown>;
    type RecognitionLike = {
      lang: string; interimResults: boolean; maxAlternatives: number;
      onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
      onerror: (() => void) | null; onend: (() => void) | null;
      start(): void; stop(): void;
    };
    const Ctor = (w['SpeechRecognition'] || w['webkitSpeechRecognition']) as (new () => RecognitionLike) | undefined;
    if (!Ctor) return;
    const rec = new Ctor();
    rec.lang = 'ru-RU'; rec.interimResults = false; rec.maxAlternatives = 1;
    rec.onresult = (e) => { setInput(e.results[0][0].transcript); setListening(false); };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    rec.start();
    recognitionRef.current = rec;
    setListening(true);
  }

  function stopVoice() {
    recognitionRef.current?.stop();
    setListening(false);
  }

  // Ответ без сети: памятка, факты маршрута — или вопрос встаёт ждать связи.
  function offlineReply(text: string, earlier: readonly string[], asked?: AskedOffline): string {
    const reply = offlineKuzmichReply(text, earlier, readSavedRouteFacts());
    const kept = reply.kind === 'none' ? waitingApi.add(text, asked?.at) : null;
    return kept ? waitingReply(kept, reply.lead) : reply.text;
  }

  async function sendMessage(text: string, asked?: AskedOffline) {
    if (!text.trim() || loading || limitReached) return;
    const earlier = messages.filter((m) => m.role === 'user').map((m) => m.content);
    setMessages(prev => [...prev, { role: 'user', content: text, ...(asked ? { askedOffline: asked } : {}) }]);
    // Вопрос из очереди не стирает то, что человек печатает сейчас.
    if (!asked) setInput('');
    // Без сети запрос не уходит: ответ — памятка Спасателя, записанная заранее.
    // Спрашиваем браузер, а не состояние экрана: в момент события online
    // состояние ещё старое, и вопрос из очереди встал бы ждать снова.
    if (browserOffline()) {
      setMessages(prev => [...prev, { role: 'assistant', content: offlineReply(text, earlier, asked) }]);
      return;
    }
    setLoading(true);

    try {
      const res = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: text, sessionId, role: 'tourist' }),
      });
      const data: unknown = await res.json();

      if (isRecord(data) && isRecord(data.data) && data.data.limitReached === true) {
        setLimitReached(true);
        const dd = data.data;
        setMessages(prev => [...prev, {
          role: 'assistant',
          content: typeof dd.message === 'string'
            ? dd.message
            : 'Вы использовали все бесплатные сообщения. Зарегистрируйтесь, чтобы продолжить.',
        }]);
        return;
      }

      let reply = 'Извините, не удалось получить ответ. Попробуйте позже.';
      let tours: TourSuggestion[] | undefined;
      let routes: RouteRec[] | undefined;
      let warning: string | undefined;
      let emergency = false;

      if (isRecord(data) && isRecord(data.data)) {
        const answer = data.data.answer;
        if (typeof answer === 'string') reply = answer;

        const rawTours = data.data.tours;
        if (Array.isArray(rawTours)) tours = rawTours.filter(isTourSuggestion);

        const rawRoutes = data.data.routes;
        if (Array.isArray(rawRoutes)) routes = rawRoutes.filter(isRouteRec);

        if (typeof data.data.warning === 'string') warning = data.data.warning;
        if (typeof data.data.remainingFree === 'number') setRemainingFree(data.data.remainingFree);
        if (data.data.emergency === true) emergency = true;
      }

      setMessages(prev => [...prev, {
        role: 'assistant', content: reply, tours, routes, warning, emergency,
        // AI лёг — не оставляем человека в тупике: прямая ссылка в каталог.
        searchFallback: isAiErrorReply(reply) ? text : undefined,
      }]);
      if (routes?.length) setRouteSaveState('idle');
      // Сервер ответил — связь есть: ждавшие её вопросы уходят следом.
      waitingApi.connected();
    } catch (err) {
      const content = isOfflineFailure(err) ? offlineReply(text, earlier, asked) : null;
      setMessages(prev => [...prev, content !== null
        ? { role: 'assistant', content }
        : { role: 'assistant', content: 'Сервер недоступен. При опасности звоните 112 (МЧС).', searchFallback: text }]);
    } finally {
      setLoading(false);
      setTimeout(() => endRef.current?.scrollIntoView({ behavior: 'smooth' }), 100);
    }
  }

  const lastAssistantIdx = messages.map((m, i) => m.role === 'assistant' ? i : -1).filter(i => i >= 0).pop();

  return (
    <div className="ds-page min-h-screen pb-24 md:pb-0">
      <Header />
      {/* Единственный <h1> страницы стоит в page.tsx, вне Suspense: запасной
          рендер границы useSearchParams попадает в HTML вместе с готовым
          куском, и этот заголовок робот видел дважды. Здесь — тот же текст
          для вида, но не заголовок. */}
      <span className="sr-only">Кузьмич AI</span>

      {/* Полоса согласия на компьютере стоит фиксированно снизу и на коротком
          стартовом экране накрывала поле ввода: sticky bottom её не поднимает,
          пока страница не прокручена. Нижний отступ на высоту перекрытия
          поднимает поле, голосовой ввод и «Отправить» над полосой; без полосы
          inputLift = 0 и отступа нет. */}
      <div
        className="max-w-2xl mx-auto px-4 py-6 flex flex-col h-[calc(100vh-8rem)]"
        style={inputLift > 0 ? { paddingBottom: `calc(1.5rem + ${inputLift}px)` } : undefined}
      >
        {/* Empty state */}
        {messages.length === 0 && (
          <div className="text-center py-12 text-[var(--text-muted)]">
            <div className="w-14 h-14 rounded-full bg-[var(--accent)]/10 flex items-center justify-center mx-auto mb-4">
              <Bot className="w-7 h-7 text-[var(--accent)]" />
            </div>
            <p className="text-[var(--text-primary)] font-medium mb-1">Ваш проводник по Камчатке</p>
            <p className="text-sm mb-5">Спросите о маршрутах, погоде, безопасности</p>
            <div className="flex flex-wrap justify-center gap-2">
              {['Куда сходить завтра?', 'Что взять в поход?', 'Погода на Мутновском', 'Нужна ли регистрация МЧС?'].map(q => (
                <button
                  key={q}
                  onClick={() => setInput(q)}
                  className="px-3 py-2 rounded-xl border border-[var(--border)] text-[var(--text-secondary)] text-sm hover:border-[var(--accent)] hover:text-[var(--accent)] transition-colors min-h-[44px]"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Messages */}
        <div className="flex-1 overflow-y-auto space-y-4 mb-4">
          {messages.map((msg, i) => (
            <div key={`${msg.role}-${i}`} className={`flex flex-col gap-2 ${msg.role === 'user' ? 'items-end' : 'items-start'}`}>
              <div className={`flex gap-2 ${msg.role === 'user' ? 'justify-end' : 'justify-start'} w-full`}>
                {msg.role === 'assistant' && (
                  <div className="w-7 h-7 rounded-full bg-[var(--accent)]/10 flex items-center justify-center shrink-0 mt-0.5">
                    <Bot className="w-4 h-4 text-[var(--accent)]" />
                  </div>
                )}
                {/* min-w-0 и перенос где угодно: длинный адрес в ответе не
                    растягивает пузырь за экран (владелец 28.11: «ни хрена не
                    видно, всё сливается»). */}
                <div className={`max-w-[80%] min-w-0 px-4 py-3 text-sm whitespace-pre-wrap [overflow-wrap:anywhere] ${
                  msg.role === 'user'
                    ? 'bg-[var(--accent)] text-white rounded-lg rounded-br-md'
                    : msg.emergency
                      ? 'bg-[var(--bg-card)] text-[var(--text-primary)] rounded-lg rounded-bl-md border-2 border-[var(--danger)]'
                      : 'bg-[var(--bg-card)] text-[var(--text-primary)] rounded-lg rounded-bl-md border border-[var(--border)]'
                }`}>
                  {/* Ответ Кузьмича — тем же ChatText, что на /kuzmich: ссылки
                      кликабельны и переносятся, пункты — списком. */}
                  {msg.role === 'assistant' ? <ChatText text={msg.content} /> : msg.content}
                  {msg.emergency && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      <EmergencyAction className="ds-btn ds-btn-danger text-xs" label="Позвонить 112" />
                      <Link href="/sos" className="ds-btn ds-btn-secondary text-xs">Открыть SOS</Link>
                    </div>
                  )}
                </div>
                {msg.role === 'user' && (
                  <div className="w-7 h-7 rounded-full bg-[var(--bg-hover)] flex items-center justify-center shrink-0 mt-0.5">
                    <User className="w-4 h-4 text-[var(--text-muted)]" />
                  </div>
                )}
              </div>
              {msg.role === 'user' && msg.askedOffline && (
                <p className="text-xs text-[var(--text-muted)] mr-9">{askedOfflineCaption(msg.askedOffline)}</p>
              )}

              {/* Route cards */}
              {msg.role === 'assistant' && msg.routes && msg.routes.length > 0 && (
                <div className="ml-9 w-full max-w-[80%] space-y-2">
                  {msg.routes.map(route => <RouteCard key={route.id} route={route} />)}
                </div>
              )}

              {/* AI недоступен — прямой путь в каталог вместо тупика */}
              {msg.role === 'assistant' && msg.searchFallback && (
                <div className="ml-9 mt-1">
                  <Link
                    href={`/routes?q=${encodeURIComponent(msg.searchFallback)}`}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-full border border-[var(--ocean)]/40 text-xs text-[var(--ocean)] hover:border-[var(--ocean)] transition-colors min-h-[36px]"
                  >
                    <MapPin className="w-3.5 h-3.5" />
                    Найти «{msg.searchFallback.length > 40 ? msg.searchFallback.slice(0, 40) + '…' : msg.searchFallback}» в каталоге
                  </Link>
                </div>
              )}

              {/* Warning card */}
              {msg.role === 'assistant' && msg.warning && (
                <div className="ml-9 w-full max-w-[80%]">
                  <WarningCard text={msg.warning} />
                </div>
              )}

              {/* Tour cards */}
              {msg.role === 'assistant' && msg.tours && msg.tours.length > 0 && (
                <div className="ml-9 w-full max-w-[80%] space-y-2">
                  <p className="text-xs font-medium text-[var(--text-muted)] uppercase tracking-wide">Подходящие туры</p>
                  {msg.tours.map(tour => <TourCard key={tour.id} tour={tour} />)}
                  <Link href="/catalog" className="block text-xs text-[var(--ocean)] hover:underline pt-1">
                    Все туры на Камчатке
                  </Link>
                </div>
              )}

              {/* Quick-action chips after last assistant message */}
              {msg.role === 'assistant' && i === lastAssistantIdx && !loading && (
                <div className="ml-9 flex flex-wrap gap-2 mt-1">
                  <button
                    onClick={() => void sendMessage('Помоги заказать трансфер')}
                    className="flex items-center gap-1.5 px-3 py-2 rounded-full border border-[var(--border)] bg-[var(--bg-card)] text-xs text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)] transition-colors min-h-[36px]"
                  >
                    <Car className="w-3.5 h-3.5" /> Заказать трансфер
                  </button>
                  <button
                    onClick={async () => {
                      // Раньше кнопка писала saved_route_id в localStorage,
                      // который никто не читал — сохранение было фикцией.
                      const lastRouteMsg = [...messages].reverse().find(m => m.routes?.length);
                      const route = lastRouteMsg?.routes?.[0];
                      if (!route || routeSaveState === 'saving' || routeSaveState === 'saved') return;
                      setRouteSaveState('saving');
                      try {
                        const res = await fetch('/api/tourist/wishlist', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ itemType: 'destination', itemId: route.id }),
                        });
                        if (res.status === 401 || res.status === 403) { setRouteSaveState('auth'); return; }
                        setRouteSaveState(res.ok ? 'saved' : 'error');
                      } catch {
                        setRouteSaveState('error');
                      }
                    }}
                    disabled={routeSaveState === 'saving'}
                    className="flex items-center gap-1.5 px-3 py-2 rounded-full border border-[var(--border)] bg-[var(--bg-card)] text-xs text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)] transition-colors min-h-[36px] disabled:opacity-50"
                  >
                    {routeSaveState === 'saving' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Bookmark className="w-3.5 h-3.5" />}
                    {routeSaveState === 'saved' ? 'Сохранено в избранное'
                      : routeSaveState === 'auth' ? 'Войдите, чтобы сохранять'
                      : routeSaveState === 'error' ? 'Не удалось — ещё раз'
                      : 'Сохранить маршрут'}
                  </button>
                  <button
                    onClick={() => void sendMessage('Покажи другие варианты')}
                    className="flex items-center gap-1.5 px-3 py-2 rounded-full border border-[var(--border)] bg-[var(--bg-card)] text-xs text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)] transition-colors min-h-[36px]"
                  >
                    <RefreshCw className="w-3.5 h-3.5" /> Другие варианты
                  </button>
                </div>
              )}
            </div>
          ))}

          {loading && (
            <div className="flex items-center gap-2 text-[var(--text-muted)] text-sm">
              <Loader2 className="w-4 h-4 animate-spin text-[var(--accent)]" />
              <span>Кузьмич думает...</span>
            </div>
          )}
          <div ref={endRef} />
        </div>

        {/* Limit notice */}
        {remainingFree !== null && remainingFree <= 3 && !limitReached && (
          <div className="text-xs text-center text-[var(--text-muted)] mb-2">
            Осталось {remainingFree} бесплатных сообщений
          </div>
        )}

        {/* Input bar */}
        <div
          ref={inputBarRef}
          className="sticky bottom-0 bg-[var(--bg-primary)] border-t border-[var(--border)] -mx-4 px-4 py-3"
          style={{ bottom: inputLift }}
        >
          {isOffline && (
            <div className="flex items-center gap-2 mb-2 px-3 py-2 rounded-lg text-xs font-medium"
              style={{ background: 'color-mix(in srgb, var(--warning) 10%, var(--bg-card))', color: 'var(--warning)', border: '1px solid color-mix(in srgb, var(--warning) 25%, transparent)' }}>
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              Сеть недоступна. Кузьмич отвечает памятками по безопасности, записанными заранее. SOS: 112
            </div>
          )}
          {waitingApi.waiting.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-3 mb-2" aria-live="polite">
              <p className="text-xs text-[var(--text-muted)]">{waitingStrip(waitingApi.waiting.length)}</p>
              <button type="button" onClick={waitingApi.clear}
                className="min-h-[44px] text-xs text-[var(--ocean)] hover:underline">
                Не отправлять
              </button>
            </div>
          )}
          <form onSubmit={e => { e.preventDefault(); void sendMessage(input.trim()); }} className="flex gap-2">
            <input
              value={input}
              onChange={e => setInput(e.target.value)}
              placeholder="Спросите Кузьмича..."
              aria-label="Сообщение Кузьмичу"
              disabled={loading || limitReached}
              className="flex-1 min-h-[44px] px-4 bg-[var(--bg-card)] border border-[var(--border)] rounded-lg text-sm text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/30"
            />
            {/* Voice button */}
            <button
              type="button"
              onClick={listening ? stopVoice : startVoice}
              disabled={loading || limitReached || isOffline}
              className={`min-h-[44px] min-w-[44px] rounded-lg flex items-center justify-center transition-colors ${
                listening
                  ? 'bg-[var(--danger)] text-[var(--on-danger)]'
                  : 'bg-[var(--bg-card)] border border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--accent)] hover:border-[var(--accent)]'
              }`}
              aria-label={listening ? 'Остановить запись' : 'Голосовой ввод'}
            >
              {listening ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
            </button>
            {/* Send button */}
            <button
              type="submit"
              aria-label="Отправить"
              disabled={loading || !input.trim() || limitReached}
              className="min-h-[44px] min-w-[44px] px-3 bg-[var(--accent)] text-white rounded-lg disabled:opacity-50 flex items-center justify-center hover:opacity-90 transition-opacity"
            >
              <Send className="w-5 h-5" />
            </button>
          </form>
        </div>
      </div>

      <BottomNav activePath="/ai-assistant" />
    </div>
  );
}

function AIAssistantPageInner() {
  const searchParams = useSearchParams();
  return <AIAssistantContent initialQuery={searchParams.get('q')} />;
}

export default function AIAssistantPage() {
  return (
    <Suspense fallback={<AIAssistantContent initialQuery={null} />}>
      <AIAssistantPageInner />
    </Suspense>
  );
}
