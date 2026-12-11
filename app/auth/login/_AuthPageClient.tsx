'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import Logo from '@/components/shared/Logo';
import { Eye, EyeOff, User, Briefcase, Check, AlertTriangle } from 'lucide-react';
import { useAuth, MfaRequiredError } from '@/contexts/AuthContext';
import { ROLE_HUB } from '@/lib/auth/role-routes';
import TelegramLoginButton, { type TelegramUser } from './_TelegramLoginButton';
import MaxLoginButton from './_MaxLoginButton';
import { loadReferral, forgetReferral } from '@/lib/referral/link';
import { safePartnerOAuthReturn } from '@/lib/crm/partner-oauth-public';
import { safeTeamJoinReturn } from '@/lib/operators/team-join-path';
import { safePlannerReturn } from '@/lib/planner/login-gate';
import { safeLeadReturn } from '@/lib/leads/sign-in-gate';
import { validatePassword, PASSWORD_RULE_HINT } from '@/lib/auth/password-rule';
import { agentRoleOpen } from '@/lib/auth/agent-role';
import { registerRoleFromSearch } from '@/lib/auth/register-link';
import { OfferAcceptCheckbox } from '@/components/legal/OfferAcceptCheckbox';
import { OFFER_REQUIRED_TEXT, offerRequiredFor } from '@/lib/legal/offer';

type Mode = 'login' | 'register';
type UserType = 'tourist' | 'partner';

const PARTNER_ROLES = [
  { id: 'operator', label: 'Туроператор',       desc: 'Организация туров' },
  { id: 'guide',    label: 'Гид',               desc: 'Проведение экскурсий' },
  { id: 'transfer', label: 'Трансфер',          desc: 'Машина с водителем под заказ' },
  // Прокат автомобилей (23.11): машина без водителя — не трансфер и не
  // прокат снаряжения. Кабинет — раздел «Прокат» кабинета перевозчика.
  { id: 'cars',     label: 'Прокат автомобилей', desc: 'Машины без водителя' },
  { id: 'agent',    label: 'Агент',             desc: 'Продажа туров' },
  { id: 'stay',     label: 'Владелец жилья',    desc: 'Отели и гостевые дома' },
  { id: 'gear',     label: 'Прокат снаряжения', desc: 'Аренда снаряжения' },
] as const;

const INPUT = 'w-full px-3.5 py-2.5 text-sm bg-[var(--bg-primary)] border border-[var(--border)] rounded-md text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)] transition-colors';
const LABEL = 'block text-[10px] uppercase tracking-widest text-[var(--text-muted)] mb-1.5';

export default function AuthPageClient() {
  const router = useRouter();
  const { signIn, completeMfaSignIn } = useAuth();

  const [mode, setMode] = useState<Mode>('login');
  const [userType, setUserType] = useState<UserType>('tourist');
  const [partnerRoles, setPartnerRoles] = useState<string[]>([]);
  // Куда вернуть после входа. Узко: экран согласия OAuth MCP партнёра
  // (подключение Claude к CRM), страница приглашения в команду оператора
  // (CRM 2г), планер (с 14.11 он открывается только после входа) и страница
  // формы заявки (с 11.12 заявка — только после входа, lib/leads/sign-in-gate:
  // путь внутри сайта, без хоста) — открытого перенаправления быть не может,
  // всё прочее ведёт в кабинет.
  const [returnTo, setReturnTo] = useState<string | null>(null);
  // /auth/login?mode=register — прямая дорога к регистрации аккаунта (с
  // /register, где регистрируют маршрут в МЧС, #1780). Читается после
  // монтирования, чтобы не тянуть useSearchParams и Suspense на страницу входа.
  useEffect(() => {
    const search = new URLSearchParams(window.location.search);
    if (search.get('mode') === 'register') setMode('register');
    // Страница роли (/guides/join, /stays/join, /transfers/join) ведёт сюда
    // с выбранным направлением: «Партнёр» и роль уже отмечены, человеку не
    // надо искать свой пункт. Роль — из закрытого списка; проверяет её сервер.
    const linkRole = registerRoleFromSearch(window.location.search);
    if (linkRole) {
      setUserType('partner');
      setPartnerRoles([linkRole]);
    }
    const next = search.get('next');
    setReturnTo(safePartnerOAuthReturn(next) ?? safeTeamJoinReturn(next) ?? safePlannerReturn(next) ?? safeLeadReturn(next));
  }, []);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Второй шаг входа при включённом MFA — код TOTP вместо пароля.
  const [mfaPendingToken, setMfaPendingToken] = useState<string | null>(null);
  const [mfaCode, setMfaCode] = useState('');

  // Форма
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [passwordConfirm, setPasswordConfirm] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [pdConsent, setPdConsent] = useState(false);
  // Согласие на ПД для НОВОГО аккаунта через Telegram / MAX: отдельная галочка,
  // по умолчанию не отмечена (07.12 — раньше аккаунт заводился сам). Читается
  // через ref: виджет Telegram и опрос MAX держат обработчик, созданный на
  // первом рендере, и увидели бы вечное «не отмечено».
  const [messengerConsent, setMessengerConsent] = useState(false);
  const [messengerConsentError, setMessengerConsentError] = useState('');
  const messengerConsentRef = useRef(false);
  const messengerConsentInputRef = useRef<HTMLInputElement>(null);
  // Подписанные данные Telegram, которые сервер не принял из-за отсутствия
  // согласия: после галочки вход продолжается без повторного окна Telegram.
  const pendingTgRef = useRef<TelegramUser | null>(null);
  // Отметка «принимаю оферту» — только партнёру, который сторона оферты (этап 5).
  const [offerAccepted, setOfferAccepted] = useState(false);
  // Ошибка регистрации у своего поля + ссылка на блок ошибки у кнопки. Общая
  // плашка сверху формы на телефоне уезжала за экран: «Зарегистрироваться»
  // жали, сервер отвечал 400, а человек видел, что «ничего не происходит».
  const [passwordError, setPasswordError] = useState('');
  const passwordRef = useRef<HTMLInputElement>(null);
  const regErrorRef = useRef<HTMLDivElement>(null);

  const toggleRole = (roleId: string) => {
    setPartnerRoles(prev =>
      prev.includes(roleId) ? prev.filter(r => r !== roleId) : [...prev, roleId]
    );
  };

  // Шкала следует правилу сервера: пока правило не выполнено, жёлтой «почти
  // хорошо» не бывает — только красная.
  const getPasswordStrength = (pwd: string) => {
    if (!pwd) return { level: 0, color: '' };
    if (!validatePassword(pwd).valid) return { level: 1, color: 'bg-[var(--danger)]' };
    if (pwd.length < 12) return { level: 3, color: 'bg-[var(--success)]' };
    return { level: 4, color: 'bg-[var(--accent)]' };
  };

  /** Показать ошибку регистрации там, где её видно, — у кнопки, со скроллом. */
  const showRegisterError = (message: string) => {
    setError(message);
    requestAnimationFrame(() => {
      regErrorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  };

  const strength = getPasswordStrength(password);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');

    try {
      await signIn(email, password);
      const storedUser = JSON.parse(localStorage.getItem('user') ?? '{}') as { role?: string };
      const role = storedUser.role ?? 'tourist';
      router.push(returnTo ?? ROLE_HUB[role] ?? '/hub/tourist');
    } catch (err) {
      if (err instanceof MfaRequiredError) {
        setMfaPendingToken(err.mfaPendingToken);
        setError('');
        return;
      }
      setError(err instanceof Error ? err.message : 'Неверный email или пароль');
    } finally {
      setLoading(false);
    }
  };

  const handleMfaVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mfaPendingToken) return;
    setLoading(true);
    setError('');

    try {
      await completeMfaSignIn(mfaPendingToken, mfaCode);
      const storedUser = JSON.parse(localStorage.getItem('user') ?? '{}') as { role?: string };
      const role = storedUser.role ?? 'tourist';
      router.push(returnTo ?? ROLE_HUB[role] ?? '/hub/tourist');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Неверный код');
    } finally {
      setLoading(false);
    }
  };

  const cancelMfa = () => {
    setMfaPendingToken(null);
    setMfaCode('');
    setError('');
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');

    // Валидация
    setPasswordError('');

    if (!email || !password || !name) {
      showRegisterError('Заполните все обязательные поля');
      setLoading(false);
      return;
    }
    const pw = validatePassword(password);
    if (!pw.valid) {
      const msg = pw.errors.join('. ');
      setPasswordError(msg);
      showRegisterError(msg);
      setLoading(false);
      passwordRef.current?.focus();
      passwordRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    if (password !== passwordConfirm) {
      showRegisterError('Пароли не совпадают');
      setLoading(false);
      return;
    }
    if (userType === 'partner' && partnerRoles.length === 0) {
      showRegisterError('Выберите хотя бы одно направление деятельности');
      setLoading(false);
      return;
    }
    if (!pdConsent) {
      showRegisterError('Необходимо согласие на обработку персональных данных');
      setLoading(false);
      return;
    }
    const needsOffer = userType === 'partner' && offerRequiredFor(partnerRoles);
    if (needsOffer && !offerAccepted) {
      showRegisterError(OFFER_REQUIRED_TEXT);
      setLoading(false);
      return;
    }

    try {
      // Код приглашения, пойманный при входе на сайт (ReferralCapture). До этой
      // правки форма его не отправляла вовсе: `POST /api/auth/register` умеет
      // заводить строку в `referrals`, но получать код было неоткуда — и
      // реферальные ссылки не приводили ни одного реферала.
      const referralCode = loadReferral(Date.now());

      // Регистрация напрямую через API (с ролями)
      const response = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email,
          password,
          name,
          phone: phone || undefined,
          role: userType === 'tourist' ? 'tourist' : partnerRoles[0],
          roles: userType === 'tourist' ? ['tourist'] : partnerRoles,
          referralCode: referralCode ?? undefined,
          pd_consent: true,
          // Состояние галочки, а не литерал: сервер проверяет пришедшее.
          ...(needsOffer ? { offer_accepted: offerAccepted } : {}),
        }),
      });

      // Не-JSON (502 от прокси, HTML-страница) раньше ронял разбор молча.
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.success) {
        throw new Error(
          result?.error || `Ошибка регистрации (код ${response.status}). Попробуйте ещё раз.`
        );
      }
      // Код израсходован. Не стираем при неудачной регистрации: человек
      // поправит пароль и попробует снова, приглашение при этом не должно
      // пропадать.
      if (referralCode) forgetReferral();

      // Сохраняем в localStorage для AuthContext
      const userData = {
        ...result.user,
        token: result.token,
        preferences: {},
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      localStorage.setItem('user', JSON.stringify(userData));

      // Редирект в кабинет главной роли. Исключение — приглашение в команду
      // оператора: ради него человек и заводил аккаунт, и принять его надо
      // сразу. Экран согласия OAuth новому аккаунту без кабинета ничего не
      // даст — туда, как раньше, не ведём.
      const primaryRole = userType === 'tourist' ? 'tourist' : partnerRoles[0] ?? 'operator';
      // Полная загрузка, а не router.push: AuthContext держит user=null и
      // закэшированное «гость» — клиентский переход приводил в кабинет, и
      // его страж тут же отправлял на /auth/login?from=… (20.10, прод).
      window.location.assign(safeTeamJoinReturn(returnTo) ?? safePlannerReturn(returnTo) ?? safeLeadReturn(returnTo) ?? ROLE_HUB[primaryRole] ?? '/hub/tourist');
    } catch (err) {
      showRegisterError(
        err instanceof TypeError
          ? 'Нет связи с сервером. Проверьте интернет и попробуйте ещё раз.'
          : err instanceof Error ? err.message : 'Ошибка регистрации'
      );
    } finally {
      setLoading(false);
    }
  };

  const resetForm = () => {
    setEmail('');
    setPassword('');
    setPasswordConfirm('');
    setName('');
    setPhone('');
    setPartnerRoles([]);
    setError('');
  };

  const switchMode = (newMode: Mode) => {
    // Нажатие на УЖЕ активную закладку не должно стирать введённое: человек
    // видит свою почту и пароль исчезнувшими без всякой причины.
    if (newMode === mode) return;
    setMode(newMode);
    resetForm();
  };

  // Вход через MAX/Telegram (03.11): полная загрузка, а не router.push —
  // AuthContext держит user=null и закэшированное «гость», и страж кабинета
  // (HubLayout) тут же возвращал на /auth/login: вход «не происходил», хотя
  // сессия уже выдана. Тот же приём, что у регистрации (#2622). И в кабинет
  // своей роли, а не всегда туриста.
  const goToCabinet = (role: string | undefined) => {
    window.location.assign(returnTo ?? (role ? ROLE_HUB[role] : undefined) ?? '/hub/tourist');
  };

  const askMessengerConsent = (message: string) => {
    setMessengerConsentError(message);
    messengerConsentInputRef.current?.focus();
    messengerConsentInputRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
  };

  const handleTelegramAuth = async (tgUser: TelegramUser) => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/auth/telegram', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // Состояние галочки, а не литерал: сервер заводит новый аккаунт только
        // при `pd_consent: true`; поле не входит в подпись Telegram.
        body: JSON.stringify(messengerConsentRef.current ? { ...tgUser, pd_consent: true } : tgUser),
      });
      const result = await res.json();
      if (result?.code === 'consent_required') {
        pendingTgRef.current = tgUser;
        askMessengerConsent(result.error || 'Чтобы создать аккаунт, отметьте согласие на обработку персональных данных.');
        return;
      }
      if (!res.ok || !result.success) throw new Error(result.error || 'Ошибка Telegram входа');

      pendingTgRef.current = null;
      const userData = { ...result.data, preferences: {}, createdAt: new Date(), updatedAt: new Date() };
      localStorage.setItem('user', JSON.stringify(userData));
      goToCabinet(result.data?.role);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка входа через Telegram');
    } finally {
      setLoading(false);
    }
  };

  const handleMessengerConsentChange = (checked: boolean) => {
    messengerConsentRef.current = checked;
    setMessengerConsent(checked);
    if (!checked) return;
    setMessengerConsentError('');
    // Telegram уже подтвердил человека, но сервер ждал согласия — продолжаем.
    const pending = pendingTgRef.current;
    if (pending) {
      pendingTgRef.current = null;
      void handleTelegramAuth(pending);
    }
  };

  const handleMaxAuth = (maxUser: { id: string; email: string; name: string; role: string; token: string }) => {
    // Статус-эндпоинт уже выдал JWT + куку — осталось сохранить профиль и увести в ЛК.
    const userData = { ...maxUser, preferences: {}, createdAt: new Date(), updatedAt: new Date() };
    localStorage.setItem('user', JSON.stringify(userData));
    goToCabinet(maxUser.role);
  };

  return (
    <main className="min-h-screen bg-[var(--bg-primary)] py-12 px-4">
      <div className="max-w-md mx-auto">
        {/* Header */}
        <div className="text-center mb-6">
          {/* Бренд — тот же, что в шапке платформы: «Ведар» и логотип-хребет.
              Старое имя и старый логотип на входе читались как чужой сайт (#1780). */}
          <Link href="/" className="inline-flex items-center justify-center mb-3 text-[var(--text-primary)]" aria-label="Ведар — на главную">
            <Logo size={40} />
          </Link>
          <h1 className="font-playfair text-2xl font-bold text-[var(--text-primary)]">Ведар</h1>
          <p className="text-sm text-[var(--text-muted)] mt-1">Туристическая платформа Камчатки</p>
        </div>

        {/* Mode Toggle.
            type="button" обязателен: у <button> без type род по умолчанию —
            submit, и такая закладка отправляет ближайшую форму. Здесь она
            рисуется рядом с формами, но стоит переставить разметку — и
            переключатель начнёт логинить или регистрировать, ничего об этом не
            сказав. Род кнопки объявляется явно, а не выводится из вёрстки.
            Сторож: tests/unit/auth-tabs-not-submit.test.tsx. */}
        <div className="flex gap-1 mb-6 bg-[var(--bg-card)] border border-[var(--border)] rounded-lg p-1">
          {(['login', 'register'] as const).map(m => (
            <button
              key={m}
              type="button"
              onClick={() => switchMode(m)}
              className={`flex-1 py-2 rounded-md text-sm font-medium transition-colors ${
                mode === m
                  ? 'bg-[var(--accent)] text-white'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {m === 'login' ? 'Вход' : 'Регистрация'}
            </button>
          ))}
        </div>

        {/* Error (у регистрации — свой блок у кнопки) */}
        {error && mode !== 'register' && (
          <div className="mb-4 px-4 py-3 bg-[var(--danger)]/10 border border-[var(--danger)]/30 rounded-md text-sm text-[var(--danger)]">
            {error}
          </div>
        )}

        {/* LOGIN FORM */}
        {mode === 'login' && !mfaPendingToken && (
          <form onSubmit={handleLogin} className="bg-[var(--bg-card)] border border-[var(--border)] rounded-lg p-6 space-y-4">
            <div>
              <label htmlFor="login-email" className={LABEL}>Email</label>
              <input
                id="login-email"
                type="email"
                required
                value={email}
                onChange={e => setEmail(e.target.value)}
                className={INPUT}
                placeholder="your@email.com"
              />
            </div>

            <div>
              <label htmlFor="login-password" className={LABEL}>Пароль</label>
              <div className="relative">
                <input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  className={INPUT}
                  placeholder="Введите пароль"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 bg-[var(--accent)] text-white text-sm font-medium rounded-md hover:opacity-90 disabled:opacity-50 transition-opacity"
            >
              {loading ? 'Вход...' : 'Войти'}
            </button>

            {/* Сброс пароля — отдельная страница, а не ещё одна форма здесь:
                у партнёра с временным паролем от администратора это
                единственный путь, если временный потерян. */}
            <Link
              href="/auth/forgot-password"
              className="block text-center text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors"
            >
              Забыли пароль?
            </Link>
          </form>
        )}

        {/* MFA CODE STEP */}
        {mode === 'login' && mfaPendingToken && (
          <form onSubmit={handleMfaVerify} className="bg-[var(--bg-card)] border border-[var(--border)] rounded-lg p-6 space-y-4">
            <div>
              <p className="text-sm text-[var(--text-primary)] mb-1">Код подтверждения</p>
              <p className="text-xs text-[var(--text-muted)]">Введите 6-значный код из приложения-аутентификатора</p>
            </div>

            <div>
              <label htmlFor="mfa-code" className={LABEL}>Код</label>
              <input
                id="mfa-code"
                type="text"
                inputMode="numeric"
                pattern="\d{6}"
                maxLength={6}
                required
                autoFocus
                value={mfaCode}
                onChange={e => setMfaCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                className={`${INPUT} text-center tracking-[0.5em] text-lg`}
                placeholder="000000"
              />
            </div>

            <button
              type="submit"
              disabled={loading || mfaCode.length !== 6}
              className="w-full py-2.5 bg-[var(--accent)] text-white text-sm font-medium rounded-md hover:opacity-90 disabled:opacity-50 transition-opacity"
            >
              {loading ? 'Проверка...' : 'Подтвердить'}
            </button>

            <button
              type="button"
              onClick={cancelMfa}
              className="w-full text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors"
            >
              Назад ко входу
            </button>
          </form>
        )}

        {/* REGISTER FORM */}
        {mode === 'register' && (
          <form onSubmit={handleRegister} className="space-y-4">
            {/* User Type Selection */}
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                aria-pressed={userType === 'tourist'}
                onClick={() => setUserType('tourist')}
                className={`flex flex-col items-center gap-2 p-4 rounded-lg border transition-colors ${
                  userType === 'tourist'
                    ? 'bg-[var(--accent)]/10 border-[var(--accent)] text-[var(--accent)]'
                    : 'bg-[var(--bg-card)] border-[var(--border)] text-[var(--text-secondary)] hover:border-[var(--text-muted)]'
                }`}
              >
                <User className="w-6 h-6" />
                <div className="text-center">
                  <div className="text-sm font-medium">Путешественник</div>
                  <div className="text-[10px] text-[var(--text-muted)]">Ищу туры</div>
                </div>
              </button>

              <button
                type="button"
                aria-pressed={userType === 'partner'}
                onClick={() => setUserType('partner')}
                className={`flex flex-col items-center gap-2 p-4 rounded-lg border transition-colors ${
                  userType === 'partner'
                    ? 'bg-[var(--accent)]/10 border-[var(--accent)] text-[var(--accent)]'
                    : 'bg-[var(--bg-card)] border-[var(--border)] text-[var(--text-secondary)] hover:border-[var(--text-muted)]'
                }`}
              >
                <Briefcase className="w-6 h-6" />
                <div className="text-center">
                  <div className="text-sm font-medium">Партнёр</div>
                  <div className="text-[10px] text-[var(--text-muted)]">Предоставляю услуги</div>
                </div>
              </button>
            </div>

            {/* Partner Roles */}
            {userType === 'partner' && (
              <div className="bg-[var(--bg-card)] border border-[var(--border)] rounded-lg p-4">
                <p className="text-xs text-[var(--text-muted)] mb-3">Выберите направления деятельности</p>
                <div className="grid grid-cols-2 gap-2">
                  {/* Агента нет, пока роль заморожена (#3212): сервер такую
                      регистрацию всё равно отклонит, а пункт обещал бы её. */}
                  {PARTNER_ROLES.filter(role => role.id !== 'agent' || agentRoleOpen()).map(role => {
                    const selected = partnerRoles.includes(role.id);
                    return (
                      <button
                        key={role.id}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => toggleRole(role.id)}
                        className={`flex items-center gap-2 p-2.5 rounded-md border text-left transition-colors ${
                          selected
                            ? 'bg-[var(--accent)]/10 border-[var(--accent)]/40'
                            : 'bg-[var(--bg-primary)] border-[var(--border)] hover:bg-[var(--bg-hover)]'
                        }`}
                      >
                        <div className="flex-1 min-w-0">
                          <div className="text-xs font-medium text-[var(--text-primary)] truncate">{role.label}</div>
                          <div className="text-[10px] text-[var(--text-muted)] truncate">{role.desc}</div>
                        </div>
                        {selected && <Check className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Form Fields */}
            <div className="bg-[var(--bg-card)] border border-[var(--border)] rounded-lg p-6 space-y-4">
              <div>
                <label htmlFor="reg-name" className={LABEL}>
                  {userType === 'tourist' ? 'Ваше имя' : 'Название компании / Имя'} *
                </label>
                <input
                  id="reg-name"
                  type="text"
                  required
                  value={name}
                  onChange={e => setName(e.target.value)}
                  className={INPUT}
                  placeholder={userType === 'tourist' ? 'Иван Петров' : 'Камчатка Тур'}
                />
              </div>

              <div>
                <label htmlFor="reg-email" className={LABEL}>Email *</label>
                <input
                  id="reg-email"
                  type="email"
                  required
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  className={INPUT}
                  placeholder="your@email.com"
                />
              </div>

              {userType === 'partner' && (
                <div>
                  <label htmlFor="reg-phone" className={LABEL}>Телефон</label>
                  <input
                    id="reg-phone"
                    type="tel"
                    value={phone}
                    onChange={e => setPhone(e.target.value)}
                    className={INPUT}
                    placeholder="+7 (999) 123-45-67"
                  />
                </div>
              )}

              <div>
                <label htmlFor="reg-password" className={LABEL}>Пароль *</label>
                <div className="relative">
                  <input
                    id="reg-password"
                    ref={passwordRef}
                    type={showPassword ? 'text' : 'password'}
                    required
                    value={password}
                    onChange={e => { setPassword(e.target.value); setPasswordError(''); }}
                    className={INPUT}
                    placeholder="Минимум 8 символов"
                    autoComplete="new-password"
                    aria-invalid={passwordError ? true : undefined}
                    aria-describedby="reg-password-hint"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                {password && (
                  <div className="mt-1.5 flex gap-1">
                    {[1, 2, 3, 4].map(level => (
                      <div
                        key={level}
                        className={`h-1 flex-1 rounded-full ${
                          level <= strength.level ? strength.color : 'bg-[var(--border)]'
                        }`}
                      />
                    ))}
                  </div>
                )}
                <p
                  id="reg-password-hint"
                  className={`text-xs mt-1 ${passwordError ? 'text-[var(--danger)]' : 'text-[var(--text-muted)]'}`}
                >
                  {passwordError || PASSWORD_RULE_HINT}
                </p>
              </div>

              {/* Повторите пароль */}
              <div>
                <label htmlFor="reg-password-confirm" className={LABEL}>Повторите пароль *</label>
                <input
                  id="reg-password-confirm"
                  type={showPassword ? 'text' : 'password'}
                  required
                  value={passwordConfirm}
                  onChange={e => setPasswordConfirm(e.target.value)}
                  className={INPUT}
                  placeholder="Повторите пароль"
                  autoComplete="new-password"
                />
                {passwordConfirm && password !== passwordConfirm && (
                  <p className="text-xs text-[var(--danger)] mt-1">Пароли не совпадают</p>
                )}
              </div>

              {/* Consent 152-ФЗ */}
              <label className="flex items-start gap-2.5 cursor-pointer group">
                <input
                  type="checkbox"
                  checked={pdConsent}
                  onChange={e => setPdConsent(e.target.checked)}
                  className="mt-0.5 w-4 h-4 rounded border-[var(--border)] accent-[var(--accent)] cursor-pointer shrink-0"
                />
                <span className="text-xs text-[var(--text-secondary)] leading-relaxed">
                  Даю согласие на{' '}
                  <Link href="/legal/privacy" target="_blank" className="text-[var(--ocean)] hover:underline">
                    обработку персональных данных
                  </Link>{' '}
                  в соответствии с 152-ФЗ
                </span>
              </label>

              {/* Оферта — партнёру, чьи услуги платформа размещает (этап 5 плана готовности) */}
              {userType === 'partner' && offerRequiredFor(partnerRoles) && (
                <OfferAcceptCheckbox checked={offerAccepted} onChange={setOfferAccepted} id="register-offer-accept" required />
              )}

              {error && (
                <div
                  ref={regErrorRef}
                  role="alert"
                  data-testid="register-error"
                  className="px-4 py-3 bg-[var(--danger)]/10 border border-[var(--danger)]/30 rounded-md text-sm text-[var(--danger)]"
                >
                  {error}
                </div>
              )}

              {/* Кнопка не гасится без галочки: нажатие всегда даёт ответ —
                  ошибку про согласие рядом с кнопкой. */}
              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 bg-[var(--accent)] text-white text-sm font-medium rounded-md hover:opacity-90 disabled:opacity-50 transition-opacity"
              >
                {loading ? 'Регистрация...' : 'Зарегистрироваться'}
              </button>
            </div>
          </form>
        )}

        {/* Telegram Login */}
        <div className="mt-4">
          <div className="flex items-center gap-3 my-4">
            <div className="flex-1 h-px bg-[var(--border)]" />
            <span className="text-xs text-[var(--text-muted)]">или</span>
            <div className="flex-1 h-px bg-[var(--border)]" />
          </div>
          {/* Согласие на ПД для нового аккаунта через мессенджер: текст — как у
              регистрации по почте. Не отмечено по умолчанию; без него сервер
              аккаунт не создаёт (существующий аккаунт входит и без галочки). */}
          <label htmlFor="messenger-pd-consent" className="flex items-center gap-2.5 min-h-[44px] cursor-pointer group">
            <input
              ref={messengerConsentInputRef}
              id="messenger-pd-consent"
              type="checkbox"
              checked={messengerConsent}
              onChange={e => handleMessengerConsentChange(e.target.checked)}
              data-testid="messenger-pd-consent"
              aria-invalid={messengerConsentError ? true : undefined}
              aria-describedby={messengerConsentError ? 'messenger-pd-consent-error' : undefined}
              className="w-4 h-4 rounded border-[var(--border)] accent-[var(--accent)] cursor-pointer shrink-0"
            />
            <span className="text-xs text-[var(--text-secondary)] leading-relaxed">
              Даю согласие на{' '}
              {/* min-h + отрицательный margin: площадь нажатия ≥44 px, визуальный размер текста не меняется. */}
              <Link href="/legal/privacy" target="_blank" className="text-[var(--ocean)] hover:underline inline-flex items-center min-h-[44px] -my-3">
                обработку персональных данных
              </Link>{' '}
              в соответствии с 152-ФЗ
            </span>
          </label>
          {messengerConsentError && (
            <div
              id="messenger-pd-consent-error"
              role="alert"
              data-testid="messenger-pd-consent-error"
              className="mb-2 px-4 py-3 flex items-start gap-2 border border-[var(--warning)] rounded-md text-sm text-[var(--text-primary)] [background-color:color-mix(in_srgb,var(--warning)_10%,transparent)]"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[var(--warning)]" aria-hidden="true" />
              {messengerConsentError}
            </div>
          )}
          <TelegramLoginButton onAuth={handleTelegramAuth} />
          <p className="text-[10px] text-center text-[var(--text-muted)] mt-2">
            Аккаунт создаётся после вашего согласия
          </p>
          <div className="mt-3">
            <MaxLoginButton
              onAuth={handleMaxAuth}
              onError={setError}
              consent={messengerConsent}
              onConsentRequired={askMessengerConsent}
            />
          </div>
        </div>

        {/* Footer */}
        <div className="mt-6 text-center">
          <Link href="/" className="text-xs text-[var(--text-muted)] hover:text-[var(--text-secondary)] transition-colors">
            Вернуться на главную
          </Link>
        </div>
      </div>
    </main>
  );
}
