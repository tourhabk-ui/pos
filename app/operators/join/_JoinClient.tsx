'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Header } from '@/components/layout/Header';
import { Check, ArrowRight, Eye, EyeOff } from 'lucide-react';
import { validatePassword, PASSWORD_RULE_HINT } from '@/lib/auth/password-rule';
import { JOIN_PAGES } from '@/lib/partners/join-pages';
import { OfferAcceptCheckbox } from '@/components/legal/OfferAcceptCheckbox';
import { OFFER_REQUIRED_TEXT } from '@/lib/legal/offer';
import { directPaymentShort } from '@/lib/legal/operator-terms';

/** Цифра маршрутов приходит с сервера из базы; нет её — пункта нет (#1804). */
// Условие об оплате — из модуля условий оператора (#3962): нет строки, когда платформа принимает оплату.
// Список собирается при отрисовке: выключатель читается тогда же, когда и у остальных экранов.
const joinPerks = (): string[] => [
  directPaymentShort(),
  'Личный кабинет с календарём и аналитикой',
  'Автоматические уведомления о бронированиях',
  'Поддержка команды при настройке',
].filter((perk): perk is string => perk !== null);

const INP = 'w-full px-3.5 py-2.5 text-sm bg-[var(--bg-primary)] border border-[var(--border)] rounded-md text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)] transition-colors';
const LBL = 'block text-[10px] uppercase tracking-widest text-[var(--text-muted)] mb-1.5';

export default function JoinClient({ routesLine }: { routesLine?: string | null }) {
  const PERKS = joinPerks();
  const perks = routesLine ? [PERKS[0], PERKS[1], routesLine, ...PERKS.slice(2)] : PERKS;
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [showPwd, setShowPwd] = useState(false);
  const [done, setDone] = useState(false);

  const [form, setForm] = useState({
    name: '',
    email: '',
    password: '',
    phone: '',
    telegram: '',
    pd_consent: false,
    // Отметка «принимаю оферту»: туроператор — сторона оферты (этап 5 плана готовности).
    offer_accepted: false,
  });

  function set(k: keyof typeof form, v: string | boolean) {
    setForm(f => ({ ...f, [k]: v }));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!form.pd_consent) { setError('Необходимо согласие на обработку персональных данных'); return; }
    if (!form.offer_accepted) { setError(OFFER_REQUIRED_TEXT); return; }
    // То же правило, что проверит сервер (lib/auth/password-rule). Прежнее
    // «минимум 6» пропускало пароль, который сервер затем отвергал.
    const pwd = validatePassword(form.password);
    if (!pwd.valid) { setError(pwd.errors.join('. ')); return; }

    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: form.name,
          email: form.email,
          password: form.password,
          role: 'operator',
          roles: ['operator'],
          // Контакты уходят в partners.contacts (схема регистрации). До 25.09
          // форма их собирала и не отправляла — введённое терялось молча.
          phone: form.phone.trim() || undefined,
          telegram: form.telegram.trim() || undefined,
          pd_consent: true,
          // Состояние галочки, а не литерал: сервер проверяет пришедшее.
          offer_accepted: form.offer_accepted,
        }),
      });
      const data = await res.json() as { success?: boolean; error?: string; user?: { id: string; role: string }; token?: string };

      if (!res.ok || !data.success) {
        throw new Error(data.error ?? 'Ошибка регистрации');
      }

      // Save to localStorage for AuthContext
      localStorage.setItem('user', JSON.stringify({
        ...data.user,
        token: data.token,
        preferences: {},
        createdAt: new Date(),
        updatedAt: new Date(),
      }));

      setDone(true);
      // Полная загрузка, а не router.push: мягкий переход брал закэшированный
      // ответ без cookie и уводил на /auth/login. Как во входе.
      setTimeout(() => window.location.assign('/hub/operator'), 1500);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка');
    } finally {
      setLoading(false);
    }
  }

  if (done) {
    return (
      <div className="min-h-screen bg-[var(--bg-primary)] flex items-center justify-center p-4 pt-16">
        <Header />
        <div className="text-center space-y-4">
          <div className="w-16 h-16 rounded-full flex items-center justify-center mx-auto"
            style={{ background: 'var(--success)' }}>
            <Check className="w-8 h-8 text-white" />
          </div>
          <h2 className="text-xl font-bold" style={{ color: 'var(--text-primary)' }}>
            Добро пожаловать!
          </h2>
          <p className="text-sm" style={{ color: 'var(--text-muted)' }}>
            Переходим в личный кабинет...
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[var(--bg-primary)] pt-16">
      <Header />
      <div className="max-w-5xl mx-auto px-4 py-12 grid lg:grid-cols-2 gap-12 items-start">

        {/* Left — value prop */}
        <div className="space-y-8">
          <div>
            <h1 className="text-4xl font-bold leading-tight" style={{ fontFamily: 'var(--font-playfair)', color: 'var(--text-primary)' }}>
              Разместите туры <br />
              <span style={{ color: 'var(--accent)' }}>на Камчатке</span>
            </h1>
            <p className="mt-4 text-base leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
              Платформа для туроператоров, гидов и транспортных компаний.
              Управляйте бронированиями, получайте лиды и аналитику в одном месте.
            </p>
          </div>

          <ul className="space-y-3">
            {perks.map(perk => (
              <li key={perk} className="flex items-start gap-3">
                <div className="w-5 h-5 rounded-full flex items-center justify-center shrink-0 mt-0.5"
                  style={{ background: 'var(--success)' }}>
                  <Check className="w-3 h-3 text-white" />
                </div>
                <span className="text-sm" style={{ color: 'var(--text-secondary)' }}>{perk}</span>
              </li>
            ))}
          </ul>

          {/* Эта форма — для туроператора. Гиду, хозяину жилья и перевозчику —
              свои страницы: у каждой роли свой кабинет (23.11, этап 3a). */}
          <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
            Не туроператор?{' '}
            {Object.values(JOIN_PAGES).map((page, i) => (
              <span key={page.path}>
                {i > 0 && ' · '}
                <Link href={page.path} className="hover:underline" style={{ color: 'var(--ocean)' }}>
                  {page.linkLabel}
                </Link>
              </span>
            ))}
          </p>

          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            Уже есть аккаунт?{' '}
            <Link href="/auth/login" className="hover:underline" style={{ color: 'var(--ocean)' }}>
              Войдите здесь
            </Link>
          </p>
        </div>

        {/* Right — form */}
        <div className="ds-card p-8">
          <h2 className="text-xl font-bold mb-6" style={{ color: 'var(--text-primary)' }}>
            Создать аккаунт
          </h2>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="join-name" className={LBL}>Название компании / ваше имя</label>
              <input
                id="join-name"
                name="name"
                autoComplete="organization"
                type="text"
                value={form.name}
                onChange={e => set('name', e.target.value)}
                className={INP}
                placeholder="Камчатская рыбалка — Иван Петров"
                required
                minLength={2}
              />
            </div>

            <div>
              <label htmlFor="join-email" className={LBL}>Email</label>
              <input
                id="join-email"
                name="email"
                autoComplete="email"
                type="email"
                value={form.email}
                onChange={e => set('email', e.target.value)}
                className={INP}
                placeholder="operator@example.com"
                required
              />
            </div>

            <div>
              <label htmlFor="join-password" className={LBL}>Пароль</label>
              <div className="relative">
                <input
                  id="join-password"
                  name="password"
                  autoComplete="new-password"
                  type={showPwd ? 'text' : 'password'}
                  value={form.password}
                  onChange={e => set('password', e.target.value)}
                  className={INP + ' pr-10'}
                  placeholder={PASSWORD_RULE_HINT}
                  required
                  minLength={8}
                />
                <button
                  type="button"
                  onClick={() => setShowPwd(p => !p)}
                  aria-label={showPwd ? 'Скрыть пароль' : 'Показать пароль'}
                  aria-pressed={showPwd}
                  className="absolute right-3 top-1/2 -translate-y-1/2"
                  style={{ color: 'var(--text-muted)' }}
                >
                  {showPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div>
              <label htmlFor="join-phone" className={LBL}>Телефон <span style={{ color: 'var(--text-muted)' }}>(необязательно)</span></label>
              <input
                id="join-phone"
                name="phone"
                autoComplete="tel"
                type="tel"
                value={form.phone}
                onChange={e => set('phone', e.target.value)}
                className={INP}
                placeholder="+7 900 000-00-00"
              />
            </div>

            <div>
              <label htmlFor="join-telegram" className={LBL}>Telegram <span style={{ color: 'var(--text-muted)' }}>(необязательно)</span></label>
              <input
                id="join-telegram"
                name="telegram"
                autoComplete="username"
                type="text"
                value={form.telegram}
                onChange={e => set('telegram', e.target.value)}
                className={INP}
                placeholder="@username"
              />
            </div>

            {/* PD consent */}
            <label className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                name="pd_consent"
                required
                checked={form.pd_consent}
                onChange={(e) => set('pd_consent', e.target.checked)}
                className="w-4 h-4 shrink-0 mt-0.5 rounded cursor-pointer"
                style={{ accentColor: 'var(--accent)' }}
              />
              <span className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                Я согласен на{' '}
                <Link href="/legal/privacy" className="hover:underline" style={{ color: 'var(--ocean)' }}>
                  обработку персональных данных
                </Link>
              </span>
            </label>

            <OfferAcceptCheckbox checked={form.offer_accepted} onChange={(v) => set('offer_accepted', v)} id="join-offer-accept" required />

            {error && (
              <p className="text-sm px-3 py-2 rounded-md" style={{ background: 'var(--danger)/10', color: 'var(--danger)' }}>
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full ds-btn ds-btn-primary flex items-center justify-center gap-2 py-3"
            >
              {loading ? (
                <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
              ) : (
                <>
                  Зарегистрироваться
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
