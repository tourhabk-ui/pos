'use client';

/**
 * Форма заявки на тур v3 — только страница тура (#5012).
 * Модалка оплаты остаётся на BookingFormClient: общий календарь и поле даты
 * вне этой страницы не меняются.
 *
 * Гость пишет заявку без входа (`/api/leads/tour-request`). Вошедший — бронь
 * (`/api/hub/bookings/create`); если бронь не берёт такое число людей, та же
 * отправка уходит заявкой оператору и мест не занимает. Повтор той же отправки
 * несёт ключ: вторая заявка не создаётся.
 */

import { useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { chipLabel, dateCardLabel, type CompactDates } from '@/lib/tours/compact-dates';
import { acceptableRequestDate, urlWithDate } from '@/lib/booking/date-param';
import { parseRequestPrefill } from '@/lib/booking/request-prefill';
import { appendDatesToSpecialRequests } from '@/lib/tours/multi-dates';
import { bookingTotal } from '@/lib/tours/booking-total';
import { ANY_DATE_LINE, type SeasonWindowView } from '@/lib/tours/request-window';
import { cancellationShownText, CANCELLATION_ASK_OPERATOR, type CancellationFacts } from '@/lib/tours/cancellation-words';
import { leadPhone } from '@/lib/leads/lead-phone';
import { platformAcceptsPayments } from '@/lib/payments/accepting';
import { TOUR_REQUEST_FORM_TOOL, toolParam } from '@/lib/webmcp/form-attrs';
import { useWebMcpFormSync } from '@/hooks/use-webmcp-form-sync';
import { funnelBeacon } from '@/lib/funnel/beacon';
import { trackLeadSuccess } from '@/lib/analytics/lead-tracking';
import { agentReferralForBooking } from '@/lib/referral/agent-link';
import { bookingFormToken } from '@/lib/bookings/form-token-client';
import { goToLeadLogin } from '@/lib/leads/lead-draft';
import { LeadContactVerify, parseLeadVerify } from '@/components/leads/LeadContactVerify';
import { PdConsentCheckbox, PD_CONSENT_SELF_NOTE } from '@/components/legal/PdConsentCheckbox';
import { useOptionalAuth } from '@/contexts/AuthContext';
import { useTourDate } from '@/components/tours/TourDateContext';
import { dedupId } from '@/lib/security/random-uuid';
import type { LeadVerifyLinks } from '@/lib/leads/contact-verify';
import {
  CONSENT_REQUIRED,
  DATE_REQUIRED,
  NAME_EMPTY,
  NAME_SHORT,
  OFFLINE_BODY,
  OFFLINE_TITLE,
  ONLINE_AGAIN,
  PAYMENT_AFTER,
  PAYMENT_DIRECT,
  PHONE_BAD,
  PRICE_UNCHECKED,
  PRICE_UNKNOWN,
  SEND_FAILED_BODY,
  SEND_FAILED_TITLE,
  UNKNOWN_OUTCOME,
  VEDAR_DATE_CAPTION,
  manualDateProblem,
  parsePeople,
  parseRuDate,
  notIncludedLine,
  priceCaption,
  safeDiscountLabel,
  formatRub,
} from '@/lib/booking/request-form-v3';
import './tour-request-form-v3.css';

const TourDatesFull = dynamic(() => import('@/components/tours/TourDatesFull'), {
  ssr: false,
  loading: () => <p aria-busy="true">Загружаем даты…</p>,
});

const SEND_MS = 20_000;
const WEBMCP_FIELDS = ['participants_count', 'tourist_name', 'tourist_phone', 'special_requests'] as const;
const BOOKING_CAP_CODES = new Set(['MAX_EXCEEDED', 'NO_SLOTS']);

export interface TourRequestFormV3Props {
  tourId: number;
  basePrice: number;
  priceUnit?: string | null;
  duration?: { multi_day_count: number | null; duration_hours: number | null };
  tourTitle?: string;
  basePath: string;
  initialDate?: string | null;
  initialGuests?: number | null;
  compactDates?: CompactDates | null;
  dateOnRequest?: boolean;
  seasonWindow?: SeasonWindowView | null;
  seasonNote?: string | null;
  anyDate?: boolean;
  vedarSeats?: { dates: readonly string[] } | null;
  cancellationFacts?: CancellationFacts | null;
  /** Поле «не входит» карточки тура, как его показывает карточка. */
  notIncluded?: readonly string[] | null;
  onSentChange?: (sent: boolean) => void;
}

type Field = 'booking_date' | 'tourist_name' | 'tourist_phone' | 'pd_consent';
type Errors = Partial<Record<Field, string>>;

interface SentView {
  page: string | null;
  verify: LeadVerifyLinks | null;
  handedOff: boolean;
  dateLabel: string;
  people: string;
  price: string;
  vedar: boolean;
}

function paymentLine(): string {
  return platformAcceptsPayments() ? PAYMENT_AFTER : PAYMENT_DIRECT;
}

export default function TourRequestFormV3({
  tourId, basePrice, priceUnit, duration, tourTitle, basePath,
  initialDate, initialGuests, compactDates = null, dateOnRequest = false,
  seasonWindow = null, seasonNote = null, anyDate = false, vedarSeats = null,
  cancellationFacts, notIncluded = null, onSentChange,
}: TourRequestFormV3Props) {
  const auth = useOptionalAuth();
  const guest = auth !== undefined && !auth.user;
  const needsDate = !guest;
  const shared = useTourDate();
  const formRef = useRef<HTMLFormElement>(null);
  const bannerRef = useRef<HTMLDivElement>(null);
  const sendingRef = useRef(false);
  const keyRef = useRef<string | null>(null);
  const snapRef = useRef('');
  const [funnelStarted, setFunnelStarted] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [wishes, setWishes] = useState('');
  const [people, setPeople] = useState(initialGuests && initialGuests > 0 ? String(initialGuests) : '1');
  const [editingPeople, setEditingPeople] = useState(false);
  const [manual, setManual] = useState('');
  const [date, setDate] = useState(acceptableRequestDate(initialDate, { season: seasonWindow }) ? initialDate! : '');
  const [consent, setConsent] = useState(false);
  const [errors, setErrors] = useState<Errors>({});
  const [banner, setBanner] = useState<{ title: string; body: string } | null>(null);
  const [onlineNote, setOnlineNote] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState<SentView | null>(null);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [askOperator, setAskOperator] = useState(false);
  const [asking, setAsking] = useState(false);
  const [asked, setAsked] = useState<string | null>(null);
  const [priced, setPriced] = useState<{ status: 'base' | 'checked' | 'unchecked'; total: number; baseTotal: number; label: string | null }>({
    status: 'base', total: 0, baseTotal: 0, label: null,
  });

  const count = parsePeople(people) ?? 1;
  const chips = compactDates?.dates.slice(0, 5) ?? [];
  const showManual = dateOnRequest || chips.length === 0 || compactDates?.mode === 'failed' || compactDates?.mode === 'none';
  const activeDates = shared?.dates.length ? shared.dates : (date ? [date] : []);
  const days = activeDates.length > 1 ? activeDates.length : undefined;
  const local = priceCaption({ basePrice, priceUnit, participants: count, duration, days });
  const shownTotal = priced.status === 'checked' ? formatRub(priced.total) : local?.total ?? null;
  const discount = priced.status === 'checked' && priced.baseTotal > priced.total ? formatRub(priced.baseTotal) : null;
  const discountLabel = safeDiscountLabel(priced.label);
  const vedarOn = Boolean(date && vedarSeats?.dates.includes(date));
  const notIncludedText = notIncludedLine(notIncluded);
  const dateWords = date ? dateCardLabel(date) : '';

  useEffect(() => { onSentChange?.(sent !== null); }, [onSentChange, sent]);

  useEffect(() => {
    try {
      const pre = parseRequestPrefill(window.location.search, Number.MAX_SAFE_INTEGER);
      if (pre.date && acceptableRequestDate(pre.date, { season: seasonWindow })) {
        setDate((cur) => cur || pre.date!);
        shared?.pick(pre.date);
      }
      if (pre.guests && pre.guests > 0) setPeople((cur) => (cur === '1' ? String(pre.guests) : cur));
    } catch { /* предвыбор необязателен */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!date) {
      setPriced({ status: 'base', total: 0, baseTotal: 0, label: null });
      return;
    }
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => ctrl.abort(), SEND_MS);
    (async () => {
      try {
        const res = await fetch(`/api/tours/${tourId}/price?date=${encodeURIComponent(date)}&guests=${count}`, { signal: ctrl.signal });
        const data = await res.json() as { success?: boolean; total?: number; baseTotal?: number; label?: string | null };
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
      } finally {
        window.clearTimeout(timer);
      }
    })();
    return () => { ctrl.abort(); window.clearTimeout(timer); };
  }, [tourId, date, count]);

  useEffect(() => {
    const on = () => setOnlineNote(ONLINE_AGAIN);
    window.addEventListener('online', on);
    return () => window.removeEventListener('online', on);
  }, []);

  useWebMcpFormSync(formRef, WEBMCP_FIELDS, (values) => {
    if (typeof values.tourist_name === 'string') setName(values.tourist_name);
    if (typeof values.tourist_phone === 'string') setPhone(values.tourist_phone);
    if (typeof values.special_requests === 'string') setWishes(values.special_requests);
    if (typeof values.participants_count === 'string' && parsePeople(values.participants_count)) setPeople(values.participants_count);
  });

  const markStart = () => {
    if (funnelStarted) return;
    setFunnelStarted(true);
    funnelBeacon('booking_start', String(tourId));
  };

  const pickDate = (iso: string) => {
    setDate(iso);
    setManual('');
    setErrors((e) => ({ ...e, booking_date: undefined }));
    setBanner(null);
    shared?.pick(iso);
    try { window.history.replaceState(null, '', urlWithDate(window.location.href, iso)); } catch { /* адрес — удобство */ }
  };

  const clearDate = () => {
    setDate('');
    setManual('');
    shared?.clear();
    try { window.history.replaceState(null, '', urlWithDate(window.location.href, '')); } catch { /* то же */ }
  };

  const openCalendar = () => setCalendarOpen(true);

  function fieldError(field: Field, value?: string): string | null {
    if (field === 'tourist_name') {
      const v = (value ?? name).trim();
      if (!v) return NAME_EMPTY;
      if (v.length < 2) return NAME_SHORT;
      return null;
    }
    if (field === 'tourist_phone') {
      const v = value ?? phone;
      if (!v.trim() || !leadPhone(v)) return PHONE_BAD;
      return null;
    }
    if (field === 'pd_consent') return consent ? null : CONSENT_REQUIRED;
    if (manual.trim()) {
      const problem = manualDateProblem(manual, { required: needsDate, season: seasonWindow });
      if (problem) return problem;
    }
    if (needsDate && !date) return DATE_REQUIRED;
    return null;
  }

  const onBlur = (field: Field) => {
    const msg = fieldError(field);
    setErrors((e) => ({ ...e, [field]: msg ?? undefined }));
  };

  const clearField = (field: Field) => setErrors((e) => ({ ...e, [field]: undefined }));

  function validateAll(): Errors {
    const next: Errors = {};
    for (const f of ['booking_date', 'tourist_name', 'tourist_phone', 'pd_consent'] as const) {
      const msg = fieldError(f);
      if (msg) next[f] = msg;
    }
    return next;
  }

  function focusProblem(next: Errors) {
    const order: Field[] = ['booking_date', 'tourist_name', 'tourist_phone', 'pd_consent'];
    const first = order.find((f) => next[f]);
    const id = first === 'tourist_name' ? 'booking-name'
      : first === 'tourist_phone' ? 'booking-phone'
        : first === 'booking_date' ? 'booking-date-manual'
          : first === 'pd_consent' ? 'pd-consent-tour-booking' : null;
    const el = (id && document.getElementById(id)) || bannerRef.current;
    if (el && typeof el.focus === 'function') el.focus();
    if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'center' });
  }

  async function postJson(url: string, body: unknown, headers?: Record<string, string>): Promise<{ status: number; data: Record<string, unknown> | null; lost: boolean }> {
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => ctrl.abort(), SEND_MS);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(body),
        signal: ctrl.signal,
      });
      const data = await res.json().catch(() => null) as Record<string, unknown> | null;
      return { status: res.status, data, lost: false };
    } catch {
      return { status: 0, data: null, lost: true };
    } finally {
      window.clearTimeout(timer);
    }
  }

  const snapshot = () => JSON.stringify({ name, phone, wishes, people, date, consent });

  async function sendLead(normPhone: string, key: string): Promise<'ok' | 'lost' | 'fail'> {
    const result = await postJson('/api/leads/tour-request', {
      tour_id: Number(tourId),
      booking_date: date || null,
      participants_count: count,
      tourist_name: name.trim(),
      tourist_phone: normPhone,
      special_requests: appendDatesToSpecialRequests(wishes, activeDates, priceUnit) || undefined,
      pd_consent: consent,
      idempotency_key: key,
    });
    if (result.lost) {
      setBanner({ title: 'Связь прервалась', body: UNKNOWN_OUTCOME });
      return 'lost';
    }
    if (result.status === 401) {
      goToLeadLogin('tour-booking', { tourist_name: name, tourist_phone: phone, participants_count: people, booking_date: date, special_requests: wishes });
      return 'fail';
    }
    const data = result.data;
    if (result.status >= 200 && result.status < 300 && data?.success === true) {
      const inner = (data.data ?? {}) as Record<string, unknown>;
      trackLeadSuccess('booking_form', tourId);
      const view: SentView = {
        page: typeof inner.page === 'string' ? inner.page : null,
        verify: parseLeadVerify(inner),
        handedOff: inner.awaiting_contact === false,
        dateLabel: dateWords || 'Согласует оператор',
        people: `${count} чел.`,
        price: shownTotal ?? PRICE_UNKNOWN,
        vedar: vedarOn,
      };
      setSent(view);
      return 'ok';
    }
    const raw = typeof data?.error === 'string' ? data.error : '';
    setBanner({ title: SEND_FAILED_TITLE, body: /[А-Яа-яЁё]/.test(raw) ? raw : 'Не удалось отправить заявку. Попробуйте ещё раз.' });
    if (result.status >= 400 && result.status < 500) keyRef.current = null;
    return 'fail';
  }


  /** Вопрос оператору: ходит ли он в дату, которую в календаре закрыл Ведар. Заявка, не бронь. */
  const askOperatorAboutDate = async () => {
    if (asking || !consent || !date) return;
    const normPhone = leadPhone(phone);
    if (!normPhone) {
      setErrors((e) => ({ ...e, tourist_phone: PHONE_BAD }));
      return;
    }
    setAsking(true);
    try {
      const res = await postJson('/api/leads/tour-date-question', {
        tour_id: Number(tourId),
        date,
        participants_count: count,
        name: name.trim(),
        phone: normPhone,
        comment: wishes.trim() || undefined,
        pd_consent: consent,
      });
      if (res.status === 401) {
        goToLeadLogin('tour-booking', { tourist_name: name, tourist_phone: phone, participants_count: people, booking_date: date, special_requests: wishes });
        return;
      }
      const data = res.data;
      if (res.lost || !(res.status >= 200 && res.status < 300) || data?.success !== true) {
        const raw = typeof data?.error === 'string' ? data.error : '';
        const said = /[А-Яа-яЁё]/.test(raw) ? raw : 'Не удалось отправить вопрос. Попробуйте позже или свяжитесь с оператором напрямую.';
        setBanner({ title: 'Вопрос пока не отправили', body: said });
        if (res.status === 409 || res.status === 404) setAskOperator(false);
        return;
      }
      const inner = (data.data ?? {}) as Record<string, unknown>;
      const msg = typeof inner.message === 'string' && inner.message ? inner.message : 'Вопрос отправлен оператору. Это не бронь.';
      setAsked(/мест/i.test(msg) ? 'Вопрос отправлен оператору. Это не бронь.' : msg);
      setAskOperator(false);
      setBanner(null);
    } finally {
      setAsking(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (sendingRef.current) return;
    const next = validateAll();
    if (Object.keys(next).length > 0) {
      setErrors(next);
      setBanner({ title: SEND_FAILED_TITLE, body: SEND_FAILED_BODY });
      focusProblem(next);
      return;
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setBanner({ title: OFFLINE_TITLE, body: OFFLINE_BODY });
      focusProblem({});
      return;
    }
    const normPhone = leadPhone(phone);
    if (!normPhone) return;
    const snap = snapshot();
    if (snapRef.current !== snap) {
      keyRef.current = dedupId('trf');
      snapRef.current = snap;
    }
    const key = keyRef.current ?? dedupId('trf');
    keyRef.current = key;
    sendingRef.current = true;
    setSending(true);
    setBanner(null);
    setAskOperator(false);
    try {
      if (!guest && count <= 100) {
        const formToken = await bookingFormToken(Number(tourId));
        const referral = agentReferralForBooking(window.location.search, Date.now()) ?? undefined;
        const booked = await postJson('/api/hub/bookings/create', {
          tour_id: Number(tourId),
          tourist_name: name.trim(),
          tourist_phone: normPhone,
          participants_count: count,
          booking_date: date,
          special_requests: appendDatesToSpecialRequests(wishes, activeDates, priceUnit),
          pd_consent: consent,
          form_token: formToken,
          referral_code: referral,
        }, { 'X-Vedar-Client': 'tour-form' });
        if (booked.status === 401) {
          goToLeadLogin('tour-booking', { tourist_name: name, tourist_phone: phone, participants_count: people, booking_date: date, special_requests: wishes });
          return;
        }
        const code = typeof booked.data?.code === 'string' ? booked.data.code : '';
        const over = count > 100 || BOOKING_CAP_CODES.has(code);
        if (!booked.lost && booked.status >= 200 && booked.status < 300 && booked.data && 'booking_id' in booked.data) {
          const id = String(booked.data.booking_id);
          const token = typeof booked.data.access_token === 'string' ? booked.data.access_token : '';
          trackLeadSuccess('booking_form', tourId);
          setSent({
            page: `/booking-success/${id}?t=${encodeURIComponent(token)}`,
            verify: null,
            handedOff: true,
            dateLabel: dateWords || 'Согласует оператор',
            people: `${count} чел.`,
            price: shownTotal ?? PRICE_UNKNOWN,
            vedar: vedarOn,
          });
          return;
        }
        if (!over) {
          if (booked.lost) {
            setBanner({ title: 'Связь прервалась', body: UNKNOWN_OUTCOME });
            return;
          }
          const raw = typeof booked.data?.error === 'string' ? booked.data.error : '';
          const safe = /мест|остал|максимум|Доступно/i.test(raw) ? 'На эту дату заявку так не принять. Можно отправить её оператору на согласование.' : (/[А-Яа-яЁё]/.test(raw) ? raw : 'Не удалось отправить заявку. Попробуйте ещё раз.');
          if (code === 'DATE_CLOSED_BY_PLATFORM') {
            setBanner({ title: SEND_FAILED_TITLE, body: safe });
            setAskOperator(true);
            setAsked(null);
            return;
          }
          setBanner({ title: SEND_FAILED_TITLE, body: safe });
          return;
        }
      }
      await sendLead(normPhone, key);
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  };

  if (sent) {
    return (
      <TourRequestSuccess
        sent={sent}
        tourTitle={tourTitle}
        payment={paymentLine()}
      />
    );
  }

  const invalid = (f: Field) => errors[f] ? { 'aria-invalid': true as const, 'aria-describedby': `err-${f}` } : {};

  return (
    <form
      ref={formRef}
      className="trf"
      onSubmit={handleSubmit}
      onFocusCapture={markStart}
      aria-busy={sending}
      noValidate
      {...TOUR_REQUEST_FORM_TOOL}
    >
      {banner && (
        <div ref={bannerRef} className="trf-banner" role="alert" tabIndex={-1}>
          <h3>{banner.title}</h3>
          <p className="text-sm">{banner.body}</p>
          {askOperator && (
            <div className="trf-ask" data-ask-operator>
              <button type="button" className="trf-ask-btn" onClick={askOperatorAboutDate} disabled={asking || !consent || !date}>
                {asking ? 'Отправляем вопрос…' : 'Спросить оператора про эту дату'}
              </button>
              <p className="text-xs text-[var(--text-secondary)]">Оператор получит ваши имя и телефон и вопрос, ходит ли он в этот день. Это не бронь.</p>
            </div>
          )}
        </div>
      )}
      {asked && <p className="trf-note" role="status">{asked}</p>}
      {onlineNote && !banner && <p className="text-sm text-[var(--text-secondary)]">{onlineNote}</p>}
      <p className="trf-kicker" data-testid="request-not-booking">Заявка — не бронь: оператор подтвердит даты.</p>
      <h2>Оставить заявку на тур</h2>
      {tourTitle && <p className="trf-title">{tourTitle}</p>}

      {/* Машинная дата для агентов без JS: то же скрытое поле, что было у прежней формы. */}
      <input type="hidden" id="booking-date-value" name="booking_date_value" value={date} data-testid="booking-date-value" readOnly />
      <div id="dates" data-testid="tour-dates">
        <span id="dates-d" hidden />
        <p className="trf-label">{needsDate ? 'Дата *' : 'Дата — можно не выбирать'}</p>
        {seasonNote && <p className="text-sm text-[var(--text-secondary)]" data-season-note>{seasonNote}</p>}
        {anyDate && <p className="text-sm text-[var(--text-secondary)]">{ANY_DATE_LINE}</p>}
        {dateOnRequest && <p className="text-sm text-[var(--text-secondary)]">Дату назовёте вы: расписания у тура нет, места подтвердит оператор.</p>}
        {compactDates?.mode === 'failed' && <p className="text-sm text-[var(--text-secondary)]">Даты не прочитались. Укажите день вручную или отправьте заявку без даты.</p>}
        {chips.length > 0 && (
          <div className="trf-chips">
            {chips.map((iso) => {
              const lab = chipLabel(iso);
              const on = date === iso;
              return (
                <a
                  key={iso}
                  className="trf-chip"
                  href={`${basePath}?date=${iso}#booking`}
                  rel="nofollow"
                  data-date={iso}
                  aria-current={on ? 'date' : undefined}
                  aria-label={lab.aria}
                  onClick={(ev) => {
                    if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button !== 0) return;
                    ev.preventDefault();
                    pickDate(iso);
                  }}
                >
                  <span className="trf-chip-wd">{lab.wd}</span>
                  <span className="trf-chip-day">{lab.short}</span>
                </a>
              );
            })}
            <button type="button" className="trf-chip" aria-label="ещё даты" onClick={openCalendar}><span className="trf-chip-day trf-chip-more">ещё<br />даты</span></button>
          </div>
        )}
        <div className="trf-row" data-booking-date={date}>
          <p className="text-sm text-[var(--text-primary)]">
            {dateWords ? <>Выбрана дата: <strong><time dateTime={date}>{dateWords}</time></strong></> : 'Дата не выбрана'}
          </p>
          <span>
            {date && <button type="button" className="trf-linkish" onClick={clearDate}>Снять</button>}
            <button type="button" className="trf-linkish" onClick={openCalendar}>{date ? 'Изменить' : 'Все даты'}</button>
          </span>
        </div>
        {(showManual || calendarOpen) && (
          <div>
            <label className="trf-label" htmlFor="booking-date-manual">Дата вручную</label>
            <input
              id="booking-date-manual"
              className={`trf-input ${errors.booking_date ? 'trf-bad' : ''}`}
              inputMode="numeric"
              placeholder="ДД.ММ.ГГГГ"
              autoComplete="off"
              value={manual}
              disabled={sending}
              {...invalid('booking_date')}
              onBlur={() => onBlur('booking_date')}
              onChange={(ev) => {
                const v = ev.target.value;
                setManual(v);
                clearField('booking_date');
                const parsed = parseRuDate(v);
                if (parsed.ok && acceptableRequestDate(parsed.iso, { season: seasonWindow })) pickDate(parsed.iso);
              }}
            />
            {dateWords && manual && <p className="text-sm text-[var(--text-secondary)]">{dateWords}</p>}
            {errors.booking_date && <p id="err-booking_date" className="trf-err">{errors.booking_date}</p>}
          </div>
        )}
        {calendarOpen && (
          <div className="trf-cal">
            <TourDatesFull
              tourId={tourId}
              tourTitle={tourTitle ?? 'Тур'}
              values={activeDates}
              onToggle={(iso) => { shared?.toggle(iso); if (!date) pickDate(iso); }}
              onClear={clearDate}
              perDay={priceUnit === 'per_day_per_person'}
            />
          </div>
        )}
        {vedarOn && <p className="trf-note">{VEDAR_DATE_CAPTION}</p>}
      </div>

      <div>
        <label className="trf-label" htmlFor="booking-participants">Сколько вас поедет</label>
        <div className="trf-step">
          <button type="button" aria-label="Меньше" disabled={sending || count <= 1} onClick={() => setPeople(String(Math.max(1, count - 1)))}>−</button>
          {editingPeople ? (
            <input
              id="booking-participants"
              className="trf-input"
              style={{ maxWidth: 120 }}
              inputMode="numeric"
              value={people}
              disabled={sending}
              name="participants_count"
              {...toolParam('Сколько человек поедет. Целое число от 1, без верхнего предела.')}
              onBlur={() => { setEditingPeople(false); if (!parsePeople(people)) setPeople('1'); }}
              onChange={(ev) => setPeople(ev.target.value.replace(/[^\d]/g, ''))}
            />
          ) : (
            <output id="booking-participants" className="trf-people" htmlFor="booking-participants" onClick={() => setEditingPeople(true)}>{count} чел.</output>
          )}
          <button type="button" aria-label="Больше" disabled={sending} onClick={() => setPeople(String(count + 1))}>+</button>
        </div>
      </div>

      <div className="trf-total-wrap">
      <div className="trf-total" data-testid="booking-total">
        <p className="trf-total-k">Итого по цене на странице</p>
        {local && shownTotal ? (
          <div className="trf-total-row">
            <span className="text-sm">{discount ? <s className="text-[var(--text-muted)]">{discount}</s> : null} {local.formula}</span>
            <span className="trf-total-sum">{priced.status === 'checked' ? formatRub(priced.total) : local.total}</span>
          </div>
        ) : <p className="text-sm">{PRICE_UNKNOWN}</p>}
        {discountLabel && <p className="text-sm text-[var(--text-secondary)]">{discountLabel}</p>}
        {priced.status === 'unchecked' && <p className="text-sm text-[var(--text-secondary)]">{PRICE_UNCHECKED}</p>}
        <p className="text-sm text-[var(--text-secondary)] mt-1">Итог и условия подтвердит оператор. {platformAcceptsPayments() ? PAYMENT_AFTER : 'Оплата — напрямую оператору, Ведар платежи не принимает.'}</p>
      </div>
      {notIncludedText && <p className="trf-not-included" data-testid="booking-not-included">{notIncludedText}</p>}
      </div>

      <div className="trf-fields">
        <div>
          <label className="trf-label" htmlFor="booking-name">Имя *</label>
          <input
            id="booking-name"
            name="tourist_name"
            className={`trf-input ${errors.tourist_name ? 'trf-bad' : ''}`}
            placeholder="Как к вам обращаться"
            autoComplete="name"
            value={name}
            disabled={sending}
            {...toolParam('Имя, как к вам обращаться')}
            {...invalid('tourist_name')}
            onBlur={() => onBlur('tourist_name')}
            onChange={(ev) => { setName(ev.target.value); clearField('tourist_name'); }}
          />
          {errors.tourist_name && <p id="err-tourist_name" className="trf-err">{errors.tourist_name}</p>}
        </div>
        <div>
          <label className="trf-label" htmlFor="booking-phone">Телефон *</label>
          <input
            id="booking-phone"
            name="tourist_phone"
            type="tel"
            className={`trf-input ${errors.tourist_phone ? 'trf-bad' : ''}`}
            placeholder="+7 900 000 00 00"
            autoComplete="tel"
            value={phone}
            disabled={sending}
            {...toolParam('Телефон, по которому оператор сможет ответить')}
            {...invalid('tourist_phone')}
            onBlur={() => onBlur('tourist_phone')}
            onChange={(ev) => { setPhone(ev.target.value); if (leadPhone(ev.target.value)) clearField('tourist_phone'); }}
          />
          {errors.tourist_phone && <p id="err-tourist_phone" className="trf-err">{errors.tourist_phone}</p>}
        </div>
        <div>
          <label className="trf-label" htmlFor="booking-wishes">Пожелания оператору</label>
          <textarea
            id="booking-wishes"
            name="special_requests"
            className="trf-area"
            placeholder="Вопросы по снаряжению или другие пожелания"
            maxLength={1000}
            value={wishes}
            disabled={sending}
            {...toolParam('Пожелания оператору, необязательно')}
            onChange={(ev) => setWishes(ev.target.value)}
          />
        </div>
      </div>

      <div>
        <PdConsentCheckbox checked={consent} onChange={(v) => { setConsent(v); if (v) clearField('pd_consent'); }} id="pd-consent-tour-booking" externalSelfNote />
        {errors.pd_consent && <p id="err-pd_consent" className="trf-err">{errors.pd_consent}</p>}
        <div className="trf-consent-notes" data-testid="booking-consent-notes">
          {(cancellationFacts !== undefined) && (
            <p className="whitespace-pre-line" data-cancellation-terms>
              {cancellationShownText(cancellationFacts?.cancellation_policy) === CANCELLATION_ASK_OPERATOR
                ? 'Условия отмены уточнит оператор.'
                : cancellationShownText(cancellationFacts?.cancellation_policy)}
            </p>
          )}
          {guest && <p>Входить не нужно. После отправки подтвердите контакт в MAX или Telegram — и заявка уйдёт исполнителю.</p>}
          <p id="pd-consent-tour-booking-self">{PD_CONSENT_SELF_NOTE}</p>
        </div>
      </div>

      <button type="submit" className="trf-submit" disabled={sending}>
        {sending ? <><span className="trf-spin" aria-hidden="true" />Отправляем заявку…</> : 'Оставить заявку'}
      </button>
      {sending && <p className="text-sm text-[var(--text-secondary)]">Не закрывайте страницу. Повторно нажимать не нужно.</p>}
      <span className="sr-only" aria-hidden>{bookingTotal({ basePrice, priceUnit, participants: count, duration })}</span>
    </form>
  );
}

function TourRequestSuccess({ sent, tourTitle, payment }: { sent: SentView; tourTitle?: string; payment: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus();
    if (typeof ref.current?.scrollIntoView === 'function') ref.current.scrollIntoView({ block: 'center' });
  }, []);
  return (
    <div ref={ref} tabIndex={-1} className="trf" data-tour-request-sent="">
      <div className="trf-ok" role="status">
        <h3>Заявка отправлена</h3>
        <p className="text-sm">Это заявка, а не бронь. Дату подтверждает оператор.</p>
      </div>
      <h2>Что дальше</h2>
      {tourTitle && <p className="trf-title">{tourTitle}</p>}
      <div className="trf-summary">
        <div><span>Дата</span><span>{sent.dateLabel}</span></div>
        <div><span>Сколько вас</span><span>{sent.people}</span></div>
        <div><span>По цене на странице</span><span className="whitespace-nowrap">{sent.price}</span></div>
      </div>
      <ol>
        {sent.verify ? (
          <li>
            Подтвердите контакт в MAX или Telegram — после этого заявка уйдёт исполнителю.
            <LeadContactVerify verify={sent.verify} to="оператору тура" />
          </li>
        ) : (
          <li>{sent.handedOff ? 'Заявка передана исполнителю.' : 'Подтверждение контакта не выдалось. Если ниже есть ссылка — откройте страницу заявки.'}</li>
        )}
        <li>
          Сохраните ссылку на заявку: по ней виден статус.
          {sent.page && <a href={sent.page} className="trf-linkish">Открыть страницу заявки</a>}
        </li>
        <li>{payment}</li>
      </ol>
      {sent.vedar && <p className="trf-note">{VEDAR_DATE_CAPTION}</p>}
    </div>
  );
}
