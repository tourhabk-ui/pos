'use client';

/**
 * Страница заявки для человека (вторая половина ступени 1 агентного контура,
 * #2371, 12.10). Ключ — во фрагменте адреса (`/request-status#<ключ>`), как у
 * `/seat-request`: на сервер, в Referer и в метрику просмотров он не уходит.
 *
 * Показывает то же, что агенту даёт get_request_status, — состояние и ответ
 * оператора без имени и телефона (они человеку известны), — и даёт поставить
 * согласие на обработку ПД своей рукой: до этого в заявке стоит утверждение
 * агента (`consent: true` в вызове инструмента), а не галочка человека (долг
 * в шапке lib/mcp/write-guard.ts). Пока заявка ждёт оператора, страница
 * переспрашивает состояние сама; «ссылка неверна» / «не найдена» окончательны.
 *
 * Заявка на жильё (14.10): владелец звонит гостю или пишет в переписке ниже
 * (1349, components/requests/RequestChat), а с 1359 отвечает и кнопкой —
 * тогда страница говорит его ответ; состояние она не переспрашивает.
 * Адресат и витрина — по роду заявки (11.11): у машины — перевозчик и
 * трансферы, у проката — прокатчик и прокат, не «оператор» и каталог туров.
 * Галочка — тем текстом, кому уходят данные (`consent_wording`): владельцу
 * жилья, перевозчику, туроператору или, у заявки без адресата, туроператорам —
 * партнёрам Ведара (14.11); тот же текст записывает сервер.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Loader2, CheckCircle2, XCircle, CalendarClock, Clock, AlertTriangle, ShieldCheck, PhoneCall } from 'lucide-react';
import { PdConsentCheckbox } from '@/components/legal/PdConsentCheckbox';
import type { PdConsentPurpose } from '@/lib/legal/pd-consent';
import { RequestReschedule } from '@/components/requests/RequestReschedule';
import { RequestChat } from '@/components/requests/RequestChat';
import { RequestOtherOffers, type OtherOffersBlock } from '@/components/requests/RequestOtherOffers';
import { RequestOtherStays, type OtherStaysBlock } from '@/components/requests/RequestOtherStays';
import { RequestSteps } from '@/components/requests/RequestSteps';
import { RequestTicket } from '@/components/requests/RequestTicket';
import { requestSteps } from '@/lib/requests/request-steps';
import { SILENCE_CALL_RU } from '@/lib/stay/owner-silence';
import { platformAcceptsPayments } from '@/lib/payments/accepting';
import {
  REQUEST_KEY_MIN_CHARS, REQUEST_KEY_MAX_CHARS, ADDRESSEE_WORDS, capitalized,
  type RequestState, type RequestKind, type ConsentPurpose,
} from '@/lib/mcp/request-status-schema';

type ConsentBy = 'human' | 'agent' | 'none';

interface View {
  state: RequestState;
  kind: RequestKind;
  tour: string | null;
  accommodation: string | null;
  accommodation_url: string | null;
  date: string | null;
  check_out: string | null;
  participants: number | null;
  alt_date: string | null;
  deadline: string | null;
  human: string;
  consent: ConsentBy;
  consent_purpose: ConsentPurpose;
  /** Текст галочки согласия; нет поля (прежний ответ сервера) — по `consent_purpose`. */
  consent_wording?: PdConsentPurpose;
  /** Другие компании к месту на дату после отказа туроператора (4а); нет поля — к заявке не относится. */
  other_offers?: OtherOffersBlock | null;
  /** Другое жильё на те же ночи после «Занято» хозяина (этап 5) или срока без ответа (#4479). */
  other_stays?: OtherStaysBlock | null;
}

interface StateText { title: string; tone: string; next: string }

/**
 * Тексты состояний — с тем адресатом, кому ушла заявка: оператор, перевозчик,
 * прокатчик (`consent_purpose`). До 11.11 заявка на машину говорила «Ждём
 * ответа оператора» и звала в каталог туров.
 */
function baseText(state: RequestState, purpose: ConsentPurpose): StateText {
  const w = ADDRESSEE_WORDS[purpose];
  const who = capitalized(w.nom);
  const tours = purpose === 'operator';
  const other = tours ? 'Можно выбрать другой тур или дату в каталоге.' : OTHER_OFFERS_WORDS[purpose];
  const direct = tours
    ? `Свяжитесь с ${w.ins} напрямую или оставьте заявку на карточке тура.`
    : `Свяжитесь с ${w.ins} напрямую. ${other}`;
  switch (state) {
    case 'awaiting_operator': return { title: `Ждём ответа ${w.gen}`, tone: 'var(--ocean)', next: `${who} свяжется по телефону из заявки. Страница обновится сама, когда ответ появится.` };
    case 'delivered': return { title: 'Заявка передана', tone: 'var(--ocean)', next: 'Ответ дают звонком по телефону из заявки, и платформа его не видит.' };
    case 'operator_contacted': return { title: `${who} связался с вами`, tone: 'var(--ocean)', next: `Дальнейшее согласуйте с ${w.ins} по телефону.` };
    // Кто ведёт заявку, говорит текст ниже заголовка: адресат ответил кнопкой
    // или её передали менеджеру Ведара (эскалация кроном добивки).
    case 'in_progress': return { title: 'Заявка в работе', tone: 'var(--ocean)', next: 'Дальнейшее согласуйте по телефону из заявки.' };
    case 'confirmed': return { title: `${who} подтвердил заявку`, tone: 'var(--success)', next: '' };
    case 'declined': return { title: `${who} отказал по заявке`, tone: 'var(--text-secondary)', next: other };
    case 'other_date': return { title: `${who} предлагает другую дату`, tone: 'var(--warning)', next: `Если дата подходит, подтвердите её ${w.dat} по телефону; иначе выберите другой тур или дату.` };
    case 'no_answer': return { title: `${who} не ответил в срок`, tone: 'var(--warning)', next: tours ? 'Это не значит, что мест нет: оставьте заявку на карточке тура, и менеджер свяжется с оператором сам.' : direct };
    case 'cancelled': return { title: 'Бронь по заявке отменена', tone: 'var(--text-secondary)', next: tours ? 'Можно оставить новую заявку в каталоге.' : other };
    case 'failed': return { title: `Ответ ${w.gen} не записался`, tone: 'var(--danger)', next: direct };
    case 'unknown': return { title: 'Состояние заявки не распознано', tone: 'var(--danger)', next: direct };
    // Пробная заявка ИИ-ассистента (test: true) — её нет: страница по такому ключу не открывается, запись — для полноты словаря.
    case 'test': return { title: 'Пробная заявка', tone: 'var(--text-secondary)', next: 'Заявка не записана и никому не передана.' };
  }
}

/** Куда идти после отказа по машине и прокату — не в каталог туров. */
const OTHER_OFFERS_WORDS: Record<Exclude<ConsentPurpose, 'operator'>, string> = {
  carrier: 'Других перевозчиков и цены по направлению смотрите на странице трансферов.',
  rental: 'Другие предложения проката — на странице проката.',
  stay: 'Другое жильё — на странице жилья.',
};

/**
 * Заявка на жильё: «передана», «не дошла», «не записано, куда дошла» и
 * ответ владельца кнопкой (1359) — «свободно» или «позвоню» (в работе) и
 * «занято» (отказ). Говорят они о владельце, а не об операторе.
 */
const STAY_TEXT: Partial<Record<RequestState, StateText>> = {
  delivered: { title: 'Заявка передана', tone: 'var(--ocean)', next: 'Владелец позвонит по телефону из заявки или ответит в переписке ниже и подтвердит даты и цену. Если ответа долго нет, позвоните сами: телефон на карточке объекта.' },
  in_progress: { title: 'Владелец ответил', tone: 'var(--ocean)', next: 'Даты и цену владелец подтвердит звонком или в переписке ниже. Если звонка долго нет, позвоните сами: телефон на карточке объекта.' },
  declined: { title: 'Владелец ответил: занято', tone: 'var(--text-secondary)', next: 'Другое жильё на эти даты — на странице жилья.' },
  // Срок ответа вышел (#4479). Не «отказал» и не «не ответил»: он мог позвонить, а звонков платформа не видит.
  no_answer: { title: 'Ответа владельца пока нет', tone: 'var(--warning)', next: `${SILENCE_CALL_RU} Можно позвонить самому: телефон на карточке объекта.` },
  failed: { title: 'Заявка не дошла до владельца', tone: 'var(--danger)', next: 'Позвоните владельцу сами: телефон на карточке объекта.' },
  unknown: { title: 'Не записано, куда дошла заявка', tone: 'var(--warning)', next: 'Если владелец не позвонил, позвоните ему сами: телефон на карточке объекта.' },
};

function textFor(view: Pick<View, 'state' | 'kind' | 'consent_purpose'>): StateText {
  return (view.kind === 'stay_request' ? STAY_TEXT[view.state] : undefined) ?? baseText(view.state, view.consent_purpose);
}

function nextText(view: Pick<View, 'state' | 'kind' | 'consent_purpose'>): string {
  if (view.state === 'confirmed') {
    const w = ADDRESSEE_WORDS[view.consent_purpose];
    return platformAcceptsPayments()
      ? `${capitalized(w.nom)} скажет, как оплатить.`
      : `Оплата — ${w.dat} напрямую, он скажет как. Через платформу оплаты нет.`;
  }
  return textFor(view).next;
}

/** Витрина того же рода, что заявка: туры, трансферы, прокат. */
const SHELF: Record<Exclude<ConsentPurpose, 'stay'>, { href: string; label: string }> = {
  operator: { href: '/catalog', label: 'Каталог туров' },
  carrier: { href: '/transfers', label: 'Трансферы' },
  rental: { href: '/car-rental', label: 'Прокат машин' },
};

function Icon({ view }: { view: Pick<View, 'state' | 'kind' | 'consent_purpose'> }) {
  const s = view.state;
  const cls = 'w-6 h-6 shrink-0';
  const style = { color: textFor(view).tone };
  if (s === 'delivered') return <PhoneCall className={cls} style={style} />;
  if (s === 'awaiting_operator' || s === 'operator_contacted' || s === 'in_progress') return <Clock className={cls} style={style} />;
  if (s === 'confirmed') return <CheckCircle2 className={cls} style={style} />;
  if (s === 'declined' || s === 'cancelled') return <XCircle className={cls} style={style} />;
  if (s === 'other_date') return <CalendarClock className={cls} style={style} />;
  return <AlertTriangle className={cls} style={style} />;
}

const KEY_RE = new RegExp(`^[A-Za-z0-9_-]{${REQUEST_KEY_MIN_CHARS},${REQUEST_KEY_MAX_CHARS}}$`);

/** Что показать вместо «Пробуем ещё раз»: у неверной ссылки повтор смысла не имеет. */
const FATAL_TEXT: Record<400 | 404, string> = {
  400: 'Ссылка на заявку повреждена. Откройте её целиком — ту, что дал помощник.',
  404: 'Заявка по этой ссылке не найдена или ссылка истекла (она живёт 90 дней). Возможно, ссылку скопировали не полностью.',
};

function readKeyFromHash(): string | null {
  const raw = window.location.hash.replace(/^#/, '');
  return KEY_RE.test(raw) ? raw : null;
}

function dateRu(value: string | null): string | null {
  if (!value) return null;
  const t = new Date(`${value}T00:00:00`);
  return Number.isNaN(t.getTime()) ? value : t.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
}

export function RequestStatusClient() {
  const [key, setKey] = useState<string | null | undefined>(undefined);
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Окончательный отказ (400/404): опрос останавливается.
  const [fatal, setFatal] = useState<string | null>(null);
  // Какой ключ страница показывает сейчас: ответ на прежний ключ, пришедший
  // после смены адреса, не должен затирать состояние новой заявки.
  const activeKey = useRef<string | null>(null);

  const [pdConsent, setPdConsent] = useState(false);
  const [consentState, setConsentState] = useState<'idle' | 'sending' | 'done'>('idle');
  const [consentError, setConsentError] = useState<string | null>(null);

  // Ключ читается из фрагмента после монтирования: на сервере его нет по
  // построению. undefined — ещё не читали, null — в адресе ключа нет.
  useEffect(() => {
    const apply = () => {
      const next = readKeyFromHash();
      activeKey.current = next;
      setView(null);
      setError(null);
      setFatal(null);
      setConsentState('idle');
      setConsentError(null);
      setKey(next);
    };
    apply();
    window.addEventListener('hashchange', apply);
    return () => window.removeEventListener('hashchange', apply);
  }, []);

  const load = useCallback(async () => {
    if (!key) return;
    const asked = key;
    try {
      // seen=1 — вкладка на виду: только так открытая страница считается тем,
      // что человек увидел ответ оператора (план «после отказа», 2б).
      const seen = typeof document !== 'undefined' && document.visibilityState === 'visible' ? 1 : 0;
      const res = await fetch(`/api/requests/status?k=${encodeURIComponent(asked)}&seen=${seen}`, { cache: 'no-store' });
      const body = await res.json().catch(() => null) as { success: true; data: View } | { success: false; error?: string } | null;
      if (activeKey.current !== asked) return;
      if (res.status === 400 || res.status === 404) {
        setFatal(FATAL_TEXT[res.status]);
        return;
      }
      if (!res.ok || !body || !body.success) {
        setError((body && !body.success && body.error) || `Сервер ответил ${res.status}`);
        return;
      }
      setError(null);
      setView(body.data);
    } catch {
      if (activeKey.current !== asked) return;
      setError('Нет связи с сервером.');
    }
  }, [key]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- первая загрузка по ключу из адреса: источника до монтирования нет
    void load();
  }, [load]);

  // Пока заявка ждёт — переспрашиваем. Пока первая загрузка не удалась
  // (view нет, ошибка есть) — тоже: один сбой сети не должен оставлять
  // страницу навсегда на ошибке.
  useEffect(() => {
    const keepPolling = view?.state === 'awaiting_operator' || (view === null && error !== null);
    if (!key || fatal || !keepPolling) return;
    const t = setInterval(() => { void load(); }, view === null ? 10_000 : 60_000);
    return () => clearInterval(t);
  }, [key, view, error, fatal, load]);

  // Фоновая вкладка, вернувшаяся на вид, переспрашивает один раз: опрос
  // останавливается, когда заявка ушла из ожидания, и иначе ответ, пришедший
  // в фоне, так и не был бы отмечен увиденным.
  useEffect(() => {
    if (!key || fatal) return;
    const onVisible = () => { if (document.visibilityState === 'visible') void load(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [key, fatal, load]);

  const confirm = useCallback(async () => {
    if (!key || !pdConsent) return;
    const asked = key;
    setConsentState('sending');
    setConsentError(null);
    try {
      const res = await fetch('/api/requests/consent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: asked, pd_consent: pdConsent }),
      });
      const body = await res.json().catch(() => null) as { success: boolean; error?: string } | null;
      if (activeKey.current !== asked) return;
      if (!res.ok || !body || !body.success) {
        setConsentState('idle');
        setConsentError((body && body.error) || `Сервер ответил ${res.status}`);
        return;
      }
      setConsentState('done');
      setView((v) => (v ? { ...v, consent: 'human' } : v));
    } catch {
      if (activeKey.current !== asked) return;
      setConsentState('idle');
      setConsentError('Нет связи с сервером.');
    }
  }, [key, pdConsent]);

  if (key === undefined) {
    return <main className="ds-page min-h-screen" />;
  }

  const details = !view ? ''
    : view.kind === 'stay_request'
      ? [
        view.accommodation,
        view.date && view.check_out ? `${dateRu(view.date)} — ${dateRu(view.check_out)}` : dateRu(view.date),
        view.participants ? `гостей: ${view.participants}` : null,
      ].filter(Boolean).join(' · ')
      : [view.tour, dateRu(view.date), view.participants ? `${view.participants} чел.` : null].filter(Boolean).join(' · ');

  // Путь заявки и билет (12.11): шаги — только по распознанному состоянию,
  // билет — когда на нём есть название или дата; иначе остаётся строка деталей.
  const steps = view ? requestSteps(view.state, view.consent_purpose) : null;
  const hasTicket = !!view && !!((view.kind === 'stay_request' ? view.accommodation : view.tour) || view.date);

  return (
    <main className="ds-page min-h-screen px-4 py-10">
      <div className="max-w-md mx-auto space-y-4">
        {key === null && (
          <div className="ds-card p-6 space-y-2">
            <h1 className="text-2xl font-bold text-[var(--text-primary)]" style={{ fontFamily: 'var(--font-playfair)' }}>Ссылка не полная</h1>
            <p className="text-sm text-[var(--text-secondary)]">
              В адресе нет ключа заявки. Откройте ссылку целиком — ту, что дал помощник после отправки заявки.
            </p>
            <Link href="/catalog" className="text-sm text-[var(--ocean)] hover:underline">К турам</Link>
          </div>
        )}
        {fatal && (
          <div className="ds-card p-6 space-y-2" role="alert">
            <h1 className="text-2xl font-bold text-[var(--text-primary)]" style={{ fontFamily: 'var(--font-playfair)' }}>Заявка не открылась</h1>
            <p className="text-sm text-[var(--text-secondary)]">{fatal}</p>
            <Link href="/catalog" className="text-sm text-[var(--ocean)] hover:underline">К турам</Link>
          </div>
        )}
        {key !== null && !fatal && !view && !error && (
          <div className="ds-card p-6 flex items-center gap-2 text-[var(--text-secondary)]">
            <Loader2 className="w-4 h-4 animate-spin" /> Проверяем состояние заявки…
          </div>
        )}
        {error && !fatal && (
          <p className="text-sm text-[var(--danger)]" role="alert">
            {view ? `${error} Показано последнее известное состояние.` : `${error} Пробуем ещё раз…`}
          </p>
        )}
        {view && (
          <div className="ds-card p-6 space-y-4" aria-live="polite">
            <div className="flex items-start gap-3">
              <Icon view={view} />
              <div>
                <h1 className="text-2xl font-bold text-[var(--text-primary)]" style={{ fontFamily: 'var(--font-playfair)' }}>
                  {textFor(view).title}
                </h1>
                {details && !hasTicket && <p className="text-sm text-[var(--text-secondary)] mt-1">{details}</p>}
              </div>
            </div>

            {steps && <RequestSteps steps={steps} />}
            {hasTicket && <RequestTicket view={view} />}

            <p className="text-sm text-[var(--text-primary)]">{view.human}</p>
            {view.state === 'awaiting_operator' && view.deadline && (
              <p className="text-sm text-[var(--text-secondary)]">
                Оператор ответит до {new Date(view.deadline).toLocaleString('ru-RU', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}.
              </p>
            )}
            {view.state === 'other_date' && view.alt_date && (
              <p className="text-sm text-[var(--text-primary)]">Предложенная дата: <b>{dateRu(view.alt_date)}</b>.</p>
            )}
            <p className="text-sm text-[var(--text-secondary)]">{nextText(view)}</p>
            <RequestOtherOffers block={view.other_offers} />
            <RequestOtherStays block={view.other_stays} />

            {view.consent !== 'human' ? (
              <div className="space-y-2 pt-3 border-t border-[var(--border)]">
                <p className="text-sm text-[var(--text-primary)] flex items-start gap-2">
                  <ShieldCheck className="w-4 h-4 mt-0.5 shrink-0" style={{ color: 'var(--ocean)' }} />
                  <span>
                    {view.consent === 'agent'
                      ? 'Согласие на обработку данных за вас передал помощник. Подтвердите его сами: тогда заявка держится на вашей галочке, а не на словах программы.'
                      : 'Согласие на обработку данных по этой заявке не записано. Поставьте его сами.'}
                  </span>
                </p>
                <PdConsentCheckbox checked={pdConsent} onChange={setPdConsent} id="request-pd-consent" purpose={view.consent_wording ?? view.consent_purpose} />
                <button
                  type="button"
                  className="ds-btn ds-btn-primary w-full"
                  disabled={!pdConsent || consentState === 'sending'}
                  onClick={() => void confirm()}
                >
                  {consentState === 'sending' ? 'Записываем…' : 'Подтвердить согласие'}
                </button>
                {consentError && <p className="text-sm text-[var(--danger)]" role="alert">{consentError}</p>}
              </div>
            ) : (
              <p className="text-sm flex items-center gap-2 pt-3 border-t border-[var(--border)]" style={{ color: 'var(--success)' }}>
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span>{consentState === 'done' ? 'Согласие записано.' : 'Согласие на обработку данных подтверждено вами.'}</span>
              </p>
            )}

            <div className="flex flex-wrap gap-3 text-sm">
              {view.kind === 'stay_request' ? (
                <>
                  {view.accommodation_url && (
                    <a href={view.accommodation_url} className="text-[var(--ocean)] hover:underline">Карточка объекта</a>
                  )}
                  <Link href="/accommodations" className="text-[var(--ocean)] hover:underline">Жильё</Link>
                </>
              ) : (
                <Link href={SHELF[view.consent_purpose === 'stay' ? 'operator' : view.consent_purpose].href} className="text-[var(--ocean)] hover:underline">
                  {SHELF[view.consent_purpose === 'stay' ? 'operator' : view.consent_purpose].label}
                </Link>
              )}
              <Link href="/legal/privacy" className="text-[var(--ocean)] hover:underline">Политика конфиденциальности</Link>
            </div>
          </div>
        )}
        {view && view.kind !== 'stay_request' && view.consent_purpose === 'operator' && key && <RequestReschedule requestKey={key} />}
        {/* Переписка с адресатом заявки (1349, 1350): страница заявки и есть чат
            клиента. У запроса мест переписки нет — там свой ответ оператора. */}
        {view && (view.kind === 'stay_request' || view.kind === 'lead') && key && <RequestChat requestKey={key} />}
      </div>
    </main>
  );
}
