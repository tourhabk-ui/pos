'use client';

import { TURN_STOPPED_TEXT, isAbortError } from '@/lib/kuzmich/turn-control';
import { StopTurnButton, RetryTurnButton, TurnSteps } from '@/components/kuzmich/TurnControls';
import { readChatAnswer } from '@/lib/kuzmich/turn-steps';
import AnswerSources from '@/components/kuzmich/AnswerSources';
import { splitLiveFooter } from '@/lib/kuzmich/live-source-line';
import type { AnswerSource } from '@/lib/kuzmich/answer-sources';
import { isImeKeyEvent } from '@/lib/ui/ime';
import ChatText from '@/components/kuzmich/ChatText';
import React, { useState, useRef, useEffect, useCallback, useId } from 'react';
import { usePathname } from 'next/navigation';
import { isForeignSurface } from '@/lib/embed/widget-frame';
import { Sparkles, Send, Loader2, X, MessageCircle, Camera, ExternalLink, Fish, Mountain, Droplets, Waves, CheckCircle, Minus, Plus } from 'lucide-react';
import { ThinkingText } from '@/components/ui/ThinkingText';
import Link from 'next/link';
import Image from 'next/image';
import { useGeo } from '@/contexts/GeoContext';
import SpeakButton from '@/components/kuzmich/SpeakButton';
import { tourPath } from '@/lib/tours/tour-url';
import { PRICE_AT_OPERATOR, priceWithUnitWordsOrSay } from '@/lib/tours/price-label';
import { platformAcceptsPayments } from '@/lib/payments/accepting';
import { ChatLoginNote } from '@/components/kuzmich/ChatLoginNote';
import { PdConsentCheckbox } from '@/components/legal/PdConsentCheckbox';
import { trackLeadSuccess } from '@/lib/analytics/lead-tracking';
import { bookingFormToken } from '@/lib/bookings/form-token-client';
import { photoSrc } from '@/lib/images/variant';

// Страницы где виджет не нужен
const HIDDEN_PATHS = ['/', '/kuzmich', '/hub/admin', '/hub/operator', '/planning', '/ai-assistant', '/sos', '/register', '/safety/offline'];

interface BookingFormData {
  tourId: number;
  tourTitle: string;
  /** Число от сервера (`POST /api/ai/chat`); цены нет — null (#3955). */
  tourPrice: number | null;
  /** За что назначена цена; не пришла — так и сказано словами. */
  priceUnit?: string | null;
  tourImage: string | null;
  operatorName: string;
}

/** Мини-карточка тура в ответе виджета. Цена — числом от сервера или null. */
interface WidgetTour { id: number; slug?: string | null; title: string; base_price: number | null; price_unit?: string | null; tour_image: string | null; operator_name: string }

interface Message {
  role: 'user' | 'assistant';
  content: string;
  imagePreview?: string;
  tours?: WidgetTour[];
  bookingForm?: BookingFormData;
  bookingConfirmed?: { id: number };
  sources?: AnswerSource[];     // источники ответа (#3412, п. 1)
}

// ── Компактная форма бронирования для виджета ──────────────────────────────────
// Экспорт — для теста рендером: весь виджет сейчас не рисуется ни на одной
// странице (HIDDEN_PATHS содержит '/', проверка startsWith), а форма брони
// внутри него — проверяемый кусок сама по себе.
export function BookingWidget({ data, onDone }: { data: BookingFormData; onDone: (id: number) => void }) {
  const [name,  setName]  = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [date,  setDate]  = useState('');
  const [qty,   setQty]   = useState(1);
  const [busy,  setBusy]  = useState(false);
  const [err,   setErr]   = useState('');
  const [needLogin, setNeedLogin] = useState(false);
  const [done,  setDone]  = useState(false);
  const [bookingId, setBookingId] = useState<number | null>(null);
  // Согласие на ПД (06.11): без галочки сервер брони анониму отказывает.
  // id — свой у каждой карточки: в одном чате их может быть несколько.
  const [pdConsent, setPdConsent] = useState(false);
  const cardId = useId();
  const consentId = `pd-consent-kuzmich-widget-${cardId}`;
  /** Ключ брони: номер её больше не открывает (миграция 943). */
  const [accessToken, setAccessToken] = useState('');

  const minDate = new Date();
  minDate.setDate(minDate.getDate() + 1);
  const minDateStr = minDate.toISOString().split('T')[0];

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    // Почта обязательна (владелец 04.10): ссылка на оплату после подтверждения
    // доходит до гостя только письмом.
    if (!name.trim() || !phone.trim() || !email.trim() || !date) { setErr('Заполните все поля'); return; }
    if (!pdConsent) { setErr('Отметьте согласие на обработку персональных данных'); return; }
    setBusy(true); setErr(''); setNeedLogin(false);
    try {
      const formToken = await bookingFormToken(Number(data.tourId));
      const res = await fetch('/api/hub/bookings/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Vedar-Client': 'kuzmich-widget' },
        body: JSON.stringify({
          tour_id: data.tourId,
          form_token: formToken,
          tourist_name: name.trim(),
          tourist_phone: phone.trim(),
          tourist_email: email.trim() || undefined,
          participants_count: qty,
          booking_date: date,
          pd_consent: pdConsent,
        }),
      });
      if (res.status === 401) { setNeedLogin(true); return; }
      const json = await res.json() as { id?: number; access_token?: string; error?: string };
      if (!res.ok) throw new Error(json.error ?? 'Ошибка сервера');
      const id = json.id!;
      trackLeadSuccess('kuzmich_widget', data.tourId);
      setDone(true);
      setBookingId(id);
      setAccessToken(json.access_token ?? '');
      onDone(id);
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : 'Попробуйте позже');
    } finally {
      setBusy(false);
    }
  }

  if (done && bookingId) {
    const link = `${typeof window !== 'undefined' ? window.location.origin : ''}/booking-success/${bookingId}?t=${encodeURIComponent(accessToken)}`;
    // Без почты у брони нет другого способа вернуться к этой ссылке (#1889):
    // виджет живёт поверх чужого сайта, и его легко закрыть вместе с вкладкой.
    const noOtherChannel = email.trim() === '';
    return (
      <div className="rounded-xl border border-[var(--success)]/30 bg-[var(--success)]/5 p-3 flex flex-col gap-2">
        <div className="flex items-center gap-2 text-[var(--success)] text-xs font-medium">
          <CheckCircle size={14} />
          Заявка #{bookingId} создана
        </div>
        <a href={link} target="_blank" rel="noopener noreferrer"
          className="text-xs text-center py-2 rounded-lg bg-[var(--accent)] text-white hover:opacity-90 transition-opacity">
          {platformAcceptsPayments() ? 'Перейти к оплате' : 'Открыть заявку'}
        </a>
        {noOtherChannel && (
          <div className="rounded-lg border border-[var(--warning)] bg-[var(--warning)]/10 p-2 flex flex-col gap-1.5">
            <p className="text-[11px] text-[var(--text-secondary)] leading-snug">
              Почту не указали — письма со ссылкой не будет. Сохрани её сейчас, иначе вернуться
              к заявке будет нечем.
            </p>
            <button
              type="button"
              onClick={() => void navigator.clipboard.writeText(link)}
              className="text-[11px] text-center py-1.5 rounded-md border border-[var(--border)] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)] transition-colors"
            >
              Скопировать ссылку
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <form onSubmit={e => { void submit(e); }}
      className="rounded-xl border border-[var(--border)] bg-[var(--bg-card)] p-3 flex flex-col gap-2">
      <div className="flex flex-col gap-0.5">
        <p className="text-xs font-semibold text-[var(--text-primary)] leading-tight">{data.tourTitle}</p>
        <p className="text-xs text-[var(--accent)]">{priceWithUnitWordsOrSay(data.tourPrice, data.priceUnit, PRICE_AT_OPERATOR)}</p>
      </div>
      <input required value={name} onChange={e => setName(e.target.value)}
        placeholder="Ваше имя"
        className="w-full text-xs px-2.5 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-primary)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--accent)] transition-colors" />
      <input required value={phone} onChange={e => setPhone(e.target.value)}
        placeholder="+7 900 000-00-00" type="tel"
        className="w-full text-xs px-2.5 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-primary)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--accent)] transition-colors" />
      <input required value={email} onChange={e => setEmail(e.target.value)}
        placeholder={platformAcceptsPayments() ? 'Email — пришлём ссылку на оплату' : 'Email — пришлём ссылку на заявку'} type="email"
        className="w-full text-xs px-2.5 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-primary)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--accent)] transition-colors" />
      <input required value={date} onChange={e => setDate(e.target.value)}
        type="date" min={minDateStr}
        className="w-full text-xs px-2.5 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-primary)] text-[var(--text-primary)] outline-none focus:border-[var(--accent)] transition-colors" />
      <div className="flex items-center justify-between">
        <span className="text-xs text-[var(--text-secondary)]">Человек:</span>
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => setQty(q => Math.max(1, q - 1))}
            className="w-6 h-6 rounded-full border border-[var(--border)] flex items-center justify-center text-[var(--text-secondary)] hover:border-[var(--accent)] transition-colors">
            <Minus size={10} />
          </button>
          <span className="text-xs font-medium w-4 text-center text-[var(--text-primary)]">{qty}</span>
          <button type="button" onClick={() => setQty(q => Math.min(20, q + 1))}
            className="w-6 h-6 rounded-full border border-[var(--border)] flex items-center justify-center text-[var(--text-secondary)] hover:border-[var(--accent)] transition-colors">
            <Plus size={10} />
          </button>
        </div>
      </div>
      <PdConsentCheckbox id={consentId} checked={pdConsent} onChange={setPdConsent} />
      {err && <p role="alert" className="text-xs text-[var(--danger)]">{err}</p>}
      {needLogin && <ChatLoginNote />}
      <button type="submit" disabled={busy}
        className="w-full py-2 rounded-lg bg-[var(--accent)] text-white text-xs font-medium disabled:opacity-50 hover:opacity-90 transition-opacity flex items-center justify-center gap-1.5">
        {busy ? <><Loader2 size={11} className="animate-spin" /> Отправляем...</> : 'Отправить заявку'}
      </button>
    </form>
  );
}

// Экспорт — для теста рендером: цена приходит числом или null (#3955).
export function WidgetTourCard({ t }: { t: WidgetTour }) {
  return (
    <Link href={tourPath(t)} target="_blank"
      className="flex items-center gap-2 p-2 rounded-lg border border-[var(--border)] bg-[var(--bg-card)] hover:border-[var(--accent)] transition-all group">
      {t.tour_image
        ? <div className="relative w-10 h-8 rounded overflow-hidden shrink-0">
            <Image src={photoSrc(t.tour_image, 320)} alt={t.title} fill className="object-contain" />
          </div>
        : <div className="w-10 h-8 rounded bg-[var(--accent)]/10 shrink-0" />
      }
      <div className="flex-1 min-w-0">
        <p className="text-xs font-medium text-[var(--text-primary)] truncate group-hover:text-[var(--accent)]">{t.title}</p>
        <p className="text-xs text-[var(--accent)]">{priceWithUnitWordsOrSay(t.base_price, t.price_unit, PRICE_AT_OPERATOR)}</p>
      </div>
    </Link>
  );
}

/**
 * Непредсказуемый id сессии чата.
 *
 * Было `crypto.randomUUID?.() ?? \`w-${Date.now()}\`` — запасная ветка давала
 * угадываемый id (миллисекунда). А GET /api/ai/chat отдаёт историю по одному
 * лишь id: проверка `isForeignSession` закрывает только сессии, привязанные к
 * аккаунту, анонимные — нет. Перебрав `w-<таймштамп>` вокруг нужной минуты,
 * можно было вычитать чужой разговор, где турист называет имя, телефон и планы
 * (те самые ПД, ради которых в репо живут гварды 152-ФЗ).
 *
 * `crypto.randomUUID` есть не всегда (недоверенный контекст, старый браузер),
 * поэтому запасной путь — тоже криптостойкий, через getRandomValues.
 */
function createSessionId(): string {
  const c = typeof crypto !== 'undefined' ? crypto : undefined;
  if (c?.randomUUID) return c.randomUUID();
  if (c?.getRandomValues) {
    const bytes = c.getRandomValues(new Uint8Array(16));
    return `w-${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
  }
  // Криптографии нет вовсе — пустой id честнее угадываемого: сервер такую
  // сессию не сохранит, история просто не будет общей.
  return '';
}

export default function KuzmichWidget() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  // Тот же ключ что на /kuzmich — история общая
  const [sessionId] = useState(() => {
    if (typeof window === 'undefined') return '';
    try {
      const k = 'th_kuzmich_session';
      let s = localStorage.getItem(k) ?? '';
      if (!s) { s = createSessionId(); localStorage.setItem(k, s); }
      return s;
    } catch { return createSessionId(); }
  });
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [pulse, setPulse] = useState(true);
  const [historyLoaded, setHistoryLoaded] = useState(false);

  const endRef = useRef<HTMLDivElement>(null);
  // «Остановить» (#3412, п. 3): обрывает ожидание ответа этого хода.
  const abortRef = useRef<AbortController | null>(null);
  const [asking, setAsking] = useState('');
  // Шаги хода (#3412, п. 4): вызовы инструментов словами, по мере работы.
  const [steps, setSteps] = useState<string[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // Захватываем UTM/referrer один раз при монтировании
  const utmRef = useRef<Record<string, string>>({});
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const p = new URLSearchParams(window.location.search);
    const ref = document.referrer;
    utmRef.current = {
      ...(ref ? { referrerSource: ref.slice(0, 255) } : {}),
      ...(p.get('utm_source')   ? { utmSource:   p.get('utm_source')!.slice(0, 100)   } : {}),
      ...(p.get('utm_medium')   ? { utmMedium:   p.get('utm_medium')!.slice(0, 100)   } : {}),
      ...(p.get('utm_campaign') ? { utmCampaign: p.get('utm_campaign')!.slice(0, 100) } : {}),
    };
  }, []);

  // Загружаем историю из БД при первом открытии виджета
  useEffect(() => {
    if (!open || historyLoaded || !sessionId) return;
    setHistoryLoaded(true);
    fetch(`/api/ai/chat?sessionId=${encodeURIComponent(sessionId)}`)
      .then(r => r.json())
      .then(d => {
        const msgs: { role: string; content: string }[] = d?.data?.messages ?? [];
        const visible = msgs.filter(m => m.role === 'user' || m.role === 'assistant');
        if (visible.length > 0) setMessages(visible as Message[]);
      })
      .catch(() => {});
  }, [open, historyLoaded, sessionId]);

  // Отключить pulse после первого открытия
  useEffect(() => {
    if (open) setPulse(false);
  }, [open]);

  useEffect(() => {
    if (open) endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, loading, open]);

  useEffect(() => {
    if (open) setTimeout(() => inputRef.current?.focus(), 100);
  }, [open]);

  // Geo: read location from GeoContext (never request permission here)
  const { location, permissionState, mode } = useGeo();

  const send = useCallback(async (text: string) => {
    if ((!text.trim() && !imageFile) || loading) return;

    let imageBase64: string | undefined;
    let imageMimeType: string | undefined;
    let previewUrl: string | undefined;

    if (imageFile && imagePreview) {
      imageBase64 = imagePreview.split(',')[1];
      imageMimeType = imageFile.type;
      previewUrl = imagePreview;
    }

    const userMsg: Message = {
      role: 'user',
      content: text.trim() || '(фото)',
      ...(previewUrl ? { imagePreview: previewUrl } : {}),
    };

    setMessages(prev => [...prev, userMsg]);
    setInput('');
    clearImage();
    setLoading(true);
    const controller = new AbortController();
    abortRef.current = controller;
    setAsking(text.trim());
    setSteps([]);

    // Only send location if permission granted AND user is on-site (on Kamchatka)
    const geoPayload = (permissionState === 'granted' && location && mode === 'on-site')
      ? { userLocation: { lat: location.lat, lng: location.lng, accuracy: location.accuracy } }
      : {};

    try {
      const res = await fetch('/api/ai/chat', {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
        body: JSON.stringify({
          message: text.trim() || 'Что на этом фото?',
          sessionId,
          role: 'tourist',
          history: messages.slice(-8).map(m => ({ role: m.role, content: m.content })),
          ...(imageBase64 ? { imageBase64, imageMimeType } : {}),
          ...geoPayload,
          ...utmRef.current,
        }),
      });
      const data = (await readChatAnswer(res, (label) => setSteps((prev) => [...prev, label]))).body as {
        data?: {
          answer?: string;
          tours?: Message['tours'];
          sources?: AnswerSource[];
          limitReached?: boolean;
          bookingForm?: BookingFormData;
        }
      };

      if (data.data?.limitReached) {
        setMessages(prev => [...prev, {
          role: 'assistant',
          content: 'Чтобы продолжить — зарегистрируйтесь. Это бесплатно.',
        }]);
        return;
      }

      setMessages(prev => [...prev, {
        role: 'assistant',
        content: data.data?.answer ?? 'Попробуйте ещё раз.',
        ...(data.data?.tours?.length ? { tours: data.data.tours } : {}),
        ...(data.data?.bookingForm ? { bookingForm: data.data.bookingForm } : {}),
        ...(data.data?.sources?.length ? { sources: data.data.sources } : {}),
      }]);
    } catch (err) {
      // Остановил сам человек — не «нет связи».
      setMessages(prev => [...prev, { role: 'assistant', content: isAbortError(err) ? TURN_STOPPED_TEXT : 'Нет связи. Попробуйте позже.' }]);
    } finally {
      abortRef.current = null;
      setLoading(false);
      setTimeout(() => inputRef.current?.focus(), 50);
    }
    // location/mode/permissionState обязаны быть здесь: без них замыкание
    // держит их значения с того рендера, где колбэк создался. Геолокация
    // приходит асинхронно (разрешение + фикс GPS), и первый вопрос сессии —
    // как раз тот, что чаще всего звучит «где я / что рядом», — уходил бы без
    // координат. Молча: интерфейс отвечает, а Кузьмич не знает, где человек.
    //
    // Дальше баг маскировался: `messages` меняется с каждым сообщением, колбэк
    // пересоздаётся, и со второго вопроса координаты уже свежие. Ломался ровно
    // первый контакт.
    //
    // Цикла это не создаёт: `send` живёт только в обработчиках событий и ни в
    // одном массиве зависимостей эффекта.
  }, [loading, sessionId, messages, imageFile, imagePreview, location, mode, permissionState]);

  // Скрываем на определённых страницах
  if (isForeignSurface(pathname) || HIDDEN_PATHS.some(p => pathname?.startsWith(p))) return null;

  function onFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    // Потолок сервера — 3 МБ (/api/ai/chat, 21.11).
    if (file.size > 3_000_000) { alert('Фото больше 3 МБ — пришлите снимок поменьше или скриншот.'); return; }
    setImageFile(file);
    const reader = new FileReader();
    reader.onload = ev => setImagePreview(ev.target?.result as string);
    reader.readAsDataURL(file);
  }

  function clearImage() {
    setImageFile(null);
    setImagePreview(null);
    if (fileRef.current) fileRef.current.value = '';
  }

  return (
    <>
      {/* Floating button */}
      <div className={`fixed bottom-6 right-6 z-50 flex-col items-end gap-2 ${open ? 'hidden sm:flex' : 'flex'}`}>
        {/* Подсказка при первом посещении */}
        {!open && messages.length === 0 && pulse && (
          <div className="bg-[var(--bg-card)] border border-[var(--border)] rounded-xl px-3 py-2 text-xs text-[var(--text-secondary)] shadow-lg max-w-[180px] text-right animate-in fade-in slide-in-from-bottom-2">
            Спросите Кузьмича про туры
          </div>
        )}

        <button
          onClick={() => setOpen(o => !o)}
          className="w-14 h-14 rounded-full bg-[var(--accent)] text-white shadow-lg hover:opacity-90 active:scale-95 transition-all flex items-center justify-center relative"
          aria-label="Чат с Кузьмичом"
        >
          {open
            ? <X size={22} />
            : <MessageCircle size={22} />
          }
          {pulse && !open && (
            <span className="absolute top-0 right-0 w-3.5 h-3.5 rounded-full bg-[var(--success)] border-2 border-white animate-pulse" />
          )}
        </button>
      </div>

      {/* Chat panel */}
      {open && (
        <div className="fixed bottom-0 right-0 z-50 w-full h-[92dvh] sm:bottom-24 sm:right-6 sm:w-80 sm:h-[500px] bg-[var(--bg-card)] border border-[var(--border)] rounded-t-lg sm:rounded-lg shadow-2xl flex flex-col overflow-hidden animate-in fade-in slide-in-from-bottom-3">

          {/* Header */}
          <div className="flex items-center gap-3 px-4 py-3 border-b border-[var(--border)] bg-[var(--bg-hover)]">
            <div className="w-8 h-8 rounded-lg bg-[var(--accent)]/15 flex items-center justify-center shrink-0">
              <Sparkles className="w-4 h-4 text-[var(--accent)]" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold text-[var(--text-primary)]">Кузьмич</p>
              <div className="flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-[var(--success)] animate-pulse" />
                <p className="text-xs text-[var(--text-muted)]">AI-гид по Камчатке</p>
              </div>
            </div>
            <Link href="/kuzmich" target="_blank"
              className="text-[var(--text-muted)] hover:text-[var(--accent)] transition-colors"
              title="Открыть полный чат">
              <ExternalLink size={14} />
            </Link>
            <button onClick={() => setOpen(false)}
              className="sm:hidden p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors"
              aria-label="Закрыть">
              <X size={18} />
            </button>
          </div>

          {/* Messages */}
          <div className="flex-1 overflow-y-auto p-3 space-y-3">
            {messages.length === 0 && (
              <div className="text-center pt-6">
                <p className="text-xs text-[var(--text-muted)] leading-relaxed">
                  {/* Не «знаю каждый маршрут»: ИИ-помощник знает то, что есть в
                      данных платформы, и обещание сверх этого — неправда (15.10, §0). */}
                  Привет! Я Кузьмич, ИИ-помощник Ведара.
                  Спросите про туры, цены, сезон — отвечу по данным платформы.
                </p>
                <div className="flex flex-wrap justify-center gap-2 mt-4">
                  {([
                    { icon: Fish,     label: 'Рыбалка',  query: 'Хочу порыбачить на Камчатке' },
                    { icon: Mountain, label: 'Вулканы',  query: 'Туры на вулканы Камчатки' },
                    { icon: Droplets, label: 'Гейзеры',  query: 'Долина гейзеров и термальные источники' },
                    { icon: Waves,    label: 'Океан',    query: 'Туры к океану на Камчатке' },
                  ] as { icon: React.ElementType; label: string; query: string }[]).map(chip => (
                    <button key={chip.label} onClick={() => send(chip.query)}
                      className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-full border border-[var(--border)] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)] transition-all">
                      <chip.icon size={12} />
                      {chip.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((msg, i) => (
              <div key={i} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start gap-2'}`}>
                {msg.role === 'assistant' && (
                  <div className="w-6 h-6 rounded-md bg-[var(--accent)]/10 flex items-center justify-center shrink-0 mt-0.5">
                    <Sparkles className="w-3 h-3 text-[var(--accent)]" />
                  </div>
                )}
                <div className="flex flex-col gap-1.5 max-w-[85%]">
                  {msg.imagePreview && (
                    <Image src={msg.imagePreview} alt="фото" width={120} height={90}
                      className="rounded-lg object-cover self-end" />
                  )}
                  {msg.content && (
                    <div className={`px-3 py-2 text-xs leading-relaxed whitespace-pre-wrap rounded-xl ${
                      msg.role === 'user'
                        ? 'bg-[var(--accent)] text-white rounded-br-sm'
                        : 'bg-[var(--bg-hover)] text-[var(--text-primary)] rounded-bl-sm'
                    }`}>
                      {/* Ссылки — только в ответе Кузьмича (владелец 03.10). */}
                      {msg.role === 'assistant' ? <ChatText text={splitLiveFooter(msg.content).body} /> : msg.content}
                    </div>
                  )}
                  {msg.role === 'assistant' && (
                    <AnswerSources compact sources={msg.sources} line={msg.content ? splitLiveFooter(msg.content).footer : null} />
                  )}
                  {msg.role === 'assistant' && msg.content && <SpeakButton text={splitLiveFooter(msg.content).body} />}
                  {/* Форма бронирования */}
                  {msg.bookingForm && !msg.bookingConfirmed && (
                    <BookingWidget
                      data={msg.bookingForm}
                      onDone={(id) => {
                        setMessages(prev => prev.map((m, idx) =>
                          idx === i ? { ...m, bookingForm: undefined, bookingConfirmed: { id } } : m
                        ));
                      }}
                    />
                  )}
                  {msg.bookingConfirmed && (
                    <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-[var(--success)]/10 text-[var(--success)] text-xs">
                      <CheckCircle size={13} />
                      Заявка #{msg.bookingConfirmed.id} создана
                    </div>
                  )}
                  {/* Мини-карточки туров */}
                  {msg.tours?.map(t => <WidgetTourCard key={t.id} t={t} />)}
                </div>
              </div>
            ))}

            {loading && (
              <div className="flex gap-2">
                <div className="w-6 h-6 rounded-md bg-[var(--accent)]/10 flex items-center justify-center shrink-0">
                  <Sparkles className="w-3 h-3 text-[var(--accent)]" />
                </div>
                <div className="flex flex-col gap-0.5">
                  <div className="bg-[var(--bg-hover)] rounded-xl rounded-bl-sm px-3 py-2 text-xs text-[var(--text-muted)] flex items-center gap-1.5">
                    <ThinkingText />
                  </div>
                  <TurnSteps compact steps={steps} />
                  <StopTurnButton compact question={asking} onStop={() => abortRef.current?.abort()} />
                </div>
              </div>
            )}
            {!loading && (
              <div className="pl-8">
                <RetryTurnButton compact messages={messages} onRetry={(q) => void send(q)} />
              </div>
            )}
            <div ref={endRef} />
          </div>

          {/* Превью фото */}
          {imagePreview && (
            <div className="px-3 py-1.5 flex items-center gap-2 border-t border-[var(--border)]">
              <div className="relative">
                <Image src={imagePreview} alt="фото" width={36} height={36}
                  className="rounded object-cover w-9 h-9" />
                <button onClick={clearImage}
                  className="absolute -top-1 -right-1 w-3.5 h-3.5 rounded-full bg-[var(--danger)] flex items-center justify-center">
                  <X className="w-2 h-2 text-white" />
                </button>
              </div>
              <p className="text-xs text-[var(--text-muted)]">Фото готово</p>
            </div>
          )}

          {/* Input */}
          <div className="flex items-center gap-2 p-3 border-t border-[var(--border)]">
            <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={onFileChange} />
            <button onClick={() => fileRef.current?.click()}
              className="p-1.5 rounded text-[var(--text-muted)] hover:text-[var(--accent)] transition-colors shrink-0">
              <Camera size={15} />
            </button>
            <input
              ref={inputRef}
              type="text"
              value={input}
              onChange={e => setInput(e.target.value)}
              onKeyDown={e => !isImeKeyEvent(e.nativeEvent) && e.key === 'Enter' && !e.shiftKey && send(input)}
              placeholder="Спросите про туры..."
              className="flex-1 bg-transparent text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none"
            />
            <button onClick={() => send(input)}
              disabled={(!input.trim() && !imageFile) || loading}
              className="p-1.5 rounded-lg bg-[var(--accent)] text-white disabled:opacity-40 transition-opacity hover:opacity-90 shrink-0">
              <Send size={13} />
            </button>
          </div>
        </div>
      )}
    </>
  );
}
