'use client';

import { funnelBeacon } from '@/lib/funnel/beacon';
import { isImeKeyEvent } from '@/lib/ui/ime';
import { reportClientError } from '@/lib/client-errors/report';
import { ChatLoginNote } from '@/components/kuzmich/ChatLoginNote';
import { PdConsentCheckbox } from '@/components/legal/PdConsentCheckbox';
import ChatText from '@/components/kuzmich/ChatText';
import { useState, useRef, useEffect, useCallback, useId } from 'react';
import { bookingTotal } from '@/lib/tours/booking-total';
import { PRICE_AT_OPERATOR, priceNumber, priceWithUnitWordsOrSay } from '@/lib/tours/price-label';
import Link from 'next/link';
import { OperatorNameLink } from '@/components/operators/OperatorNameLink';
import Image from 'next/image';
import {
  Sparkles, Send, Loader2,
  Camera, X, MapPin, Users, Calendar, Phone, User, Mail,
  CheckCircle, ExternalLink,
  Fish, Mountain, Droplets, Waves, Backpack, Binoculars, Thermometer, Map,
  type LucideIcon,
} from 'lucide-react';
import { ThinkingText } from '@/components/ui/ThinkingText';
import { compressImageToLimit } from '@/lib/images/compress-client';
import BookingAccessLink from '@/components/bookings/BookingAccessLink';
import SpeakButton from '@/components/kuzmich/SpeakButton';
import { ChatVoiceButton } from '@/components/kuzmich/ChatVoiceButton';
import type { VoiceState } from '@/hooks/use-voice-input';
import { tourPath } from '@/lib/tours/tour-url';
import { platformAcceptsPayments } from '@/lib/payments/accepting';
import { ASK_PARAM, sanitizeAsk } from '@/lib/kuzmich/ask-link';
import { parsePlaceContext, placeCardFromResponse, placeQuestionChips, placeQuestionMessage, withoutPlaceLead } from '@/lib/kuzmich/place-question';
import { sharedPostWaiting, takeSharedPost } from '@/lib/kuzmich/shared-post';
import { TURN_STOPPED_TEXT, isAbortError } from '@/lib/kuzmich/turn-control';
import { StopTurnButton, RetryTurnButton, TurnSteps } from '@/components/kuzmich/TurnControls';
import { readChatAnswer } from '@/lib/kuzmich/turn-steps';
import AnswerSources from '@/components/kuzmich/AnswerSources';
import { splitLiveFooter } from '@/lib/kuzmich/live-source-line';
import type { AnswerSource } from '@/lib/kuzmich/answer-sources';
import { OfflineError, browserOffline, isOfflineFailure, offlineKuzmichReply } from '@/lib/kuzmich/offline-answer';
import { askedOfflineCaption, waitingReply, waitingStrip, type AskedOffline } from '@/lib/kuzmich/offline-queue';
import { useKuzmichWaiting } from '@/hooks/use-kuzmich-waiting';
import { readSavedRouteFacts } from '@/lib/offline/route-facts';
import { bookingFormToken } from '@/lib/bookings/form-token-client';
import { photoSrc } from '@/lib/images/variant';

// ── Типы ──────────────────────────────────────────────────────────

interface TourCard {
  id: number;
  slug?: string | null;
  title: string;
  /** Число от сервера (lib/ai/chat-tour-cards); цены нет — null. */
  base_price: number | null;
  /** За что назначена цена — словами печатает priceWithUnitWords. */
  price_unit?: string | null;
  tour_image: string | null;
  operator_name: string;
  /** partners.slug / partners.is_public — страница оператора; закрыта или без адреса — имя текстом (13.10). */
  operator_slug?: string | null;
  operator_public?: boolean | null;
  activity_type: string | null;
  location: string | null;
}

interface BookingFormData {
  tourId: number;
  tourTitle: string;
  /** Число от сервера; цены нет — null, и суммы нет. */
  tourPrice: number | null;
  priceUnit?: string | null;
  duration?: { multi_day_count: number | null; duration_hours: number | null };
  tourImage: string | null;
  operatorName: string;
  /** Дата и число людей из реплики (lib/kuzmich/booking-prefill) — переспрашивать не нужно. */
  prefillDate?: string | null;
  prefillGuests?: number | null;
}

interface Message {
  role: 'user' | 'assistant';
  content: string;
  imagePreview?: string;       // превью фото пользователя
  tours?: TourCard[];          // карточки туров от Кузьмича
  bookingForm?: BookingFormData; // inline-форма бронирования
  sources?: AnswerSource[];      // источники ответа (#3412, п. 1)
  bookingConfirmed?: { id: number; tour: string; accessToken: string };
  /** Вопрос задан без сети и ушёл из очереди, когда связь вернулась. */
  askedOffline?: AskedOffline;
}

// ── Быстрые чипы ──────────────────────────────────────────────────

const CHIPS: { icon: LucideIcon; text: string }[] = [
  { icon: Fish,        text: 'Хочу 3 дня: рыбалка + вулкан' },
  { icon: Binoculars,  text: 'Увидеть медведей, бюджет 50 тыс' },
  { icon: Thermometer, text: 'Горячие источники на выходные' },
  { icon: Backpack,    text: 'Треккинг для новичка' },
  { icon: Map,         text: 'Что посмотреть за 5 дней?' },
  { icon: Droplets,    text: 'Вертолёт на Долину гейзеров' },
  { icon: Fish,        text: 'Рыбалка на чавычу в июле' },
  { icon: Users,       text: 'Семейный тур с детьми' },
];

// ── BookingFormCard ────────────────────────────────────────────────

// Экспорт — для теста рендером: карточек в одном чате бывает несколько.
export function BookingFormCard({
  data,
  onConfirmed,
}: {
  data: BookingFormData;
  onConfirmed: (bookingId: number, tourTitle: string, accessToken: string) => void;
}) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [date, setDate] = useState(data.prefillDate ?? '');
  const [participants, setParticipants] = useState(data.prefillGuests && data.prefillGuests > 0 ? data.prefillGuests : 1);
  // Согласие на ПД — как в форме тура: без галочки заявка не уходит (152-ФЗ).
  const [pdConsent, setPdConsent] = useState(false);
  // id галочки — свой у каждой карточки (06.11): карточек брони в чате бывает
  // несколько, и с общим id подпись второй отмечала согласие в первой.
  const cardId = useId();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [needLogin, setNeedLogin] = useState(false);
  /**
   * Ключ доступа к созданной брони. До 14.09 из ответа читался только `id`,
   * а ключ выбрасывался — при том что следом бот писал «проверьте детали на
   * странице бронирования», куда без ключа не пускает 404 (#1889).
   */

  // Та же сумма, что запишет сервер (reserve.ts) и выставит QR. Цены нет —
  // суммы нет: `bookingTotal` от null дал бы «0 р.» (§4.0).
  // Цена — числом и здесь: форма из другого источника или ответ старого
  // сервера в окне выката могут прислать строку «18000.00», а bookingTotal
  // строку не читает и дал бы 0.
  const price = priceNumber(data.tourPrice);
  const total = price === null ? null : bookingTotal({
    basePrice: price,
    priceUnit: data.priceUnit,
    participants,
    duration: data.duration,
  }).toLocaleString('ru-RU');
  const minDate = new Date();
  minDate.setDate(minDate.getDate() + 1);
  const minDateStr = minDate.toISOString().split('T')[0];

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (!pdConsent) { setError('Отметьте согласие на обработку персональных данных'); return; }
    setNeedLogin(false);
    setSubmitting(true);
    try {
      // 1. Создаём бронирование
      const formToken = await bookingFormToken(Number(data.tourId));
      const bookRes = await fetch('/api/hub/bookings/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Vedar-Client': 'kuzmich' },
        body: JSON.stringify({
          tour_id: data.tourId,
          form_token: formToken,
          tourist_name: name.trim(),
          tourist_email: email.trim(),
          tourist_phone: phone.trim(),
          participants_count: participants,
          booking_date: date,
          pd_consent: pdConsent,
        }),
      });
      // Уйти на вход со страницы нельзя: чат с этой карточкой не вернётся.
      if (bookRes.status === 401) { setNeedLogin(true); return; }
      const bookJson = await bookRes.json() as { id?: number; error?: string; access_token?: string };
      if (!bookRes.ok) throw new Error(bookJson.error ?? 'Ошибка сервера');
      const bookingId = bookJson.id!;
      const token = bookJson.access_token ?? '';
      if (!token) {
        // Бронь есть, ключа нет — показать человеку нечего, но промолчать
        // об этом нельзя: «ссылки нет» неотличимо от «ссылка не нужна» (§4.0).
        console.error('[kuzmich-web] бронь создана без ключа доступа в ответе', bookingId);
      }

      // QR здесь больше не выпускается (25.09): оплата — только после
      // подтверждения оператором (решение владельца 24.09), а новая заявка
      // ещё не подтверждена. Платить турист будет со страницы брони — ссылка
      // с ключом ниже и в письме.
      onConfirmed(bookingId, data.tourTitle, token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Попробуйте ещё раз');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="w-full max-w-sm rounded-xl border border-[var(--border)] bg-[var(--bg-card)] overflow-hidden shadow-sm">
      {/* Фото тура */}
      {data.tourImage && (
        <div className="relative h-36 w-full bg-[var(--bg-hover)]">
          <Image src={photoSrc(data.tourImage, 640)} alt={data.tourTitle} fill className="object-contain" />
          <div className="absolute inset-0 bg-gradient-to-t from-black/50 to-transparent" />
          <div className="absolute bottom-2 left-3 right-3">
            <p className="text-white text-sm font-semibold leading-tight line-clamp-2">{data.tourTitle}</p>
            <p className="text-white/80 text-xs mt-0.5">{data.operatorName}</p>
          </div>
        </div>
      )}
      {!data.tourImage && (
        <div className="px-4 pt-3 pb-1">
          <p className="font-semibold text-[var(--text-primary)] text-sm">{data.tourTitle}</p>
          <p className="text-xs text-[var(--text-muted)]">{data.operatorName}</p>
        </div>
      )}

      <form onSubmit={submit} className="p-4 space-y-3">
        {/* Имя */}
        <div>
          <label className="ds-label mb-1 flex items-center gap-1.5">
            <User className="w-3.5 h-3.5" /> Ваше имя
          </label>
          <input
            required value={name} onChange={e => setName(e.target.value)}
            placeholder="Иван Петров"
            className="ds-input w-full text-sm py-2"
          />
        </div>

        {/* Email */}
        <div>
          <label className="ds-label mb-1 flex items-center gap-1.5">
            <Mail className="w-3.5 h-3.5" /> Email
          </label>
          <input
            required type="email" value={email} onChange={e => setEmail(e.target.value)}
            placeholder="mail@example.com"
            className="ds-input w-full text-sm py-2"
          />
        </div>

        {/* Дата + Участники */}
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="ds-label mb-1 flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5" /> Дата
            </label>
            <input
              required type="date" value={date} min={minDateStr}
              onChange={e => setDate(e.target.value)}
              className="ds-input w-full text-sm py-2"
            />
          </div>
          <div>
            <label className="ds-label mb-1 flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5" /> Человек
            </label>
            <div className="flex items-center border border-[var(--border)] rounded-lg overflow-hidden">
              <button type="button" onClick={() => setParticipants(p => Math.max(1, p - 1))}
                aria-label="Уменьшить число человек"
                className="px-3 py-2 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] transition-colors text-sm">-</button>
              <span className="flex-1 text-center text-sm text-[var(--text-primary)]">{participants}</span>
              <button type="button" onClick={() => setParticipants(p => Math.min(50, p + 1))}
                aria-label="Увеличить число человек"
                className="px-3 py-2 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] transition-colors text-sm">+</button>
            </div>
          </div>
        </div>

        {/* Телефон */}
        <div>
          <label className="ds-label mb-1 flex items-center gap-1.5">
            <Phone className="w-3.5 h-3.5" /> Телефон
          </label>
          <input
            required value={phone} onChange={e => setPhone(e.target.value)}
            placeholder="+7 900 000-00-00"
            className="ds-input w-full text-sm py-2"
          />
        </div>

        {/* Итог */}
        <div className="flex items-center justify-between text-sm pt-1 border-t border-[var(--border)]">
          <span className="text-[var(--text-muted)]">Итого:</span>
          <span className="font-semibold text-[var(--text-primary)]">{total === null ? PRICE_AT_OPERATOR : `${total} р.`}</span>
        </div>

        <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
          Перед оплатой проверьте даты, состав программы и условия участия. Если что-то не подходит, заявку можно скорректировать.
        </p>

        <PdConsentCheckbox checked={pdConsent} onChange={setPdConsent} id={`kuzmich-pd-consent-${cardId}`} />

        {error && <p className="text-xs text-[var(--danger)]">{error}</p>}
        {needLogin && <ChatLoginNote />}

        <button
          type="submit" disabled={submitting || !pdConsent}
          className="ds-btn ds-btn-primary w-full text-sm py-2.5 disabled:opacity-50"
        >
          {submitting ? <Loader2 className="w-4 h-4 animate-spin mx-auto" /> : 'Оставить заявку'}
        </button>
      </form>
    </div>
  );
}

// ── TourMiniCard ───────────────────────────────────────────────────

// Экспорт — для теста рендером: цена приходит числом или null (#3955).
export function TourMiniCard({ tour }: { tour: TourCard }) {
  return (
    <div className="relative flex gap-3 p-3 rounded-xl border border-[var(--border)] bg-[var(--bg-card)] hover:border-[var(--accent)] transition-all group">
      {/* Ссылка на тур — слоем, имя оператора — своей ссылкой поверх (13.10). */}
      <Link href={tourPath(tour)} target="_blank" className="absolute inset-0 z-[1] rounded-xl" aria-label={tour.title} />
      {tour.tour_image ? (
        <div className="relative z-[2] pointer-events-none w-16 h-14 rounded-lg overflow-hidden shrink-0">
          <Image src={photoSrc(tour.tour_image, 320)} alt={tour.title} fill className="object-contain" />
        </div>
      ) : (
        <div className="relative z-[2] pointer-events-none w-16 h-14 rounded-lg bg-[var(--accent)]/10 flex items-center justify-center shrink-0">
          <MapPin className="w-5 h-5 text-[var(--accent)]" />
        </div>
      )}
      <div className="relative z-[2] pointer-events-none flex-1 min-w-0">
        <p className="text-xs font-semibold text-[var(--text-primary)] line-clamp-2 leading-tight group-hover:text-[var(--accent)] transition-colors">
          {tour.title}
        </p>
        <p className="text-xs text-[var(--text-muted)] mt-0.5"><OperatorNameLink name={tour.operator_name} slug={tour.operator_slug} isPublic={tour.operator_public} className="pointer-events-auto" /></p>
        <p className="text-xs font-medium text-[var(--accent)] mt-1">
          {priceWithUnitWordsOrSay(tour.base_price, tour.price_unit, PRICE_AT_OPERATOR)}
        </p>
      </div>
      <ExternalLink className="relative z-[2] pointer-events-none w-3.5 h-3.5 text-[var(--text-muted)] shrink-0 mt-0.5 group-hover:text-[var(--accent)] transition-colors" />
    </div>
  );
}

/** Липкое поле ввода с запасом: ниже него конец переписки не виден. */
const CHAT_INPUT_CLEARANCE = 96;

/**
 * Конец переписки — к НИЖНЕМУ краю экрана, над полем ввода. Без `block` он
 * вставал к верхнему, и на экране оставалось то, что ниже чата (владелец 23.12:
 * «уходит в самый низ, а не в конец чата»). На широком экране внизу висит ещё
 * и плашка согласия — тогда конец встаёт над ней.
 */
function scrollToChatEnd(end: HTMLElement | null) {
  if (!end) return;
  const banner = document.querySelector('[data-consent-banner]');
  const card = banner && getComputedStyle(banner).position === 'fixed' ? banner.firstElementChild : null;
  const covered = card ? window.innerHeight - card.getBoundingClientRect().top + 8 : 0;
  end.style.scrollMarginBottom = `${Math.max(CHAT_INPUT_CLEARANCE, covered)}px`;
  end.scrollIntoView({ behavior: 'smooth', block: 'end' });
}

// ── Основной компонент ─────────────────────────────────────────────

export default function KuzmichClient() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [voice, setVoice] = useState<VoiceState>({ listening: false, problem: null });
  // Вопрос ушёл — запись к нему кончилась: сказанное позже не встаёт черновиком,
  // прежняя ошибка не возвращается. Ключ меняется — микрофон начинает заново.
  const [voiceTurn, setVoiceTurn] = useState(0);
  const clearInput = useCallback(() => { setInput(''); setVoiceTurn((n) => n + 1); }, []);
  const [loading, setLoading] = useState(false);
  const [sessionId, setSessionId] = useState('');
  // История разговора прочитана (или не прочиталась): до этого вопрос из
  // очереди не уходит — пришедшая позже история затёрла бы его на экране.
  const [historyDone, setHistoryDone] = useState(false);
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [imageNote, setImageNote] = useState<string | null>(null);
  const [preparingImage, setPreparingImage] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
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

  useEffect(() => {
    const key = 'th_kuzmich_session';
    let sid = '';
    try { sid = localStorage.getItem(key) ?? ''; } catch { /* ok */ }
    if (!sid) {
      sid = crypto?.randomUUID?.() ?? `anon-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      try { localStorage.setItem(key, sid); } catch { /* ok */ }
    }
    setSessionId(sid);

    // Загружаем историю из БД
    fetch(`/api/ai/chat?sessionId=${encodeURIComponent(sid)}`)
      .then(r => r.json())
      .then(d => {
        const msgs: { role: string; content: string }[] = d?.data?.messages ?? [];
        const visible = msgs.filter(m => m.role === 'user' || m.role === 'assistant');
        if (visible.length > 0) setMessages(visible as Message[]);
      })
      // История не загрузилась — чат начинается с чистого листа, а отказ уходит
      // в ловушку ошибок, а не глотается (§4.0).
      .catch((err: unknown) => reportClientError('error', err))
      .finally(() => setHistoryDone(true));
  }, []);

  useEffect(() => {
    scrollToChatEnd(messagesEndRef.current);
  }, [messages, loading]);

  // Пока Кузьмич думает, шаги и «дольше обычного» растят блок ожидания, и
  // «Остановить» уходила бы под поле ввода. Следуем за ростом, только если
  // конец переписки на экране: кто листает вверх, того не дёргаем.
  useEffect(() => {
    const end = messagesEndRef.current;
    if (!loading || !end?.parentElement || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      const { top } = end.getBoundingClientRect();
      if (top > 0 && top < window.innerHeight) scrollToChatEnd(end);
    });
    ro.observe(end.parentElement);
    return () => ro.disconnect();
  }, [loading]);

  // Выбор изображения. Большое фото не отклоняем, а прозрачно сжимаем в браузере
  // под лимит 3 МБ — турист просто отправляет снимок, не думая про мегабайты.
  async function onFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) { alert('Можно загрузить только изображение'); return; }
    setPreparingImage(true);
    setImageNote(null);
    try {
      const { file: prepared, dataUrl, compressed } = await compressImageToLimit(file, 3_000_000);
      if (prepared.size > 3_000_000) {
        alert('Не удалось сжать фото до 3 МБ. Попробуйте снимок поменьше или сделайте скриншот.');
        return;
      }
      imageFileRef.current = prepared;
      imagePreviewRef.current = dataUrl;
      setImageFile(prepared);
      setImagePreview(dataUrl);
      setImageNote(compressed ? `Фото сжато до ${(prepared.size / 1_000_000).toFixed(1)} МБ для отправки` : null);
    } catch {
      alert('Не удалось обработать фото. Попробуйте другое.');
    } finally {
      setPreparingImage(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  function clearImage() {
    imageFileRef.current = null;
    imagePreviewRef.current = null;
    setImageFile(null);
    setImagePreview(null);
    setImageNote(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  const busyRef = useRef(false);
  const queuedRef = useRef<string[]>([]);
  const [queued, setQueued] = useState<string[]>([]);
  const messagesRef = useRef(messages);
  const imageFileRef = useRef<File | null>(null);
  const imagePreviewRef = useRef<string | null>(null);
  const sendRef = useRef<(text: string, asked?: AskedOffline) => Promise<void>>(async () => {});
  // Вопросы без сети (шаг 3): ждут во вкладке и уходят по признаку связи.
  const waitingApi = useKuzmichWaiting('kuzmich', sessionId || null, !loading && historyDone,
    (text, asked) => { void sendRef.current(text, asked); });
  const waitingRef = useRef(waitingApi);
  useEffect(() => { waitingRef.current = waitingApi; });
  // «Остановить» (#3412, п. 3): обрывает ожидание ответа этого хода.
  const abortRef = useRef<AbortController | null>(null);
  const [asking, setAsking] = useState('');
  // Шаги хода (#3412, п. 4): вызовы инструментов словами, по мере работы.
  const [steps, setSteps] = useState<string[]>([]);
  useEffect(() => {
    if (!busyRef.current) messagesRef.current = messages;
  }, [messages]);

  // Вопрос о месте с карточки (#5035): /kuzmich?context=place&id=…. Имя и
  // готовые вопросы — с сервера по id; не нашлось место — обычный чат.
  // Строка показывается и поверх сохранённой истории разговора: турист пришёл
  // с карточки места сейчас, и вопрос — об этом месте (ревью #5047).
  const [placeCtx, setPlaceCtx] = useState<{ name: string; chips: string[] } | null>(null);
  // Пока место читается, общие быстрые запросы не показываются: нажатие в
  // этот миг начало бы разговор без места (ревью #5047).
  const [placePending, setPlacePending] = useState(false);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const id = parsePlaceContext(new URL(window.location.href).searchParams);
    if (!id) return;
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- адрес читается только в браузере
    setPlacePending(true);
    fetch(`/api/places/${encodeURIComponent(id)}?view=0`)
      .then((r) => r.json())
      .then((body: unknown) => {
        const card = placeCardFromResponse(body);
        if (!cancelled && card) setPlaceCtx({ name: card.name, chips: placeQuestionChips(card) });
      })
      .catch((err: unknown) => reportClientError('error', err))
      .finally(() => { if (!cancelled) setPlacePending(false); });
    return () => { cancelled = true; };
  }, []);
  // Строка места пришла после истории — показать и её.
  useEffect(() => {
    if (placeCtx) scrollToChatEnd(messagesEndRef.current);
  }, [placeCtx]);

  // Отправка сообщения. Enter во время ответа не пропадает: текст встаёт
  // в очередь (видно, что ждёт) и уходит, когда текущий ответ дописан.
  // Несколько Enter подряд — одним вопросом, по строке на сообщение: прежде
  // очередь держала одно, и второе молча затирало первое.
  // Deep link /kuzmich?ask=… (и /?ask=… через редирект): вопрос уходит сам,
  // один раз; параметр убираем из адреса, чтобы обновление страницы не
  // отправило его повторно. Путь туриста без MCP (31.10).
  const askSentRef = useRef(false);
  useEffect(() => {
    if (!sessionId || askSentRef.current || typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    const q = sanitizeAsk(url.searchParams.get(ASK_PARAM));
    // Пост из «Поделиться» ждёт в памяти вкладки, а не в адресе (#5023).
    if (!q && !sharedPostWaiting()) return;
    // После коммита рендера: sendRef к этому моменту держит send с новым
    // sessionId. Флаг и чистка адреса — внутри таймера, чтобы двойной запуск
    // эффекта (StrictMode) не съел вопрос.
    const t = setTimeout(() => {
      if (askSentRef.current) return;
      askSentRef.current = true;
      url.searchParams.delete(ASK_PARAM);
      window.history.replaceState(null, '', url.pathname + url.search + url.hash);
      const text = q || takeSharedPost();
      if (text) void sendRef.current(text);
    }, 0);
    return () => clearTimeout(t);
  }, [sessionId]);

  const send = useCallback(async (text: string, asked?: AskedOffline) => {
    if (!text.trim() && !imageFileRef.current) return;
    if (busyRef.current) {
      if (text.trim()) {
        queuedRef.current = [...queuedRef.current, text.trim()];
        setQueued(queuedRef.current);
        clearInput();
      }
      return;
    }
    busyRef.current = true;

    // Конвертируем изображение в base64
    let imageBase64: string | undefined;
    let imageMimeType: string | undefined;
    let previewUrl: string | undefined;

    // Вопрос из очереди задан без фото: снимок, прикреплённый уже после него,
    // к нему не относится — не уходит с ним и остаётся в поле ввода.
    const fileNow = asked ? null : imageFileRef.current;
    const previewNow = asked ? null : imagePreviewRef.current;
    if (fileNow && previewNow) {
      const base64Data = previewNow.split(',')[1];
      imageBase64 = base64Data;
      imageMimeType = fileNow.type;
      previewUrl = previewNow;
    }

    const userMsg: Message = {
      role: 'user',
      content: text.trim() || '(фото)',
      ...(previewUrl ? { imagePreview: previewUrl } : {}),
      ...(asked ? { askedOffline: asked } : {}),
    };
    const prior = messagesRef.current.slice(-10).map(m => ({ role: m.role, content: m.content }));
    messagesRef.current = [...messagesRef.current, userMsg];
    setMessages(prev => [...prev, userMsg]);
    if (!asked) {
      clearInput();
      clearImage();
    }
    setLoading(true);
    const controller = new AbortController();
    abortRef.current = controller;
    setAsking(text.trim());
    setSteps([]);
    let stopped = false;

    try {
      // Без сети запрос не уходит: ответ — памятка, записанная заранее.
      if (browserOffline()) throw new OfflineError();
      funnelBeacon('tool_kuzmich_ask', 'page');
      const res = await fetch('/api/ai/chat', {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
        body: JSON.stringify({
          message: text.trim() || 'Что на этом фото?',
          sessionId,
          role: 'tourist',
          history: prior,
          ...(imageBase64 ? { imageBase64, imageMimeType } : {}),
          ...utmRef.current,
        }),
      });
      const data = (await readChatAnswer(res, (label) => setSteps((prev) => [...prev, label]))).body as {
        data?: {
          answer?: string;
          tours?: TourCard[];
          sources?: AnswerSource[];
          bookingForm?: BookingFormData;
        };
      };

      const assistantMsg: Message = {
        role: 'assistant',
        content: data.data?.answer ?? 'Попробуйте ещё раз.',
        ...(data.data?.tours?.length ? { tours: data.data.tours } : {}),
        ...(data.data?.bookingForm ? { bookingForm: data.data.bookingForm } : {}),
        ...(data.data?.sources?.length ? { sources: data.data.sources } : {}),
      };
      messagesRef.current = [...messagesRef.current, assistantMsg];
      setMessages(prev => [...prev, assistantMsg]);
      // Сервер ответил — связь есть: ждавшие её вопросы уходят следом.
      waitingRef.current.connected();
    } catch (err) {
      // Остановил сам человек — не «нет связи». Ждавшие в очереди строки
      // возвращаются в поле ввода, а не уходят сами: он мог передумать.
      stopped = isAbortError(err);
      // Памятка без связи выбирается по самому вопросу, без вводной «О месте
      // «…»:» (ревью безопасности PR 5047); в очередь вопрос встаёт как был.
      const earlier = prior.filter((m) => m.role === 'user').map((m) => withoutPlaceLead(m.content));
      let content = stopped ? TURN_STOPPED_TEXT : 'Нет связи. Попробуйте позже.';
      if (!stopped && isOfflineFailure(err)) {
        const reply = offlineKuzmichReply(withoutPlaceLead(text.trim()), earlier, readSavedRouteFacts());
        // Ответа в телефоне нет — вопрос ждёт связи. Вопрос с фото не ждёт:
        // без снимка он ушёл бы не тем вопросом.
        const kept = reply.kind === 'none' && !fileNow ? waitingRef.current.add(text, asked?.at) : null;
        content = kept ? waitingReply(kept, reply.lead) : reply.text;
      }
      const fail: Message = { role: 'assistant', content };
      messagesRef.current = [...messagesRef.current, fail];
      setMessages(prev => [...prev, fail]);
    } finally {
      busyRef.current = false;
      abortRef.current = null;
      setLoading(false);
      inputRef.current?.focus();
      const next = queuedRef.current;
      queuedRef.current = [];
      setQueued([]);
      if (stopped) {
        if (next.length > 0) setInput(next.join('\n'));
      } else if (next.length > 0) void sendRef.current(next.join('\n'));
    }
  }, [sessionId, clearInput]);
  useEffect(() => {
    sendRef.current = send;
  }, [send]);

  // Подтверждение бронирования
  function onBookingConfirmed(msgIndex: number, bookingId: number, tourTitle: string, accessToken: string) {
    setMessages(prev => prev.map((m, i) => {
      if (i !== msgIndex) return m;
      return { ...m, bookingForm: undefined, bookingConfirmed: { id: bookingId, tour: tourTitle, accessToken } };
    }));
    setMessages(prev => [...prev, {
      role: 'assistant',
      content: platformAcceptsPayments()
        ? `Заявка создана. Номер #${bookingId}.\n\nОператор получит её автоматически и подтвердит дату. Оплата откроется на странице заявки после подтверждения — ссылка ниже и в письме.`
        : `Заявка создана. Номер #${bookingId}.\n\nОператор получит её автоматически и подтвердит дату. Оплата — напрямую оператору, после подтверждения. Ссылка на страницу заявки — ниже и в письме.`,
    }]);
  }

  const hasMessages = messages.length > 0;
  const voiceNote = voice.listening || input.trim() ? null : voice.problem;
  // Первый вопрос после прихода с карточки места уходит с именем места; дальше
  // имя уже в истории разговора, и строка «Вопрос о месте» убирается.
  // Вопрос о месте использован или отложен — убрать его из адреса, чтобы
  // обновление страницы не вернуло строку места (ревью #5047).
  const dropPlaceContext = () => {
    setPlaceCtx(null);
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    if (!url.searchParams.has('context')) return;
    ['context', 'id', 'name'].forEach((k) => url.searchParams.delete(k));
    window.history.replaceState(null, '', url.pathname + url.search + url.hash);
  };
  const placeBanner = placeCtx ? (
    <div className="flex flex-col" data-kuzmich-place>
      <h2 className="text-sm font-semibold text-[var(--text-primary)] text-center text-balance">Вопрос о месте: {placeCtx.name}</h2>
      {placeCtx.chips.length > 0 && (
        <div className="mt-3 flex flex-wrap justify-center gap-2">
          {placeCtx.chips.map((q) => (
            <button key={q} type="button" onClick={() => sendTyped(q)}
              className="flex items-center text-xs text-[var(--text-secondary)] border border-[var(--border)] rounded-full min-h-[44px] px-4 py-2 hover:border-[var(--accent)] hover:text-[var(--accent)] transition-all">
              {q}
            </button>
          ))}
        </div>
      )}
      <p className="mt-3 text-xs text-[var(--text-muted)] text-center">Или напишите свой вопрос ниже.{' '}
        <button type="button" onClick={dropPlaceContext} className="min-h-[44px] text-[var(--ocean)] hover:underline">Спросить о другом</button>
      </p>
    </div>
  ) : null;
  const sendTyped = (text: string) => {
    // Фото без подписи тоже вопрос о месте: send подставил бы «Что на этом фото?» без имени.
    if (placeCtx && (text.trim() || imageFileRef.current)) {
      const msg = placeQuestionMessage(placeCtx.name, text.trim() || 'Что на этом фото?');
      dropPlaceContext();
      void send(msg);
      return;
    }
    void send(text);
  };

  return (
    <section aria-label="Чат с Кузьмичем" className="flex-1 flex flex-col">
      {/* Поля на телефоне (владелец 03.10: «поля забирают очень много полезного
          места»). Отступ страницы, рамка карточки, внутренний отступ, аватар с
          зазором и предел 85 % складывались: из 390 px под ответ оставалось
          около 230. На телефоне ответ Кузьмича — во всю ширину карточки, без
          аватара; пузырь пользователя справа, как был. С sm: — прежняя раскладка. */}

      {/* Чат */}
      {/* overflow-clip, а не overflow-hidden: hidden делает карточку прокручиваемым
          предком, и «липкое» поле ввода ниже прилипало бы к ней, а не к экрану
          (тест 21.11: на телефоне поле уезжало вместе с ответом).
          Порядок детей задан order-*: поле ввода сразу под строкой «онлайн»,
          чипы под ним (слово владельца 28.11: «Я еле нашёл строку ввода»). */}
      <div className={`flex-1 flex flex-col bg-[var(--bg-card)] border border-[var(--border)] rounded-xl overflow-clip ${hasMessages ? 'min-h-[400px]' : ''}`}>

        {!hasMessages && (
          <div className="order-0 flex items-center justify-center gap-2 px-4 pt-3 text-xs">
            <span className="w-2 h-2 rounded-full bg-[var(--success)] animate-pulse" />
            <span className="font-medium text-[var(--success)]">Кузьмич онлайн</span>
          </div>
        )}

        {/* Сообщения */}
        {hasMessages && (
          <div className="flex-1 overflow-y-auto px-3 py-4 sm:p-5 space-y-4">
            {messages.map((msg, i) => (
              <div key={i} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start sm:gap-3'}`}>
                {msg.role === 'assistant' && (
                  <div className="hidden sm:flex w-7 h-7 rounded-lg bg-[var(--accent)]/10 items-center justify-center shrink-0 mt-0.5">
                    <Sparkles className="w-3.5 h-3.5 text-[var(--accent)]" />
                  </div>
                )}

                <div className={`flex flex-col gap-2 ${msg.role === 'user' ? 'max-w-[85%]' : 'w-full sm:w-auto sm:max-w-[85%]'}`}>
                  {/* Фото пользователя */}
                  {msg.imagePreview && (
                    <div className="self-end">
                      <Image
                        src={msg.imagePreview} alt="Фото"
                        width={200} height={150}
                        className="rounded-xl object-cover max-h-40"
                      />
                    </div>
                  )}

                  {/* Текст */}
                  {msg.content && (
                    <div className={`px-3.5 sm:px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap break-words rounded-xl max-w-full ${
                      msg.role === 'user'
                        ? 'bg-[var(--accent)] text-white rounded-br-sm self-end'
                        : 'bg-[var(--bg-hover)] text-[var(--text-primary)] rounded-bl-sm'
                    }`}>
                      {/* Ссылки — только в ответе Кузьмича (владелец 03.10). Строка источника — в блоке под ответом. */}
                      {msg.role === 'assistant'
                        ? <ChatText text={splitLiveFooter(msg.content).body} />
                        : msg.content}
                    </div>
                  )}
                  {msg.role === 'user' && msg.askedOffline && (
                    <p className="self-end text-xs text-[var(--text-muted)]">{askedOfflineCaption(msg.askedOffline)}</p>
                  )}
                  {msg.role === 'assistant' && (
                    <AnswerSources sources={msg.sources} line={msg.content ? splitLiveFooter(msg.content).footer : null} />
                  )}
                  {msg.role === 'assistant' && msg.content && <SpeakButton text={splitLiveFooter(msg.content).body} />}

                  {/* Карточки туров */}
                  {msg.tours && msg.tours.length > 0 && (
                    <div className="flex flex-col gap-2 w-full">
                      {msg.tours.map(tour => (
                        <TourMiniCard key={tour.id} tour={tour} />
                      ))}
                    </div>
                  )}

                  {/* Форма бронирования */}
                  {msg.bookingForm && (
                    <BookingFormCard
                      data={msg.bookingForm}
                      onConfirmed={(bookingId, tourTitle, accessToken) => onBookingConfirmed(i, bookingId, tourTitle, accessToken)}
                    />
                  )}

                  {/* Подтверждение */}
                  {msg.bookingConfirmed && (
                    <div className="flex flex-col gap-3">
                      <div className="flex items-center gap-2 px-4 py-3 rounded-xl bg-[var(--success)]/10 text-[var(--success)] text-sm">
                        <CheckCircle className="w-4 h-4 shrink-0" />
                        Заявка #{msg.bookingConfirmed.id} создана
                      </div>
                      {/* Ссылка с ключом — та самая «страница бронирования»,
                          на которую зовёт сообщение выше. Без ключа она
                          отвечает 404 (#1889). Почта у этой формы обязательна,
                          поэтому письмо с той же ссылкой тоже ушло. */}
                      <BookingAccessLink
                        bookingId={msg.bookingConfirmed.id}
                        accessToken={msg.bookingConfirmed.accessToken}
                        emailSent
                      />
                    </div>
                  )}
                </div>
              </div>
            ))}

            {loading && (
              <div className="flex sm:gap-3">
                <div className="hidden sm:flex w-7 h-7 rounded-lg bg-[var(--accent)]/10 items-center justify-center shrink-0">
                  <Sparkles className="w-3.5 h-3.5 text-[var(--accent)]" />
                </div>
                <div className="flex flex-col gap-1">
                  <div className="bg-[var(--bg-hover)] rounded-xl rounded-bl-sm px-3.5 sm:px-4 py-3 text-sm text-[var(--text-muted)] flex items-center gap-2">
                    <ThinkingText />
                  </div>
                  <TurnSteps steps={steps} />
                  <StopTurnButton question={asking} onStop={() => abortRef.current?.abort()} />
                </div>
              </div>
            )}
            {!loading && (
              <div className="sm:pl-10">
                <RetryTurnButton messages={messages} onRetry={(q) => void send(q)} />
              </div>
            )}
            {/* С историей разговора — в конце ленты, над полем ввода: прокрутка к
                концу показывает и его (ревью #5047). */}
            {placeBanner && <div className="pt-2">{placeBanner}</div>}
            <div ref={messagesEndRef} data-kuzmich-end />
          </div>
        )}

        {/* Чипы — до первого сообщения, под полем ввода. На телефоне — первые
            четыре, с sm: — все восемь. */}
        {/* Вопрос о месте до первого сообщения — на месте быстрых запросов. */}
        {!hasMessages && placeBanner && (
          <div className="order-4 p-5 flex-1 flex flex-col">{placeBanner}</div>
        )}
        {!hasMessages && !placeCtx && !placePending && (
          <div className="order-4 p-5 flex-1 flex flex-col">
            <p className="text-xs text-[var(--text-muted)] mb-3 text-center">Быстрые запросы:</p>
            <div className="flex flex-wrap justify-center gap-2">
              {CHIPS.map((chip, i) => (
                <button key={chip.text} type="button" onClick={() => send(chip.text)}
                  className={`${i >= 4 ? 'hidden sm:flex' : 'flex'} items-center gap-1.5 text-xs text-[var(--text-secondary)] border border-[var(--border)] rounded-full min-h-[44px] px-4 py-2 hover:border-[var(--accent)] hover:text-[var(--accent)] transition-all`}>
                  <chip.icon size={13} />
                  {chip.text}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Превью фото */}
        {imagePreview && (
          <div className="order-1 px-4 pt-3 flex items-center gap-2">
            <div className="relative">
              <Image src={imagePreview} alt="Фото" width={56} height={56} className="rounded-lg object-cover h-14 w-14" />
              <button type="button" onClick={clearImage} aria-label="Убрать фото"
                className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-[var(--danger)] flex items-center justify-center">
                <X className="w-2.5 h-2.5 text-white" aria-hidden="true" />
              </button>
            </div>
            <div className="min-w-0">
              <p className="text-xs text-[var(--text-muted)]">Фото будет отправлено Кузьмичу</p>
              {imageNote && (
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">{imageNote}</p>
              )}
            </div>
          </div>
        )}

        {/* Ввод. Прилипает к низу экрана, пока листается ответ (тест 21.11,
            390 px: поле уезжало), с отступом под жест «домой» у iPhone. */}
        <div data-kuzmich-input className="sticky bottom-0 z-10 order-2 flex flex-wrap items-center gap-3 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] border-t border-[var(--border)] bg-[var(--bg-card)]">
          {voiceNote && <p role="status" className="basis-full text-xs text-[var(--text-secondary)]">{voiceNote}</p>}
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={onFileChange}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={preparingImage}
            className="w-11 h-11 -ml-2 flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--accent)] hover:bg-[var(--accent)]/10 transition-colors shrink-0 disabled:opacity-50"
            title={preparingImage ? 'Готовим фото...' : 'Отправить фото'}
            aria-label={preparingImage ? 'Готовим фото' : 'Прикрепить фото'}
          >
            {preparingImage ? <Loader2 size={18} className="animate-spin" aria-hidden="true" /> : <Camera size={18} aria-hidden="true" />}
          </button>

          <Sparkles className="hidden sm:block w-5 h-5 text-[var(--accent)] shrink-0" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            value={input}
            onChange={e => setInput(e.target.value)}
            onKeyDown={e => { if (!isImeKeyEvent(e.nativeEvent) && e.key === 'Enter' && !e.shiftKey) sendTyped(input); }}
            placeholder={voice.listening ? 'Говорите…' : imagePreview ? 'Добавьте вопрос или просто отправьте фото...' : 'Спросите про тур, место или погоду…'}
            className="flex-1 min-w-0 bg-transparent text-[var(--text-primary)] placeholder:text-[var(--text-muted)] text-ellipsis text-base sm:text-sm outline-none"
          />
          <ChatVoiceButton
            key={voiceTurn}
            hidden={input.trim() !== ''}
            onState={setVoice}
            onText={(said) => { setInput((was) => (was.trim() ? `${was.trim()} ${said}` : said)); inputRef.current?.focus(); }}
          />
          <button type="button" onClick={() => sendTyped(input)} disabled={!input.trim() && !imageFile}
            aria-label="Отправить"
            className="w-11 h-11 shrink-0 flex items-center justify-center rounded-lg bg-[var(--accent)] text-white disabled:opacity-40 transition-opacity hover:opacity-90">
            <Send size={16} aria-hidden="true" />
          </button>
        </div>
        {waitingApi.waiting.length > 0 && (
          <div className="order-3 px-4 pb-3 flex flex-wrap items-center gap-x-3 gap-y-1" aria-live="polite">
            <p className="text-xs text-[var(--text-muted)]">{waitingStrip(waitingApi.waiting.length)}</p>
            <button type="button" onClick={waitingApi.clear}
              className="min-h-[44px] text-xs text-[var(--ocean)] hover:underline">
              Не отправлять
            </button>
          </div>
        )}
        {queued.length > 0 && (
          <div className="order-3 px-4 pb-3" aria-live="polite">
            <p className="text-xs text-[var(--text-muted)]">
              {queued.length === 1
                ? 'Сообщение уйдёт, когда Кузьмич допишет ответ.'
                : 'Сообщения уйдут одним вопросом, когда Кузьмич допишет ответ.'}
            </p>
            <ul className="mt-1 flex flex-col gap-0.5" aria-label="Ждут отправки">
              {queued.map((q, i) => (
                <li key={i} className="text-xs text-[var(--text-secondary)] break-words">{q}</li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {/* Под чатом — только эта строка (слово владельца 28.11: «под чатом
          оставь только строку "Предпочитаете живое общение? Оставьте
          заявку"»). «Оставить заявку» — только здесь, один раз; Telegram и
          MAX — знаками под заголовком, на главную ведут шапка и нижнее меню.
          Хвост «— менеджер перезвонит в течение часа» снят (#3955): срок
          ответа на заявку код не держит, звонка по расписанию нет. */}
      <p className="text-center text-xs text-[var(--text-muted)] mt-4">
        Предпочитаете живое общение?{' '}
        <Link href="/request" className="text-[var(--ocean)] hover:underline">Оставьте заявку</Link>.
      </p>
    </section>
  );
}
