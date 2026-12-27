'use client';

import { useEffect, useRef, useState } from 'react';
import { leadPhoneProblem } from '@/lib/leads/lead-phone';
import Link from 'next/link';
import { Phone, User, Send, CheckCircle, MessageCircle, ArrowLeft, Bot, Sparkles } from 'lucide-react';
import { PdConsentCheckbox } from '@/components/legal/PdConsentCheckbox';
import { RecontactConsentCheckbox } from '@/components/legal/RecontactConsentCheckbox';
import { logSwallowedFailure } from '@/lib/observability/swallowed';
import { trackLeadSuccess } from '@/lib/analytics/lead-tracking';
import { funnelBeacon } from '@/lib/funnel/beacon';
import { getSourceData } from '@/hooks/useSourceTracker';
import { LeadContactVerify, parseLeadVerify } from '@/components/leads/LeadContactVerify';
import type { LeadVerifyLinks } from '@/lib/leads/contact-verify';
import { goToLeadLogin, takeLeadDraft } from '@/lib/leads/lead-draft';
import { LeadLoginHint } from '@/components/leads/LeadLoginHint';
import { TOUR_SELECTION_FORM_TOOL, toolParam } from '@/lib/webmcp/form-attrs';
import { useWebMcpFormSync } from '@/hooks/use-webmcp-form-sync';

const RESUME_STORAGE_KEY = 'vedar-request-resume';

/** Поля, которые агент WebMCP может заполнить: по `name`, без галочек согласия. */
const WEBMCP_FIELDS = ['name', 'phone', 'comment'] as const;

const BOT_URL = 'https://t.me/kuzmichai_bot?start=lead';

type State = 'idle' | 'sending' | 'done' | 'error';

/**
 * Что происходит с заявкой — словами того, что делает код (#3955). До 30.11
 * здесь стояло «подбирает 3 лучших тура», «менеджер перезванивает в течение
 * часа» и «за 15 секунд»: ни срока, ни звонка, ни числа туров код не держит.
 * На деле (POST /api/leads → lib/leads/create, lib/services/operators/
 * lead-processor.service, CLAUDE.md §23):
 *   - заявку без адресата видят администратор Ведара и компании на витрине;
 *   - имя и телефон открываются компании, которая взяла заявку: в кабинете
 *     они скрыты до взятия, и очередь (app/api/cron/leads-followup) с 11.12
 *     шлёт компаниям сообщение без них. До 11.12 очередь слала их в MAX
 *     следующему оператору без взятия, и слова формы писались под это: те же,
 *     что у галочки согласия (PD_CONSENT_TEXT, «operators»), а не «только
 *     когда возьмёт». 11.12 слова формы не менялись: они шире того, что
 *     делает код, и совпадают с текстом согласия;
 *   - ИИ разбирает пожелания и подбирает к заявке до трёх туров из каталога;
 *   - у заявки с этой страницы есть только телефон: предложение письмом или в
 *     Telegram (lib/leads/proposal-delivery) ей не уходит, ответ — по
 *     телефону. Срока ответа код не держит.
 */
const STEPS = [
  { n: 1, label: 'Заявку видят администратор Ведара и компании на витрине' },
  { n: 2, label: 'ИИ подбирает к ней до трёх туров из каталога' },
  { n: 3, label: 'Ответ — по телефону, который вы оставили: от оператора или администратора' },
];

export default function RequestClient() {
  const [name, setName]   = useState('');
  // Подтверждение контакта (1551): до него заявка только у менеджера Ведара.
  const [leadVerify, setLeadVerify] = useState<LeadVerifyLinks | null>(null);
  const [phone, setPhone] = useState('');
  const [comment, setComment] = useState('');
  const [state, setState] = useState<State>('idle');
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [pdConsent, setPdConsent] = useState(false);
  // Вернулись со входа — поля формы на месте (lib/leads/lead-draft).
  useEffect(() => {
    const d = takeLeadDraft('request');
    if (!d) return;
    if (d.name) setName(d.name);
    if (d.phone) setPhone(d.phone);
    if (d.comment) setComment(d.comment);
  }, []);
  // WebMCP (lib/webmcp/form-attrs): агент в браузере заполняет поля, согласие и
  // отправка — за человеком. Что он вписал, перечитывается в состояние.
  const formRef = useRef<HTMLFormElement>(null);
  useWebMcpFormSync(formRef, WEBMCP_FIELDS, (v) => {
    if (v.name) setName(v.name);
    if (v.phone) setPhone(v.phone);
    if (v.comment) setComment(v.comment);
  });
  // Возврат брошенной заявки (01.11): отдельная галочка, по умолчанию снята;
  // видна только вошедшему с MAX или Telegram. Черновик — только текст пожелания.
  const [recontactEligible, setRecontactEligible] = useState(false);
  const [recontact, setRecontact] = useState(false);
  const draftToken = useRef<string | null>(null);
  // Маяк воронки (#3951): первое касание формы — lead_start, один раз за показ.
  // Касание — фокус или изменение поля, а не прокрутка над формой.
  const leadStarted = useRef(false);
  const markLeadStart = () => {
    if (leadStarted.current) return;
    leadStarted.current = true;
    funnelBeacon('lead_start', 'request');
  };

  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(RESUME_STORAGE_KEY);
      if (raw) {
        const r = JSON.parse(raw) as { token?: string; comment?: string };
        if (r.token) draftToken.current = r.token;
        if (r.comment) setComment(r.comment);
        sessionStorage.removeItem(RESUME_STORAGE_KEY);
      }
    } catch (e) { logSwallowedFailure('request', 'чтение черновика из sessionStorage', e); }
    fetch('/api/request-drafts', { credentials: 'same-origin' })
      .then(r => (r.ok ? r.json() : null))
      .then(j => setRecontactEligible(!!j?.eligible))
      .catch(e => logSwallowedFailure('request', 'GET /api/request-drafts', e));
  }, []);

  // Сохраняем черновик, только когда галочка стоит (или её сняли — это отзыв).
  useEffect(() => {
    if (!recontactEligible || state !== 'idle') return;
    if (!recontact && !draftToken.current) return;
    const t = setTimeout(() => {
      fetch('/api/request-drafts', {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'save', token: draftToken.current, comment: comment.trim(), title: null, recontact_consent: recontact }),
      }).then(r => (r.ok ? r.json() : null)).then(j => { if (j?.token) draftToken.current = j.token; }).catch(e => logSwallowedFailure('request', 'сохранение черновика', e));
    }, 800);
    return () => clearTimeout(t);
  }, [recontact, comment, recontactEligible, state]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !phone.trim() || !pdConsent) return;
    const phoneProblem = leadPhoneProblem(phone);
    setPhoneError(phoneProblem);
    if (phoneProblem) return;
    setState('sending');
    try {
      const res = await fetch('/api/leads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          phone: phone.trim(),
          comment: comment.trim() || undefined,
          source_url: typeof window !== 'undefined' ? window.location.href : '/request',
          // Откуда человек пришёл в этом визите (#4237): домен и метки ссылки.
          source_data: { source: 'request_page', ...getSourceData() },
          pd_consent: true,
          pd_consent_purpose: 'operators',
        }),
      });
      // Без входа заявку не отправить (слово владельца 14.12): введённое — в
      // черновик вкладки, на экран входа и обратно сюда.
      if (res.status === 401) { goToLeadLogin('request', { name, phone, comment }); return; }
      if (res.ok) setLeadVerify(parseLeadVerify(await res.json().catch(() => null)));
      setState(res.ok ? 'done' : 'error');
      if (res.ok) trackLeadSuccess('request_page');
      if (res.ok && draftToken.current) {
        void fetch('/api/request-drafts', {
          method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'submitted', token: draftToken.current }),
        }).catch(e => logSwallowedFailure('request', 'отметка «отправлена»', e));
      }
    } catch {
      setState('error');
    }
  };

  const lbl = 'block mb-1 text-sm font-medium text-[var(--text-primary)]';
  const inp = 'w-full px-4 py-3 rounded-lg text-sm border outline-none transition-all focus:ring-1 focus:ring-[var(--accent)] bg-[var(--bg-primary)] border-[var(--border)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]';

  return (
    <main className="flex-1 flex flex-col pt-20 pb-12 px-5">
      <div className="max-w-5xl w-full mx-auto">

        {/* Back */}
        <Link href="/"
          className="inline-flex items-center gap-1.5 text-sm text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors mb-4 md:mb-10">
          <ArrowLeft className="w-4 h-4" /> Главная
        </Link>

        {/*
          На телефоне порядок другой: заголовок, СРАЗУ форма, потом шаги и
          чат. Аудит 10.11: на 500×900 первое поле начиналось на 868 px — под
          тремя шагами и карточкой чата, то есть за первым экраном. С md
          раскладка прежняя: слева описание и шаги, справа форма.
        */}
        <div className="grid md:grid-cols-2 gap-6 md:gap-x-10 md:gap-y-0 lg:gap-x-16 items-start">

          {/* Заголовок */}
          <div className="md:col-start-1 md:row-start-1">
            <p className="text-xs font-semibold tracking-widest uppercase text-[var(--accent)] mb-3 md:mb-4">
              Персональный подбор
            </p>
            <h1 className="font-playfair text-3xl md:text-5xl font-bold text-[var(--text-primary)] leading-tight md:mb-5">
              Опишите мечту —<br />
              <span className="text-[var(--accent)]">подберём туры</span>
            </h1>
          </div>

          {/* Форма: на телефоне — вторым блоком, с md — справа на обе строки */}
          <div className="md:col-start-2 md:row-start-1 md:row-span-2 bg-[var(--bg-card)] border border-[var(--border)] rounded-lg p-5 md:p-8">

            {/* Telegram — primary CTA */}
            <a href={BOT_URL} target="_blank" rel="noopener noreferrer"
              className="flex items-center justify-center gap-2.5 w-full py-3.5 rounded-xl font-semibold text-sm text-white transition-opacity hover:opacity-90 mb-5"
              style={{ background: 'var(--ocean)' }}>
              <MessageCircle className="w-5 h-5" />
              Написать Кузьмичу в Telegram
            </a>

            <div className="flex items-center gap-3 mb-5">
              <div className="flex-1 h-px bg-[var(--border)]" />
              <span className="text-xs text-[var(--text-muted)]">или оставьте телефон</span>
              <div className="flex-1 h-px bg-[var(--border)]" />
            </div>

            {state === 'done' ? (
              <div className="text-center py-6">
                <div className="w-16 h-16 rounded-lg bg-[var(--success)]/10 flex items-center justify-center mx-auto mb-4">
                  <CheckCircle className="w-8 h-8 text-[var(--success)]" />
                </div>
                <p className="font-semibold text-[var(--text-primary)] mb-1">{leadVerify ? 'Заявка записана' : 'Заявка принята!'}</p>
                {leadVerify ? (
                  <LeadContactVerify verify={leadVerify} to="компаниям на витрине" />
                ) : (
                  <p className="text-sm text-[var(--text-muted)]">Её увидят администратор Ведара и компании на витрине. Ответят по телефону, который вы оставили.</p>
                )}
                <Link href="/" className="inline-block mt-5 text-sm text-[var(--ocean)] hover:underline">
                  Вернуться на главную
                </Link>
              </div>
            ) : (
              <form ref={formRef} onSubmit={submit} onFocusCapture={markLeadStart} onChangeCapture={markLeadStart} className="space-y-3" {...TOUR_SELECTION_FORM_TOOL}>
                {/* Подпись над каждым полем: подсказка внутри пропадала с
                    первой буквой, и человек не видел, что заполняет (аудит 10.11).
                    Подсказка осталась только примером. */}
                <div>
                  <label htmlFor="request-name" className={lbl}>Имя</label>
                  <div className="relative">
                    <User className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--text-muted)]" aria-hidden />
                    <input id="request-name" name="name" {...toolParam('Имя человека, оставляющего заявку')} type="text" value={name} onChange={e => setName(e.target.value)}
                      placeholder="Например, Анна" required autoComplete="given-name"
                      className={inp + ' pl-10'} />
                  </div>
                </div>
                <div>
                  <label htmlFor="request-phone" className={lbl}>Телефон</label>
                  <div className="relative">
                    <Phone className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--text-muted)]" aria-hidden />
                    <input id="request-phone" name="phone" {...toolParam('Телефон для ответа, например +7 900 000 00 00')} type="tel" value={phone} onChange={e => setPhone(e.target.value)}
                      placeholder="+7 900 000 00 00" required autoComplete="tel"
                      className={inp + ' pl-10'} />
                  </div>
                </div>
                <div>
                  <label htmlFor="request-comment" className={lbl}>
                    О поездке <span className="font-normal text-[var(--text-muted)]">(необязательно)</span>
                  </label>
                  <textarea id="request-comment" name="comment" {...toolParam('О поездке: что хочется увидеть, когда, сколько человек, бюджет, необязательно')} value={comment} onChange={e => setComment(e.target.value)}
                    placeholder="Например: рыбалка и вулканы, июль, двое, бюджет до 150 000 ₽"
                    rows={3}
                    className={inp + ' resize-none'} />
                </div>
                {phoneError && (
                  <p role="alert" className="text-xs text-[var(--danger)]">{phoneError}</p>
                )}
                {state === 'error' && (
                  <p className="text-xs text-[var(--danger)]">Не удалось отправить. Попробуйте ещё раз.</p>
                )}
                <PdConsentCheckbox checked={pdConsent} onChange={setPdConsent} id="pd-consent-request" purpose="operators" />
                {recontactEligible && (
                  <RecontactConsentCheckbox checked={recontact} onChange={setRecontact} id="recontact-consent-request" />
                )}
                <LeadLoginHint />
                <button type="submit" disabled={state === 'sending' || !name.trim() || !phone.trim() || !pdConsent}
                  className="w-full flex items-center justify-center gap-2 py-3.5 rounded-xl font-semibold text-sm text-white transition-opacity hover:opacity-90 disabled:opacity-50"
                  style={{ background: 'var(--accent)' }}>
                  <Send className="w-4 h-4" />
                  {state === 'sending' ? 'Отправляю...' : 'Оставить заявку'}
                </button>
              </form>
            )}
          </div>

          {/* Описание и шаги */}
          <div className="md:col-start-1 md:row-start-2">
            <p className="text-[var(--text-secondary)] text-base leading-relaxed mb-8 max-w-sm">
              Имя и телефон получат туроператоры — партнёры Ведара, для связи по заявке.
              Срок ответа мы не обещаем.
            </p>

            <div className="space-y-4 mb-10">
              {STEPS.map(s => (
                <div key={s.n} className="flex items-start gap-4">
                  <div className="w-8 h-8 rounded-lg bg-[var(--accent)]/10 flex items-center justify-center shrink-0 text-sm font-bold text-[var(--accent)]">
                    {s.n}
                  </div>
                  <p className="text-sm text-[var(--text-secondary)] pt-1.5">{s.label}</p>
                </div>
              ))}
            </div>

            {/* Telegram alternative */}
            <div className="flex items-start gap-4 p-4 bg-[var(--bg-card)] border border-[var(--border)] rounded-xl">
              <div className="w-9 h-9 rounded-lg bg-[var(--ocean)]/10 flex items-center justify-center shrink-0">
                <Bot className="w-5 h-5 text-[var(--ocean)]" />
              </div>
              <div>
                <p className="text-sm font-medium text-[var(--text-primary)] mb-1">Предпочитаете чат?</p>
                <p className="text-xs text-[var(--text-muted)] mb-2">Задайте вопрос AI-оператору напрямую.</p>
                <Link href="/kuzmich"
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--ocean)] hover:underline">
                  <Sparkles className="w-3.5 h-3.5" /> Открыть чат с Кузьмичом
                </Link>
              </div>
            </div>
          </div>

        </div>
      </div>
    </main>
  );
}
