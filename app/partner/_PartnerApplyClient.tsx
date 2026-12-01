'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Check } from 'lucide-react';
import { BUSINESS_TYPES } from '@/lib/partners/application';
import { JOIN_COMMON, ROLE_ENTRY_LINKS } from '@/lib/partners/join-pages';
import { PD_CONSENT_PARTNER_APPLY_TEXT, PD_CONSENT_POLICY_URL } from '@/lib/legal/pd-consent';

/*
 * Только то, что платформа делает на деле (правило текстов lib/partners/join-pages):
 * ни комиссии и процентов, ни чисел людей, ни сроков. Статус площадки —
 * одной фразой с остальными страницами партнёров (JOIN_COMMON.status).
 */
const GETS = [
  // lib/notifications/lead-notify: заявки с сайта и из чата Кузьмича.
  'Заявки туристов с сайта vedarai.ru и из чата Кузьмича',
  // app/api/mcp: каталог открыт ИИ-помощникам по MCP.
  'Ваши туры видят ИИ-помощники, подключённые к каталогу Ведара (MCP)',
  // lib/requests/chat-answer: ответ кнопками в мессенджере.
  'Ответ на заявку кнопками в MAX или Telegram',
  // JOIN_COMMON.steps: карточку на сайт ставит администратор.
  'Карточка на сайте — после проверки администратором',
];

const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'] as const;

/** UTM из адреса — читаются в момент отправки, без лишнего состояния. */
function readUtm(): Record<string, string> {
  const p = new URLSearchParams(window.location.search);
  const u: Record<string, string> = {};
  for (const k of UTM_KEYS) {
    const v = p.get(k);
    if (v) u[k] = v.slice(0, 100);
  }
  return u;
}

export default function PartnerApplyClient() {
  const [form, setForm] = useState({
    company: '', business_type: '', contact_name: '', contact: '', wants: '', website: '', pd_consent: false,
  });
  const [state, setState] = useState<'idle' | 'sending' | 'done'>('idle');
  const [error, setError] = useState('');

  const set = (k: keyof typeof form, v: string | boolean) => setForm(f => ({ ...f, [k]: v }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!form.pd_consent) { setError('Необходимо согласие на обработку персональных данных'); return; }
    setState('sending'); setError('');
    try {
      const res = await fetch('/api/partner-applications', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, wants: form.wants || undefined, utm: readUtm(), pd_consent: true }),
      });
      const data = await res.json().catch(() => ({})) as { success?: boolean; error?: string };
      if (!res.ok || !data.success) throw new Error(data.error ?? 'Не удалось отправить заявку');
      setState('done');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось отправить заявку');
      setState('idle');
    }
  }

  return (
    <>
      <div className="max-w-5xl mx-auto px-4 pt-12 pb-10 grid lg:grid-cols-2 gap-8 lg:gap-12 items-start">
        <section className="space-y-6">
          <div>
            <p className="ds-label text-[var(--accent)] mb-3">Партнёрам</p>
            <h1 className="ds-h1 text-3xl sm:text-4xl leading-tight">Заявка на подключение к Ведару</h1>
            <p className="mt-3 text-base text-[var(--text-secondary)]">
              Оставьте контакт — мы свяжемся и обсудим подключение.
            </p>
          </div>
          <div>
            <h2 className="text-lg font-semibold mb-2">Что даёт Ведар</h2>
            <ul className="space-y-3">
              {GETS.map(g => (
                <li key={g} className="flex items-start gap-3">
                  <Check className="w-5 h-5 shrink-0 mt-0.5 text-[var(--success)]" aria-hidden="true" />
                  <span className="text-sm text-[var(--text-secondary)]">{g}</span>
                </li>
              ))}
            </ul>
          </div>
          <p className="text-sm text-[var(--text-secondary)]">{JOIN_COMMON.status}</p>
          <p className="text-sm text-[var(--text-muted)]">{JOIN_COMMON.offerNote}</p>
        </section>

        <section className="ds-card p-5 sm:p-8">
          {state === 'done' ? (
            <div className="text-center space-y-3 py-8" role="status">
              <Check className="w-10 h-10 mx-auto text-[var(--success)]" aria-hidden="true" />
              <h2 className="text-xl font-bold">Заявка принята</h2>
              <p className="text-sm text-[var(--text-muted)]">Свяжемся с вами по указанному контакту.</p>
            </div>
          ) : (
            <form onSubmit={submit} className="space-y-4">
              <h2 className="text-xl font-bold">Заявка</h2>
              <div>
                <label className="block text-sm font-medium mb-1.5" htmlFor="pa-company">Название компании или ваше имя как партнёра</label>
                <input id="pa-company" className="ds-input w-full" required minLength={2} maxLength={200}
                  value={form.company} onChange={e => set('company', e.target.value)} />
              </div>
              <div>
                <label className="block text-sm font-medium mb-1.5" htmlFor="pa-type">Вид деятельности</label>
                <select id="pa-type" className="ds-input w-full" required value={form.business_type} onChange={e => set('business_type', e.target.value)}>
                  <option value="" disabled>Выберите</option>
                  {Object.entries(BUSINESS_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium mb-1.5" htmlFor="pa-name">Контактное лицо</label>
                <input id="pa-name" className="ds-input w-full" required minLength={2} maxLength={120} autoComplete="name"
                  value={form.contact_name} onChange={e => set('contact_name', e.target.value)} />
              </div>
              <div>
                <label className="block text-sm font-medium mb-1.5" htmlFor="pa-contact">Телефон, MAX или Telegram</label>
                <input id="pa-contact" className="ds-input w-full" required minLength={5} maxLength={120}
                  value={form.contact} onChange={e => set('contact', e.target.value)} placeholder="+7 … или @username" />
              </div>
              <div>
                <label className="block text-sm font-medium mb-1.5" htmlFor="pa-wants">Что хотите подключить</label>
                <textarea id="pa-wants" className="ds-input w-full" rows={3} maxLength={1000}
                  value={form.wants} onChange={e => set('wants', e.target.value)} placeholder="Туры, жильё, прокат, трансфер…" />
              </div>
              {/* Ловушка для ботов: человек это поле не видит. */}
              <div aria-hidden="true" style={{ position: 'absolute', left: '-10000px', width: 1, height: 1, overflow: 'hidden' }}>
                <label htmlFor="pa-website">Сайт</label>
                <input id="pa-website" tabIndex={-1} autoComplete="off" value={form.website} onChange={e => set('website', e.target.value)} />
              </div>
              <label className="flex items-start gap-3 text-sm text-[var(--text-secondary)]">
                <input type="checkbox" className="mt-1 w-4 h-4" checked={form.pd_consent} onChange={e => set('pd_consent', e.target.checked)} required />
                <span>
                  {PD_CONSENT_PARTNER_APPLY_TEXT}.{' '}
                  <Link href={PD_CONSENT_POLICY_URL} className="underline text-[var(--accent)]" target="_blank">Политика конфиденциальности</Link>
                </span>
              </label>
              {error && <p className="text-sm text-[var(--danger)]" role="alert">{error}</p>}
              <button type="submit" disabled={state === 'sending'} className="ds-btn-primary w-full disabled:opacity-60">
                {state === 'sending' ? 'Отправляем…' : 'Отправить заявку'}
              </button>
            </form>
          )}
        </section>
      </div>

      <section className="max-w-5xl mx-auto px-4 pb-20">
        <h2 className="ds-label mb-3">Или зарегистрируйтесь сами</h2>
        <ul className="flex flex-wrap gap-3">
          {ROLE_ENTRY_LINKS.map(l => (
            <li key={l.href}><Link href={l.href} className="ds-btn ds-btn-secondary">{l.label}</Link></li>
          ))}
        </ul>
      </section>
    </>
  );
}
