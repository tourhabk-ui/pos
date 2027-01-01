'use client';

import { parseRequestPrefill } from '@/lib/booking/request-prefill';
import { GUEST_EMAIL_REQUIRED_MESSAGE } from '@/lib/bookings/guest-contact';
import { useEffect, useRef, useState } from 'react';
import { bookingTotal, normalizePriceUnit } from '@/lib/tours/booking-total';
import { useRouter } from 'next/navigation';
import { chipLabel, dateCardLabel } from '@/lib/tours/compact-dates';
import { appendDatesToSpecialRequests, computeMultiDateTotal, formatDatesSummary, pluralRu } from '@/lib/tours/multi-dates';
import { acceptableRequestDate, urlWithDate } from '@/lib/booking/date-param';
import { Calendar, Users, Phone, Mail, User, ChevronRight, AlertCircle, MessageSquare } from 'lucide-react';
import { SubmitButton } from '@/components/ui/SubmitButton';
import { waitDoneBeat } from '@/lib/ui/motion-pref';
import TourDateField, { type DateFieldState } from '@/components/marketplace/TourDateField';
import { useTourDate } from '@/components/tours/TourDateContext';
import { ANY_DATE_LINE, type SeasonWindowView } from '@/lib/tours/request-window';
import { SeatRequestForm } from '@/components/planner/SeatRequestForm';
import { PdConsentCheckbox } from '@/components/legal/PdConsentCheckbox';
import { leadPhone, LEAD_PHONE_INVALID } from '@/lib/leads/lead-phone';
import { funnelBeacon } from '@/lib/funnel/beacon';
import { trackLeadSuccess } from '@/lib/analytics/lead-tracking';
import { agentReferralForBooking } from '@/lib/referral/agent-link';
import { type TourRefundTerms } from '@/lib/payments/tour-refund';
import { cancellationShownText, type CancellationFacts } from '@/lib/tours/cancellation-words';
import { platformAcceptsPayments } from '@/lib/payments/accepting';
import { BOOKING_FORM_MAX_PARTICIPANTS, bookingRequestCeiling } from '@/lib/tours/group-size';
import { TOUR_REQUEST_FORM_TOOL, toolParam } from '@/lib/webmcp/form-attrs';
import { useWebMcpFormSync } from '@/hooks/use-webmcp-form-sync';
import { LeadContactVerify, parseLeadVerify } from '@/components/leads/LeadContactVerify';
import type { LeadVerifyLinks } from '@/lib/leads/contact-verify';
import { goToLeadLogin, hasLeadDraft, takeLeadDraft } from '@/lib/leads/lead-draft';
import { LeadLoginHint } from '@/components/leads/LeadLoginHint';
import { useOptionalAuth } from '@/contexts/AuthContext';
import { TourRequestSent, type TourRequestSentView } from '@/components/marketplace/TourRequestSent';
import { bookingFormToken } from '@/lib/bookings/form-token-client';

interface BookingFormProps {
  tourId: number;
  basePrice: number;
  /** operator_tours.price_unit — за что стоит basePrice (lib/tours/booking-total). */
  priceUnit?: string | null;
  /** Длительность — нужна для «за человека в день». */
  duration?: { multi_day_count: number | null; duration_hours: number | null };
  /**
   * Предел заявки тура. НЕ передаётся со страницы тура (04.12: размер группы в
   * браузер не идёт): тогда счётчик — общий для всех туров потолок
   * `BOOKING_FORM_MAX_PARTICIPANTS`, а настоящий предел тура судит сервер при
   * отправке. Остальные места (модалка оплаты) передают его как прежде.
   */
  maxParticipants?: number;
  /**
   * Группа тура не ограничена (1342): потолок одной заявки остаётся, а под
   * счётчиком участников сказано, как привести группу больше.
   */
  groupSizeUnlimited?: boolean;
  tourTitle?: string;
  /**
   * Дата, уже выбранная снаружи (день в /calendar, «ближайший выезд» на
   * маршруте). Ручной выбор и ?date= она не перетирает — только стартовое
   * значение.
   */
  initialDate?: string | null;
  /** ?guests= с сервера (динамический двойник карточки) — форма приходит в HTML заполненной. */
  initialGuests?: number | null;
  /**
   * Условия отмены тура (1012). Не переданы — строки нет: форма стоит и там,
   * где тура с условиями под рукой нет (модалка). Переданы с NULL — это
   * «не записаны», и строка честно говорит о полном возврате.
   */
  cancellationTerms?: TourRefundTerms | null;
  /**
   * Текст условий и правила безопасности тура (#3487): пока оплату Ведар не
   * принимает и числа условий не записаны, строка говорит словами оператора,
   * а не «оператор не записал» (lib/tours/cancellation-words).
   */
  cancellationFacts?: CancellationFacts | null;
  /**
   * У тура нет расписания, а у оператора есть мессенджер (решает страница
   * тура, 04.10). Тогда первый путь — спросить места: оператор отвечает
   * кнопкой до 2 часов, «Есть места» сразу заводит подтверждённую бронь и
   * открывает оплату. Раньше карточка давала ввести дату вслепую и заводила
   * обычную заявку, которую оператор видел как бронь на неизвестно чью дату.
   * Обычная заявка остаётся одной кнопкой ниже.
   */
  askSeatsFirst?: boolean;
  /**
   * Сезон тура для дат без календаря (#2244, #2245, lib/tours/request-window):
   * дату вне него сервер отвергнет, поэтому форма её и не предлагает.
   */
  seasonWindow?: SeasonWindowView | null;
  /**
   * Записанный сезон тура кончился, следующего в данных нет (#3347,
   * `formSeasonNote`): дата принимается любая, и форма это называет.
   */
  seasonNote?: string | null;
  /**
   * Тур без календаря и без окна сезона — заявка на любую дату, места
   * подтвердит оператор (`acceptsAnyDate`, слово владельца 02.12 «1»). Та же
   * строка, что на карточке каталога.
   */
  anyDate?: boolean;
  /**
   * Даты выбираются в блоке «Ближайшие даты» над формой (страница тура,
   * 05.12): встроенного календаря в форме нет, остаётся строка «Дата не
   * выбрана · Выбрать дату выше» и ручной ввод. Без флага форма как раньше
   * (корзина, кабинет агента).
   */
  datesAbove?: boolean;
  /**
   * У тура нет расписания (страница тура, 31.12): дату называют здесь же, поле
   * ввода стоит сразу, без календаря и без отсылки к блоку дат.
   */
  dateOnRequest?: boolean;
  /**
   * Даты, число мест на которых назвал Ведар, а не оператор (метка 1543,
   * план броней, пункт 0.8): строка сервера (lib/tours/seats-origin) и даты
   * без чисел. Выбрана такая дата — форма говорит это под строкой даты.
   */
  vedarSeats?: { dateNote: string; dates: readonly string[] } | null;
}

/** Неразрывный пробел перед ₽: «52 000 / ₽» на двух строках — аудит 24.09. */
function formatPrice(p: number): string {
  return new Intl.NumberFormat('ru-RU').format(p) + '\u00a0₽';
}

/** Поля формы, которые умеет назвать ответ сервера (`field` из Zod) или своя проверка. */
type FormField = 'booking_date' | 'participants_count' | 'tourist_name' | 'tourist_phone' | 'tourist_email' | 'special_requests' | 'pd_consent';
const FORM_FIELDS: readonly FormField[] = ['booking_date', 'participants_count', 'tourist_name', 'tourist_phone', 'tourist_email', 'special_requests', 'pd_consent'];
function asFormField(v: unknown): FormField | null {
  return typeof v === 'string' && (FORM_FIELDS as readonly string[]).includes(v) ? (v as FormField) : null;
}

/**
 * Отказ формы. `kind` различает «вы ввели не то» (проверка поля) и «отправка
 * не удалась» (сеть, сервер, лимит частоты): совет подождать и повторить
 * уместен только во втором случае — раньше он висел под кнопкой всегда.
 */
interface FormError {
  message: string;
  field: FormField | null;
  kind: 'validation' | 'send';
  /**
   * Отказ «дату в календаре закрыл Ведар, а не оператор» (код
   * DATE_CLOSED_BY_PLATFORM): под словами отказа — кнопка «Спросить
   * оператора». Живёт в самом отказе: любая правка формы снимает отказ, а с
   * ним и кнопку — вопрос не уйдёт про дату, которой на экране уже нет.
   */
  askOperator?: boolean;
}

/** Код отказа брони, при котором форма предлагает спросить оператора (lib/bookings/reserve). */
const DATE_CLOSED_BY_PLATFORM = 'DATE_CLOSED_BY_PLATFORM';

/** Вопрос оператору отправлен: слова сервера и ссылки на страницу заявки и MAX (могут не выдаться). */
interface AskedState { message: string; page: string | null; maxLink: string | null; verify: LeadVerifyLinks | null }

/** Поля заявки, которые агент WebMCP может заполнить: по `name`, без галочки согласия. */
const WEBMCP_FIELDS = ['participants_count', 'tourist_name', 'tourist_phone', 'tourist_email', 'special_requests'] as const;

export default function BookingFormClient({ tourId, basePrice, maxParticipants, groupSizeUnlimited = false, tourTitle, priceUnit, duration, initialDate, initialGuests, cancellationTerms, cancellationFacts, askSeatsFirst = false, seasonWindow = null, seasonNote = null, anyDate = false, datesAbove = false, dateOnRequest = false, vedarSeats = null }: BookingFormProps) {
  const router = useRouter();
  // Гость отправляет короткую заявку (30.12): имя, телефон, дата по желанию —
  // без входа и почты, контакт подтверждается после отправки
  // (/api/leads/tour-request). Вошедший — бронь, как прежде. Нет провайдера
  // входа вовсе — о человеке не известно ничего, форма прежняя.
  const auth = useOptionalAuth();
  const guest = auth !== undefined && !auth.user;
  const [guestSent, setGuestSent] = useState<TourRequestSentView | null>(null);
  // Сколько человек принимает заявка: у тура с пределом — его предел, у тура
  // без предела — потолок одной заявки (lib/tours/group-size, #3487).
  const tourFree = maxParticipants === undefined;
  const formCeiling = tourFree
    ? BOOKING_FORM_MAX_PARTICIPANTS
    : bookingRequestCeiling(maxParticipants, groupSizeUnlimited) ?? BOOKING_FORM_MAX_PARTICIPANTS;
  const [plainBooking, setPlainBooking] = useState(!askSeatsFirst || Boolean(initialDate || initialGuests));
  const [seatsOpen, setSeatsOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  // Сервер записал заявку: кнопка показывает галочку до перехода на страницу брони.
  const [sentOk, setSentOk] = useState(false);
  const [error, setError] = useState<FormError | null>(null);
  // Вопрос оператору о дате, закрытой Ведаром (этап 6б): идёт отправка / отправлен.
  const [asking, setAsking] = useState(false);
  const [asked, setAsked] = useState<AskedState | null>(null);
  const [phoneLeft, setPhoneLeft] = useState(false);
  const errorRef = useRef<HTMLDivElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  // Сообщение об ошибке обязано оказаться на экране: кнопка внизу длинной
  // формы, над ней липкая панель, и отказ, выведенный вне видимой зоны,
  // для человека не существует. `center` оставляет его выше нижней панели.
  useEffect(() => {
    const el = errorRef.current;
    if (!error || !el || typeof el.scrollIntoView !== 'function') return;
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [error]);
  // Предвыбор даты из ?date= (день плана, «Мой план 2.0» B-3): клик
  // «забронировать» из дня плана не должен заставлять вводить дату, которую
  // план уже знает. Читаем на клиенте через window.location — серверный
  // searchParams выбил бы карточку тура из ISR-кэша. Мусор отбрасывается,
  // уже введённую руками дату не перетираем.
  // 01.11: плюс ?guests= (people/participants/adults) — готовая форма для
  // браузерного ИИ-агента без MCP (lib/booking/request-prefill.ts). Если
  // адрес что-то предзаполнил, показываем сразу форму заявки (а не шаг
  // «спросить места») и прокручиваем к ней.
  useEffect(() => {
    try {
      const pre = parseRequestPrefill(window.location.search, formCeiling);
      // Дата из адреса принимается, только если она настоящая, не прошла и
      // лежит в сезоне тура; иначе молча отбрасывается и снимается с адреса.
      if (pre.date && !acceptableRequestDate(pre.date, { season: seasonWindow })) {
        delete pre.date;
        if (shared) window.history.replaceState(null, '', urlWithDate(window.location.href, ''));
      }
      if (pre.date) {
        const d = pre.date;
        setFormData(prev => (prev.booking_date ? prev : { ...prev, booking_date: d }));
      }
      if (pre.guests) {
        const g = String(pre.guests);
        setFormData(prev => (prev.participants_count !== '1' ? prev : { ...prev, participants_count: g }));
      }
      if (pre.date || pre.guests) {
        setPlainBooking(true);
        // К форме ведёт только явная ссылка с якорем #booking. Дата, которую
        // страница сама записала в адрес, при обновлении к форме не уводит.
        const el = document.getElementById('booking');
        if (window.location.hash === '#booking' && el && typeof el.scrollIntoView === 'function') setTimeout(() => el.scrollIntoView({ block: 'start' }), 50);
      }
    } catch { /* предвыбор необязателен */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Маяк воронки: первое касание формы — событие booking_start, один раз за
  // жизнь компонента (сервер дополнительно дедупит час на посетителя).
  const [funnelStarted, setFunnelStarted] = useState(false);
  const markFunnelStart = () => {
    if (funnelStarted) return;
    setFunnelStarted(true);
    funnelBeacon('booking_start', String(tourId));
  };
  const [formData, setFormData] = useState({
    tourist_name: '',
    tourist_email: '',
    tourist_phone: '',
    participants_count: initialGuests && initialGuests > 0 ? String(Math.min(initialGuests, formCeiling)) : '1',
    booking_date: acceptableRequestDate(initialDate, { season: seasonWindow }) ? initialDate! : '',
    special_requests: '',
  });
  /**
   * Согласие на обработку ПД. Заведено 14.09: замер показал, что
   * PdConsentCheckbox стоит на ДЕВЯТИ поверхностях платформы и не стоит ровно
   * на этой — при том, что здесь собирают имя, телефон и почту гостя. Гостевая
   * бронь — единственный путь, которым платформа берёт ПД человека без
   * аккаунта, и права на это у неё не было записано нигде.
   */
  const [pdConsent, setPdConsent] = useState(false);
  // Вернулись со входа — поля формы на месте (lib/leads/lead-draft).
  useEffect(() => {
    // Окно «Спросить места» закрыто при загрузке: открываем, поля вернёт оно само.
    if (hasLeadDraft(`seat:${tourId}`)) setSeatsOpen(true);
    const d = takeLeadDraft('tour-booking');
    if (!d) return;
    // Человек заполнял обычную заявку — показываем её, а не шаг «Спросить места».
    setPlainBooking(true);
    setFormData((prev) => {
      const next = { ...prev };
      for (const k of Object.keys(prev) as (keyof typeof prev)[]) if (typeof d[k] === 'string' && d[k]) next[k] = d[k];
      return next;
    });
  }, []);
  // Что сейчас с полем даты (#3990): пока календарь грузит даты, подпись у
  // выключенной кнопки говорит «загружаем», а не «выберите в календаре выше» —
  // календаря на экране ещё нет. После сбоя или при ручном вводе дата
  // указывается в поле, а не в календаре.
  const [dateFieldState, setDateFieldState] = useState<DateFieldState>('loading');

  const participants = parseInt(formData.participants_count) || 1;
  const unit = normalizePriceUnit(priceUnit);
  const shared = useTourDate();
  const sharedDates = shared?.dates ?? [];
  const activeDates = sharedDates.length > 0 ? sharedDates : (formData.booking_date ? [formData.booking_date] : []);

  /**
   * Цена на ВЫБРАННУЮ дату — с правилами оператора (27.09).
   *
   * Без даты правил не существует: `last_minute` и сезон считаются ОТ ДАТЫ, и
   * до её выбора показывается цена оператора — она же и запишется, если правил
   * нет. Считает сервер (`GET /api/tours/[id]/price`, то же правило
   * `lib/tours/honest-price`, которым считает бронь): цену от клиента
   * `reserveBooking` не принимает и не примет.
   *
   * `status` — три исхода (§4.0). `checked` — сверено с датой; `base` — даты
   * ещё нет; `unchecked` — сверить не удалось, и об этом сказано вслух. Молча
   * показать базовую цену вместо непроверенной нельзя: у правила бывает
   * НАДБАВКА (высокий сезон, заполненная дата), и тогда человек увидел бы
   * сумму меньше той, что придёт в заявке.
   */
  const [priced, setPriced] = useState<{
    status: 'base' | 'checked' | 'unchecked';
    total: number;
    baseTotal: number;
    label: string | null;
  }>({ status: 'base', total: 0, baseTotal: 0, label: null });

  const chosenDate = formData.booking_date;
  useEffect(() => {
    if (!chosenDate) {
      setPriced({ status: 'base', total: 0, baseTotal: 0, label: null });
      return;
    }
    const ctrl = new AbortController();
    (async () => {
      try {
        const res = await fetch(
          `/api/tours/${tourId}/price?date=${encodeURIComponent(chosenDate)}&guests=${participants}`,
          { signal: ctrl.signal },
        );
        const data = await res.json() as {
          success?: boolean; total?: number; baseTotal?: number; label?: string | null;
        };
        if (!res.ok || data.success !== true || typeof data.total !== 'number') {
          setPriced({ status: 'unchecked', total: 0, baseTotal: 0, label: null });
          return;
        }
        setPriced({
          status: 'checked',
          total: data.total,
          baseTotal: typeof data.baseTotal === 'number' ? data.baseTotal : data.total,
          label: data.label ?? null,
        });
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setPriced({ status: 'unchecked', total: 0, baseTotal: 0, label: null });
      }
    })();
    return () => ctrl.abort();
  }, [tourId, chosenDate, participants]);

  // Та же функция, что считает сумму заявки на сервере (reserve.ts): сумма
  // на экране и в заявке совпадают, и тур «за группу» не множится на людей.
  // При мультивыборе «за чел./день» (слово владельца 25.12) суммирует выбранные дни.
  const basePriceTotal = bookingTotal({ basePrice, priceUnit, participants, duration });
  const singleStruckTotal = priced.status === 'checked' && priced.baseTotal > priced.total ? priced.baseTotal : null;
  const multiCalc = computeMultiDateTotal({
    basePrice,
    priceUnit,
    participants,
    duration,
    selectedDatesCount: activeDates.length,
    priced,
  });
  const days = multiCalc.effectiveDays;
  const totalPrice = activeDates.length >= 2 && unit === 'per_day_per_person'
    ? multiCalc.total
    : (priced.status === 'checked' ? priced.total : basePriceTotal);
  const struckTotal = activeDates.length >= 2 && unit === 'per_day_per_person'
    ? multiCalc.struckTotal
    : singleStruckTotal;

  // Человек начал править — прежний отказ больше не про то, что на экране.
  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
    const { name, value } = e.target;
    setFormData(prev => ({ ...prev, [name]: value }));
    setError(null);
  };
  // WebMCP (lib/webmcp/form-attrs): агент в браузере заполняет поля, но не
  // отправляет форму. Что он вписал, перечитывается в состояние.
  useWebMcpFormSync(formRef, WEBMCP_FIELDS, (values) => {
    setFormData(prev => ({ ...prev, ...values }));
    setError(null);
  });
  const setDate = (date: string) => {
    setFormData(prev => ({ ...prev, booking_date: date }));
    setError(null);
    // «Вопрос отправлен» — про прежнюю дату: с новой датой его на экране нет.
    setAsked(null);
  };
  // Блок «Ближайшие даты» над формой (TourDateContext): выбор там попадает в
  // поле даты, а ручной ввод здесь — обратно в подсветку чипов. Провайдера
  // нет (корзина, кабинет агента) — ничего не меняется.
  const sharedNonce = shared?.nonce ?? 0;
  const sharedDate = shared?.date ?? '';
  const reportShared = shared?.report;
  const seenNonce = useRef(sharedNonce);
  useEffect(() => {
    if (sharedNonce === seenNonce.current) return;
    seenNonce.current = sharedNonce;
    setPlainBooking(true);
    setDate(sharedDate);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sharedNonce]);
  useEffect(() => { reportShared?.(formData.booking_date); }, [reportShared, formData.booking_date]);
  // Дата — в адрес страницы тура (`?date=`), чтобы обновление не теряло выбор.
  // Только на странице тура (есть общее состояние дат): корзина и кабинет
  // агента адрес не трогают. В адрес идёт одна дата, число людей — никогда.
  const urlSynced = useRef(false);
  useEffect(() => {
    if (!reportShared) return;
    if (!urlSynced.current) { urlSynced.current = true; if (!formData.booking_date) return; }
    try {
      const cur = new URL(window.location.href).searchParams.get('date') ?? '';
      if (cur === formData.booking_date) return;
      window.history.replaceState(null, '', urlWithDate(window.location.href, formData.booking_date));
    } catch { /* адрес — удобство, не условие заявки */ }
  }, [reportShared, formData.booking_date]);
  const setConsent = (v: boolean) => {
    setPdConsent(v);
    setError(null);
  };
  /** Подсветка поля, которое назвал отказ: рамка --danger и aria-invalid. */
  const invalid = (f: FormField) => error?.field === f;
  const invalidProps = (f: FormField) => invalid(f)
    ? { 'aria-invalid': true as const, 'aria-describedby': 'booking-error', style: { borderColor: 'var(--danger)' } }
    : {};

  // Номер с ошибкой виден сразу под полем, как только из него вышли, а не после
  // кнопки внизу формы; исчезает, как только номер стал верным.
  const phoneBad = (phoneLeft && formData.tourist_phone.trim() !== '' && !leadPhone(formData.tourist_phone)) || invalid('tourist_phone');

  /** Короткая заявка гостя: согласие и телефон проверены, дата может быть пустой. */
  const sendGuestRequest = async (phone: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/leads/tour-request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tour_id: Number(tourId),
          booking_date: formData.booking_date || null,
          participants_count: participants,
          tourist_name: formData.tourist_name,
          tourist_phone: phone,
          special_requests: appendDatesToSpecialRequests(formData.special_requests, activeDates, priceUnit) || undefined,
          pd_consent: pdConsent,
        }),
      });
      // Предел адреса или повтор одного текста (lib/leads/lead-session) — вход, введённое на месте.
      if (res.status === 401) { goToLeadLogin('tour-booking', { ...formData }); return; }
      const data = await res.json().catch(() => null) as { success?: unknown; error?: unknown; field?: unknown; data?: { message?: unknown; page?: unknown; verify?: unknown } } | null;
      if (!res.ok || data?.success !== true) {
        const raw = typeof data?.error === 'string' ? data.error : '';
        const field = asFormField(data?.field);
        setError({
          message: /[А-Яа-яЁё]/.test(raw) ? raw : 'Не удалось отправить заявку. Попробуйте ещё раз.',
          field, kind: field ? 'validation' : 'send',
        });
        return;
      }
      trackLeadSuccess('booking_form', tourId);
      setGuestSent({
        message: typeof data.data?.message === 'string' ? data.data.message : 'Заявка записана. Это не бронь: места не закреплены.',
        page: typeof data.data?.page === 'string' ? data.data.page : null,
        verify: parseLeadVerify(data.data),
      });
    } catch (err) {
      console.error('[BookingForm] короткая заявка не отправлена', err);
      setError({ message: 'Не удалось отправить заявку. Проверьте связь и попробуйте ещё раз.', field: null, kind: 'send' });
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.booking_date && !guest) {
      setError({ message: 'Выберите дату заезда', field: 'booking_date', kind: 'validation' });
      return;
    }
    // Согласие проверяется и здесь, а не только выключенной кнопкой: гейт,
    // держащийся одним `disabled`, переживает ровно до первой правки вёрстки.
    if (!pdConsent) {
      setError({ message: 'Нужно согласие на обработку данных, чтобы мы могли связаться с вами', field: 'pd_consent', kind: 'validation' });
      return;
    }
    /**
     * Телефон приводится к единому виду ПЕРЕД отправкой — иначе оператор
     * получает «8 900...», «+7(900)...» и «9001234567» как три разных номера,
     * а сервер их не различает: там `min(10)` по длине строки.
     *
     * Хелпер существующий (lib/mcp/normalize-phone): мягкая проверка, не
     * строго-РФ — турист бывает иностранным, — и мусор даёт null, а не
     * выдуманный номер. Четвёртую нормализацию заводить нельзя: в репозитории
     * их уже три, и одна из них обслуживает телефоны спасения.
     */
    if (!guest && !formData.tourist_email.trim()) {
      setError({ message: GUEST_EMAIL_REQUIRED_MESSAGE, field: 'tourist_email', kind: 'validation' });
      return;
    }
    const phone = leadPhone(formData.tourist_phone);
    if (!phone) {
      setPhoneLeft(true);
      setError({ message: LEAD_PHONE_INVALID, field: 'tourist_phone', kind: 'validation' });
      return;
    }
    if (guest) { await sendGuestRequest(phone); return; }
    setLoading(true);
    setError(null);
    // Поле, которое назвал сервер, — чтобы подсветить именно его.
    let serverField: FormField | null = null;
    // Код отказа: дату закрыл Ведар — под отказом будет «Спросить оператора».
    let serverCode = '';

    // Код агентской ссылки: сперва адресная строка, потом память (30 дней,
    // ReferralCapture). До 26.09 эта форма — главная дверь брони — кода не
    // слала вовсе, и продажа по ссылке агента терялась всякий раз, когда
    // турист бронировал с карточки тура (issue #1978, пакет A кабинета агента).
    const referralCode = agentReferralForBooking(window.location.search, Date.now()) ?? undefined;

    try {
      const formToken = await bookingFormToken(Number(tourId));
      const res = await fetch('/api/hub/bookings/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Vedar-Client': 'tour-form' },
        body: JSON.stringify({
          // id тура приходит из базы строкой (bigint); сервер тоже приводит,
          // но форма обязана слать число сама (issue #1769).
          tour_id: Number(tourId),
          ...formData,
          special_requests: appendDatesToSpecialRequests(formData.special_requests, activeDates, priceUnit),
          form_token: formToken,
          tourist_phone: phone,
          // Почта необязательна (решение владельца 24.09): пустую строку не
          // шлём вовсе — сервер ждёт `email().optional()`, и '' он отверг бы
          // как «неверный формат».
          tourist_email: formData.tourist_email.trim() || undefined,
          participants_count: participants,
          // СОСТОЯНИЕ галочки, а не литерал `true`. Девять соседних форм шлют
          // литерал, и это работает лишь пока кнопка выключена: снимут
          // `disabled` — согласие уедет без галочки, а сервер не отличит,
          // потому что проверяет, ЧТО пришло, а не что человек нажимал.
          pd_consent: pdConsent,
          referral_code: referralCode,
        }),
      });

      // Бронь — только после входа (слово владельца 14.12): введённое — в
      // черновик вкладки, на экран входа и обратно сюда.
      if (res.status === 401) { goToLeadLogin('tour-booking', { ...formData }); return; }
      const data: unknown = await res.json();
      if (!res.ok) {
        const raw = typeof data === 'object' && data !== null && 'error' in data
          ? String((data as Record<string, unknown>).error)
          : '';
        // Туристу — только русский текст. Служебные сообщения валидатора
        // (английские) заменяем на понятное, а причину оставляем консоли.
        const said = /[А-Яа-яЁё]/.test(raw) ? raw : 'Не удалось отправить заявку. Проверьте поля и попробуйте ещё раз.';
        // Сервер прямо сказал «не записана» (`created: false`, #2968) — так и
        // пишем первым словом: человек и агент-браузер читают исход, а не
        // гадают по тексту отказа, есть ли заявка.
        const notCreated = typeof data === 'object' && data !== null && (data as Record<string, unknown>).created === false;
        const msg = notCreated && !/^Заявка не создана/.test(said) ? `Заявка не создана: ${said}` : said;
        if (!/[А-Яа-яЁё]/.test(raw)) console.error('[BookingForm] отказ сервера', res.status, raw);
        serverField = typeof data === 'object' && data !== null && 'field' in data
          ? asFormField((data as Record<string, unknown>).field)
          : null;
        serverCode = typeof data === 'object' && data !== null && typeof (data as Record<string, unknown>).code === 'string'
          ? String((data as Record<string, unknown>).code)
          : '';
        throw new Error(msg);
      }

      const id = typeof data === 'object' && data !== null && 'booking_id' in data
        ? (data as Record<string, unknown>).booking_id
        : null;
      if (!id) throw new Error('Заявка создана, но ID не получен. Проверьте раздел «Заявки».');
      // Ключ брони приходит один раз и живёт только в этой ссылке: номер
      // брони подтверждения больше не открывает (миграция 943).
      const token = typeof data === 'object' && data !== null && 'access_token' in data
        ? String((data as Record<string, unknown>).access_token)
        : '';
      setSentOk(true);
      trackLeadSuccess('booking_form', tourId);
      await waitDoneBeat();
      router.push(`/booking-success/${id}?t=${encodeURIComponent(token)}`);
    } catch (err) {
      // Отказ не глушится (§4.0): сообщение — человеку, причина сети — в консоль.
      const ours = err instanceof Error && /[А-Яа-яЁё]/.test(err.message);
      if (!ours) console.error('[BookingForm] отправка не удалась', err);
      const message = ours
        ? (err as Error).message
        : 'Не удалось отправить заявку. Проверьте связь и попробуйте ещё раз.';
      // Поле назвал сервер — это отказ по вводу, повтор тут не поможет.
      // Дату закрыл Ведар — повтор тоже не поможет: это отказ по существу, и
      // под ним предлагается спросить оператора.
      const askOperator = serverCode === DATE_CLOSED_BY_PLATFORM;
      setError({ message, field: serverField, kind: serverField || askOperator ? 'validation' : 'send', askOperator });
    } finally {
      setLoading(false);
    }
  };

  /**
   * Вопрос оператору: ходит ли он в дату, которую в календаре закрыл Ведар.
   * Уходит заявкой (не бронью) с теми же именем, телефоном и согласием, что
   * человек уже ввёл для брони; что дата закрыта Ведаром, проверяет сервер.
   */
  const askOperatorAboutDate = async () => {
    if (asking || !pdConsent || !formData.booking_date) return;
    const phone = leadPhone(formData.tourist_phone);
    if (!phone) {
      setPhoneLeft(true);
      setError({ message: LEAD_PHONE_INVALID, field: 'tourist_phone', kind: 'validation' });
      return;
    }
    setAsking(true);
    try {
      const res = await fetch('/api/leads/tour-date-question', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tour_id: Number(tourId),
          date: formData.booking_date,
          participants,
          name: formData.tourist_name,
          phone,
          comment: formData.special_requests.trim() || undefined,
          // Состояние той же галочки, что у брони: адресат тот же — оператор тура.
          pd_consent: pdConsent,
        }),
      });
      if (res.status === 401) { goToLeadLogin('tour-booking', { ...formData }); return; }
      const data = await res.json().catch(() => null) as { success?: unknown; error?: unknown; data?: { message?: unknown; page?: unknown; max_link?: unknown; verify?: unknown } } | null;
      if (!res.ok || data?.success !== true) {
        const raw = typeof data?.error === 'string' ? data.error : '';
        const said = /[А-Яа-яЁё]/.test(raw) ? raw : 'Не удалось отправить вопрос. Попробуйте позже или свяжитесь с оператором напрямую.';
        // 409 — дату Ведар не закрывал (или её уже открыли): спрашивать этой дверью нечего.
        setError({ message: said, field: null, kind: res.status === 409 ? 'validation' : 'send', askOperator: res.status !== 409 && res.status !== 404 });
        return;
      }
      const str = (v: unknown) => (typeof v === 'string' && v ? v : null);
      setError(null);
      setAsked({
        message: str(data.data?.message) ?? 'Вопрос отправлен оператору. Это не бронь — места не закреплены.',
        page: str(data.data?.page),
        maxLink: str(data.data?.max_link),
        // Подтверждение контакта (1551): до него оператор вопроса не получит.
        verify: parseLeadVerify(data.data),
      });
    } catch (err) {
      console.error('[BookingForm] вопрос оператору не отправлен', err);
      setError({ message: 'Не удалось отправить вопрос. Проверьте связь и попробуйте ещё раз.', field: null, kind: 'send', askOperator: true });
    } finally {
      setAsking(false);
    }
  };

  // Без даты не отправить только бронь; гостю дату согласует оператор.
  const needsDate = !guest && !formData.booking_date;
  const maxOpts = formCeiling;
  // Подсказка о большой группе связана со счётчиком: скринридер читает её при
  // фокусе на нём, а не только при чтении страницы подряд. Отказ по полю
  // добавляет свой id, а не заменяет подсказку.
  const participantsHintId = (groupSizeUnlimited || tourFree) && maxOpts > 0 ? 'booking-participants-more' : null;
  const participantsDescribedBy = [participantsHintId, invalid('participants_count') ? 'booking-error' : null]
    .filter((id): id is string => id !== null).join(' ') || undefined;

  if (guestSent) return <TourRequestSent sent={guestSent} tourTitle={tourTitle} />;

  // Запрос мест держит место и требует входа: гостю сразу короткая заявка.
  if (!plainBooking && !guest) {
    return (
      <div className="space-y-4">
        <div>
          <h2 className="ds-h2 mb-0.5">Спросить свободные места</h2>
          {tourTitle && <p className="text-sm text-[var(--text-secondary)]">{tourTitle}</p>}
        </div>
        <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
          У этого тура нет расписания: оператор собирает группы под запрос. Назовите дату и число людей —
          оператор ответит в мессенджер в течение 2 часов. Если места есть, заявка сразу станет подтверждённой,
          {platformAcceptsPayments()
            ? 'и по ссылке из ответа её можно будет оплатить.'
            : 'а оплату вы внесёте оператору напрямую — Ведар платежи не принимает.'}
        </p>
        {seasonWindow && (
          <p className="text-sm text-[var(--text-primary)] leading-relaxed">
            Предварительная бронь только по сезону: {seasonWindow.label}.
          </p>
        )}
        {anyDate && (
          <p data-any-date className="text-sm text-[var(--text-primary)] leading-relaxed">{ANY_DATE_LINE}.</p>
        )}
        {seasonNote && (
          <p data-season-note className="text-sm text-[var(--text-primary)] leading-relaxed border-l-2 border-[var(--warning)] pl-3">
            {seasonNote}
          </p>
        )}
        <button type="button" className="ds-btn ds-btn-primary w-full" onClick={() => { markFunnelStart(); setSeatsOpen(true); }}>
          Спросить места у оператора
        </button>
        <button type="button" className="inline-flex items-center min-h-[44px] text-sm text-[var(--ocean)] hover:underline" onClick={() => setPlainBooking(true)}>
          Оставить обычную заявку
        </button>
        {seatsOpen && (
          <SeatRequestForm
            tour={{ id: String(tourId), title: tourTitle ?? 'Тур' }}
            defaultDate={initialDate && /^\d{4}-\d{2}-\d{2}$/.test(initialDate) ? initialDate : ''}
            defaultParticipants={1}
            maxParticipants={maxParticipants}
            groupSizeUnlimited={groupSizeUnlimited}
            seasonWindow={seasonWindow}
            onClose={() => setSeatsOpen(false)}
            source="tour_card"
          />
        )}
      </div>
    );
  }

  return (
    // Без ds-card: форма стоит внутри карточки aside (_TourDetailClient), и
    // вторая рамка с p-6 съедала 48px ширины — итог рвался на «52 000 / ₽»,
    // кнопка на две строки, ячейки календаря 32px (аудит 24.09, П2).
    <form ref={formRef} onSubmit={handleSubmit} onFocusCapture={markFunnelStart} className="space-y-5" {...TOUR_REQUEST_FORM_TOOL}>
      <div>
        <h2 className="ds-h2 mb-0.5">Оставить заявку на тур</h2>
        {tourTitle && <p className="text-sm text-[var(--text-secondary)]">{tourTitle}</p>}
      </div>

      {/* Дата — первое поле */}
      <div>
        <label htmlFor="booking-date" className="ds-label flex items-center gap-1.5 mb-1.5">
          <Calendar className="w-3.5 h-3.5" />
          {guest ? 'Дата заезда — можно не выбирать' : 'Дата заезда *'}
        </label>
        {/* Дата из ?date= — в серверном HTML. Календарь TourDateField
            появляется только после JS; агент без JS (curl) видит значение
            здесь (01.11, PR после #2908). */}
        <input type="hidden" id="booking-date-value" name="booking_date_value" value={formData.booking_date} data-testid="booking-date-value" />
        {activeDates.length === 1 && formData.booking_date && (
          <p className="mb-1 flex flex-wrap items-center gap-x-2 text-sm text-gray-700" data-booking-date={formData.booking_date}>
            <span>Выбрана дата: <time dateTime={formData.booking_date} className="font-semibold text-[var(--text-primary)]">{dateCardLabel(formData.booking_date) || formData.booking_date}</time></span>
            {shared && !dateOnRequest && <button type="button" data-edit-date onClick={() => shared.edit()} className="min-h-[44px] px-1 text-sm font-semibold text-[var(--ocean)] hover:underline">Изменить</button>}
          </p>
        )}
        {activeDates.length > 1 && (
          <div className="mb-2 space-y-1.5" data-booking-date={formData.booking_date} data-booking-dates={activeDates.join(',')}>
            <p className="flex flex-wrap items-center gap-x-2 text-sm text-gray-700">
              <span>Выбраны даты: <span className="font-semibold text-[var(--text-primary)]">{formatDatesSummary(activeDates, undefined, unit === 'per_day_per_person')}</span></span>
              {shared && <button type="button" data-edit-date onClick={() => shared.edit()} className="min-h-[44px] px-1 text-sm font-semibold text-[var(--ocean)] hover:underline">Изменить</button>}
            </p>
            {shared && (
              <div className="flex flex-wrap gap-1.5" data-testid="booking-selected-dates">
                {activeDates.map((iso) => (
                  <button
                    key={iso}
                    type="button"
                    onClick={() => shared.toggle(iso)}
                    aria-label={`Убрать дату ${chipLabel(iso).long}`}
                    className="inline-flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--bg-card)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] cursor-pointer"
                  >
                    <span>{chipLabel(iso).short}</span>
                    <span aria-hidden="true">×</span>
                  </button>
                ))}
              </div>
            )}
            <p className="text-xs text-[var(--text-secondary)]" data-testid="booking-multi-dates-note">
              {unit === 'per_day_per_person'
                ? `Цена «за чел./день» — итог рассчитан за ${activeDates.length} ${pluralRu(activeDates.length, 'день', 'дня', 'дней')}.`
                : `Оператор подтвердит одну подходящую дату из ${activeDates.length} в ответ на заявку.`}
            </p>
          </div>
        )}
        <TourDateField
          tourId={tourId}
          tourTitle={tourTitle}
          value={formData.booking_date}
          onChange={setDate}
          inputId="booking-date"
          required={!guest}
          invalid={invalid('booking_date')}
          seasonWindow={seasonWindow}
          onCalendarState={setDateFieldState}
          calendar={!datesAbove}
          inputOnly={dateOnRequest}
        />
        {dateOnRequest && seasonWindow && (
          <p data-season-window className="mt-2 text-sm text-[var(--text-primary)] leading-relaxed">Заявки принимаются только на {seasonWindow.label}.</p>
        )}
        {vedarSeats && activeDates.some((d) => vedarSeats.dates.includes(d)) && (
          <p data-vedar-seats-date className="mt-2 text-sm text-[var(--text-primary)] leading-relaxed">{vedarSeats.dateNote}</p>
        )}
        {anyDate && (
          <p data-any-date className="mt-2 text-sm text-[var(--text-primary)] leading-relaxed">{ANY_DATE_LINE}.</p>
        )}
        {seasonNote && (
          <p data-season-note className="mt-2 text-sm text-[var(--text-primary)] leading-relaxed border-l-2 border-[var(--warning)] pl-3">
            {seasonNote}
          </p>
        )}
      </div>

      {/* Участники */}
      <div>
        <label htmlFor="booking-participants" className="ds-label flex items-center gap-1.5 mb-1.5">
          <Users className="w-3.5 h-3.5" />
          Количество участников *
        </label>
        <select
          id="booking-participants"
          name="participants_count"
          {...toolParam('Сколько человек едет')}
          value={formData.participants_count}
          onChange={handleChange}
          className="ds-input w-full"
          {...invalidProps('participants_count')}
          aria-describedby={participantsDescribedBy}
        >
          {Array.from({ length: maxOpts }, (_, i) => i + 1).map(n => (
            <option key={n} value={n}>{n} {n === 1 ? 'человек' : n < 5 ? 'человека' : 'человек'}</option>
          ))}
        </select>
        {participantsHintId && (
          <p id={participantsHintId} className="mt-1.5 text-xs leading-relaxed text-[var(--text-secondary)]">
            {tourFree
              ? 'Нужно больше мест, чем в списке, — напишите об этом в пожеланиях, оператор ответит.'
              : `Группа не ограничена. Больше ${maxOpts} человек — напишите в пожеланиях, оператор соберёт группу.`}
          </p>
        )}
      </div>

      {/* Итог — над контактами (аудит бронирования 05.12): человек видит, чем
          кончится заявка, до того как вводит имя и телефон. Сумма считается
          той же функцией, что и на сервере, и не кэшируется. Сумма целиком
          одной строкой: в строку с кнопкой она не помещалась и рвалась. */}
      <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-hover)] p-3" data-testid="booking-total" aria-live="polite">
        <p className="ds-label mb-1">Итого</p>
        <p className="text-sm text-[var(--text-secondary)]">
          {unit === 'per_tour'
            ? `${formatPrice(basePrice)} за группу · ${participants} чел.`
            : unit === 'per_day_per_person' && days > 1
            ? `${formatPrice(basePrice)} × ${participants} чел. × ${days} дн.`
            : `${formatPrice(basePrice)} × ${participants} чел.`}
        </p>
        {/* `whitespace-nowrap` на строке целиком: «52 000 ₽» не может
            порваться на «52 000 / ₽» (сторож booking-form-p2). `flex-wrap`
            при этом оставлен — сами суммы могут разойтись по строкам на
            узком экране, а числа внутри них нет. */}
        <p className="flex flex-wrap items-baseline gap-2 whitespace-nowrap">
          {/* Прежняя сумма зачёркнутой — иначе скидка это просто другое
              число, и человек не поймёт, почему оно не как в каталоге.
              `--text-secondary`, не `--text-muted`: muted в этой форме
              запрещён, он для плейсхолдеров (сторож booking-form-p2). */}
          {struckTotal !== null && (
            <span className="text-base text-[var(--text-secondary)] line-through">
              {formatPrice(struckTotal)}
            </span>
          )}
          <span className="text-2xl font-bold text-[var(--text-primary)]">
            {formatPrice(totalPrice)}
          </span>
        </p>
        {/* Скидка называется словами: «−15%, последние места». */}
        {priced.status === 'checked' && priced.label && (
          <p className="mt-0.5 text-sm font-medium text-[var(--success)]">{priced.label}</p>
        )}
        {/* Третий исход: цену на дату сверить не удалось. Молчать нельзя —
            у правила бывает надбавка, и тогда показанное было бы МЕНЬШЕ
            того, что придёт в заявке. */}
        {priced.status === 'unchecked' && (
          <p className="mt-0.5 text-sm text-[var(--warning)]">
            Цену на эту дату сверить не удалось — итог подтвердит оператор в заявке.
          </p>
        )}
      </div>

      {/* Контакты */}
      <div className="grid grid-cols-1 gap-4">
        <div>
          <label htmlFor="booking-name" className="ds-label flex items-center gap-1.5 mb-1.5">
            <User className="w-3.5 h-3.5" />
            Имя *
          </label>
          <input
            id="booking-name"
            type="text"
            name="tourist_name"
            {...toolParam('Имя человека, оставляющего заявку')}
            autoComplete="name"
            value={formData.tourist_name}
            onChange={handleChange}
            placeholder="Иван Иванов"
            className="ds-input w-full"
            required
            {...invalidProps('tourist_name')}
          />
        </div>
        <div>
          <label htmlFor="booking-phone" className="ds-label flex items-center gap-1.5 mb-1.5">
            <Phone className="w-3.5 h-3.5" />
            Телефон *
          </label>
          <input
            id="booking-phone"
            type="tel"
            inputMode="tel"
            name="tourist_phone"
            {...toolParam('Телефон для связи с оператором, например +7 900 000 00 00')}
            autoComplete="tel"
            value={formData.tourist_phone}
            onChange={handleChange}
            onBlur={() => setPhoneLeft(formData.tourist_phone.trim() !== '')}
            placeholder="+7 900 000 00 00"
            className="ds-input w-full"
            required
            aria-invalid={phoneBad || undefined}
            aria-describedby={invalid('tourist_phone') ? 'booking-phone-hint booking-error' : 'booking-phone-hint'}
            style={phoneBad ? { borderColor: 'var(--danger)' } : undefined}
          />
          {/* Строка стоит всегда: появись она только с ошибкой, кнопка уехала бы
              из-под пальца в тот самый миг, когда на неё нажали. */}
          <p id="booking-phone-hint" aria-live="polite" className={`mt-1.5 text-xs ${phoneBad ? 'text-[var(--danger)]' : 'text-[var(--text-secondary)]'}`}>
            {phoneBad ? 'Номер неполный или с ошибкой' : 'Номер другой страны начните с «+»'}
          </p>
        </div>
        {!guest && <div>
          {/* Почта обязательна (решение владельца 04.10, пересматривает 24.09):
              подтверждение оператора и ссылка на оплату доходят до гостя
              только письмом. Без неё подтверждённую заявку оплатить нечем. */}
          <label htmlFor="booking-email" className="ds-label flex items-center gap-1.5 mb-1.5">
            <Mail className="w-3.5 h-3.5" />
            Email
          </label>
          <input
            id="booking-email"
            type="email"
            name="tourist_email"
            {...toolParam('Почта: сюда придёт ссылка на заявку и ответ оператора')}
            autoComplete="email"
            required
            value={formData.tourist_email}
            onChange={handleChange}
            placeholder="ivan@example.com"
            className="ds-input w-full"
            aria-describedby="booking-email-hint"
            {...invalidProps('tourist_email')}
          />
          <p id="booking-email-hint" className="mt-1.5 text-xs text-[var(--text-secondary)]">
            {platformAcceptsPayments()
              ? 'Пришлём ссылку на заявку, а когда оператор подтвердит — на оплату.'
              : 'Пришлём ссылку на заявку и сообщим, когда оператор подтвердит.'}
          </p>
        </div>}
      </div>

      <div>
        <label htmlFor="booking-requests" className="ds-label flex items-center gap-1.5 mb-1.5">
          <MessageSquare className="w-3.5 h-3.5" />
          Пожелания оператору
        </label>
        <textarea
          id="booking-requests"
          name="special_requests"
          {...toolParam('Пожелания и вопросы оператору, необязательно')}
          value={formData.special_requests}
          onChange={handleChange}
          className="ds-input w-full resize-none"
          rows={3}
          placeholder="Особые пожелания, вопросы по снаряжению..."
          {...invalidProps('special_requests')}
        />
      </div>

      <PdConsentCheckbox checked={pdConsent} onChange={setConsent} id="pd-consent-tour-booking" />

      {/* Отказ — бледная подложка из --danger и текст --danger. Прежняя
          `bg-[var(--danger)] bg-opacity-10` в Tailwind 3 давала СПЛОШНОЙ
          красный фон: красный текст на красном, сообщение не читалось вовсе
          (аудит 24.09). bg-opacity на var()-цвет не действует — только
          color-mix. Стоит над итогом, у кнопки, где человек смотрит. */}
      {error && (
        <div
          ref={errorRef}
          id="booking-error"
          role="alert"
          className="flex items-start gap-2 rounded-lg border p-3 text-sm text-[var(--danger)] scroll-mt-24"
          style={{
            background: 'color-mix(in srgb, var(--danger) 10%, transparent)',
            borderColor: 'color-mix(in srgb, var(--danger) 40%, transparent)',
          }}
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-1">
            <p>{error.message}</p>
            {/* Совет про повтор — только когда отправка не удалась. Про повтор
                говорим ЧЕСТНО: идемпотентности у создания брони нет (ни ключа,
                ни ON CONFLICT — проверено 14.09), и обещание «заявка не
                продублируется» было бы прямым враньём. Ограничение частоты
                5/мин повтор не отменяет. */}
            {error.kind === 'send' && (
              <p className="text-xs">
                Подождите минуту и попробуйте снова, а не нажимайте несколько раз подряд.
              </p>
            )}
            {/* Дату закрыл Ведар, а не оператор: вместо тупика — вопрос ему.
                Кнопка сплошная и своего цвета: это действие, а не часть отказа. */}
            {error.askOperator && (
              <div className="space-y-1.5 pt-1" data-ask-operator>
                <button
                  type="button"
                  onClick={askOperatorAboutDate}
                  disabled={asking || !pdConsent}
                  className="ds-btn ds-btn-secondary w-full sm:w-auto disabled:opacity-50 disabled:cursor-not-allowed transition-all duration-200"
                >
                  {asking ? 'Отправляем вопрос…' : 'Спросить оператора про эту дату'}
                </button>
                <p className="text-xs text-[var(--text-secondary)]">
                  Оператор получит ваши имя и телефон и вопрос, ходит ли он в этот день. Это не бронь: места не закрепляются.
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Вопрос ушёл оператору: что отправлено и где появится ответ. */}
      {asked && (
        <div
          role="status"
          data-asked-operator
          className="flex items-start gap-2 rounded-lg border p-3 text-sm text-[var(--text-primary)]"
          style={{
            background: 'color-mix(in srgb, var(--success) 10%, transparent)',
            borderColor: 'color-mix(in srgb, var(--success) 40%, transparent)',
          }}
        >
          <MessageSquare className="w-4 h-4 shrink-0 mt-0.5 text-[var(--success)]" aria-hidden="true" />
          <div className="space-y-1.5">
            <p>{asked.message}</p>
            <LeadContactVerify verify={asked.verify} to={`оператору тура «${tourTitle}»`} />
            {asked.page && (
              <p>
                <a href={asked.page} className="font-medium text-[var(--ocean)] underline underline-offset-2">Открыть страницу заявки</a>
              </p>
            )}
            {asked.maxLink && (
              <p className="text-xs text-[var(--text-secondary)]">
                Чтобы ответ оператора пришёл в мессенджер —{' '}
                <a href={asked.maxLink} className="text-[var(--ocean)] underline underline-offset-2">подключите MAX</a>.
              </p>
            )}
          </div>
        </div>
      )}

      {/* Внизу — условия отмены и кнопка во всю ширину. Сумма стоит выше, над
          контактами (аудит бронирования 05.12). */}
      <div className="border-t border-[var(--border)] pt-4 space-y-3">
        <div>
          {/* Условия отмены до отправки: текст оператора как есть, без
              пересказа числами. Поля нет — «Условия отмены уточнит оператор».
              Строка есть, когда форме передали факты или числа условий
              (карточка тура). Модалка без этих пропсов строку не рисует,
              чтобы не назвать пустоту «не записано» у тура, где текст есть. */}
          {(cancellationFacts !== undefined || cancellationTerms) && (
            <p className="mt-1.5 text-xs text-[var(--text-secondary)] leading-snug whitespace-pre-line" data-cancellation-terms>
              {cancellationShownText(cancellationFacts?.cancellation_policy)}
            </p>
          )}
        </div>
        {/* Без даты кнопка выключена — и обязана ВЫГЛЯДЕТЬ выключенной и
            говорить почему: прогулка 10.09 нашла её оранжевой и молчащей
            (issue #1780), человек жал и не понимал, что не так.
            При отправке текст остаётся рядом со спиннером — ширина кнопки
            не прыгает, и видно, что происходит. */}
        <LeadLoginHint />
        <SubmitButton
          phase={sentOk ? 'done' : loading ? 'sending' : 'idle'}
          disabled={needsDate || !pdConsent}
          aria-describedby={needsDate || !pdConsent ? 'booking-submit-hint' : undefined}
          className="ds-btn ds-btn-primary w-full whitespace-nowrap px-6 disabled:opacity-50 disabled:cursor-not-allowed transition-all duration-200"
          idleLabel={<>Оставить заявку<ChevronRight className="w-4 h-4" aria-hidden="true" /></>}
          doneLabel="Заявка записана"
        />
        {/* Причина, по которой кнопка выключена, называется КОНКРЕТНАЯ. Одно
            «заполните форму» на два разных препятствия заставляет искать
            глазами, чего не хватает (урок #1780). Текст — основным цветом,
            предупреждает иконка: жёлтый текст на белом давал 2.5:1. */}
        {needsDate ? (
          <p id="booking-submit-hint" className="flex items-start gap-1.5 text-xs text-[var(--text-primary)]">
            <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-px text-[var(--warning)]" aria-hidden="true" />
            {dateOnRequest
              ? 'Сначала укажите дату заезда выше.'
              : datesAbove
              ? 'Сначала выберите дату заезда в блоке «Ближайшие даты» выше или введите её вручную.'
              : dateFieldState === 'loading'
                ? 'Загружаем свободные даты…'
                : dateFieldState === 'ready'
                  ? 'Сначала выберите дату заезда в календаре выше.'
                  : 'Сначала укажите дату заезда выше.'}
          </p>
        ) : !pdConsent ? (
          <p id="booking-submit-hint" className="flex items-start gap-1.5 text-xs text-[var(--text-primary)]">
            <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-px text-[var(--warning)]" aria-hidden="true" />
            Отметьте согласие на обработку данных — без него мы не сможем связаться с вами.
          </p>
        ) : !guest && (
          <p className="text-xs text-[var(--text-secondary)]">
            После создания заявки откроется страница заявки с дальнейшими шагами. Оператор получит уведомление автоматически.
          </p>
        )}
      </div>
    </form>
  );
}
