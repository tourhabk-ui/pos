'use client';

/**
 * Вход через MAX (бот-авторизация РФ-пользователей).
 *
 * MAX не даёт OAuth-виджета: жмём кнопку → сайт создаёт одноразовую сессию и
 * deep-link в бота → пользователь подтверждает «Старт» в MAX → бот отмечает
 * сессию → сайт опросом ловит подтверждение и логинит. Телефон не требуем.
 *
 * Env (public): NEXT_PUBLIC_MAX_LOGIN_ENABLED — 'false' чтобы спрятать кнопку (по умолчанию видна, решение владельца 20.10).
 */

import { useState, useRef, useEffect, useCallback } from 'react';
import { MaxIcon } from '@/components/shared/MessengerIcons';

interface MaxAuthResult {
  id: string;
  email: string;
  name: string;
  role: string;
  token: string;
}

interface Props {
  onAuth: (user: MaxAuthResult) => void;
  onError?: (message: string) => void;
  /** Состояние галочки согласия на ПД: шлётся с каждым опросом, сервер заводит новый аккаунт только с ним. */
  consent?: boolean;
  /** Сервер ждёт согласия для нового аккаунта; опрос не прекращается — после галочки вход завершится. */
  onConsentRequired?: (message: string) => void;
}

const POLL_MS = 2500;
const MAX_POLL_MS = 5 * 60 * 1000;

/** Открываем только ссылки на сам MAX — защита от подмены deep-link (open redirect). */
function isSafeMaxLink(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && (u.hostname === 'max.ru' || u.hostname.endsWith('.max.ru'));
  } catch {
    return false;
  }
}

export default function MaxLoginButton({ onAuth, onError, consent = false, onConsentRequired }: Props) {
  const [waiting, setWaiting] = useState(false);
  // Сервер ждёт галочку: кнопка не держит «подтвердите вход / нажмите Старт».
  const [awaitingConsent, setAwaitingConsent] = useState(false);
  const [deepLink, setDeepLink] = useState<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const startedAtRef = useRef<number>(0);
  // Опрос запущен setInterval на первом рендере — актуальную галочку берёт из ref.
  const consentRef = useRef(consent);
  useEffect(() => { consentRef.current = consent; }, [consent]);
  // Пока сервер ждёт галочку — отдельный текст; галочка снимает его без лишнего эффекта.
  const showConsentPrompt = awaitingConsent && !consent;
  // Просьбу о согласии показываем один раз за вход: опрос идёт каждые 2,5 с, и
  // повторный вызов уводил бы фокус и прокрутку у человека, который читает.
  const consentAskedRef = useRef(false);

  const stop = useCallback(() => {
    if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null; }
    setWaiting(false);
  }, []);

  useEffect(() => () => { if (timerRef.current) clearInterval(timerRef.current); }, []);

  const poll = useCallback(async (nonce: string) => {
    if (Date.now() - startedAtRef.current > MAX_POLL_MS) {
      stop();
      onError?.('Время входа истекло. Попробуйте снова.');
      return;
    }
    try {
      const res = await fetch(
        `/api/auth/max/status?nonce=${encodeURIComponent(nonce)}${consentRef.current ? '&pd_consent=1' : ''}`,
      );
      const result = await res.json();
      if (result.success && result.status === 'authenticated') {
        stop();
        onAuth(result.data as MaxAuthResult);
        return;
      }
      if (result.status === 'consent_required') {
        setAwaitingConsent(true);
        if (!consentAskedRef.current) {
          consentAskedRef.current = true;
          onConsentRequired?.(result.error || 'Чтобы создать аккаунт, отметьте согласие на обработку персональных данных.');
        }
        return;
      }
      if (result.status === 'expired' || result.status === 'invalid') {
        stop();
        onError?.('Ссылка входа устарела. Попробуйте снова.');
      }
    } catch { /* сеть моргнула — продолжаем опрос */ }
  }, [onAuth, onError, onConsentRequired, stop]);

  const handleClick = useCallback(async () => {
    setWaiting(true);
    setAwaitingConsent(false);
    consentAskedRef.current = false;
    try {
      const res = await fetch('/api/auth/max/start', { method: 'POST' });
      const result = await res.json();
      if (!res.ok || !result.success) throw new Error(result.error || 'Не удалось начать вход через MAX.');
      if (typeof result.deepLink !== 'string' || !isSafeMaxLink(result.deepLink)) {
        throw new Error('Некорректная ссылка входа.');
      }

      setDeepLink(result.deepLink);
      startedAtRef.current = Date.now();
      // Открываем бота (на телефоне — приложение MAX).
      window.open(result.deepLink, '_blank', 'noopener');

      timerRef.current = setInterval(() => poll(result.nonce), POLL_MS);
    } catch (err) {
      stop();
      onError?.(err instanceof Error ? err.message : 'Ошибка входа через MAX.');
    }
  }, [poll, stop, onError]);

  if (process.env.NEXT_PUBLIC_MAX_LOGIN_ENABLED === 'false') return null;

  return (
    <div className="flex flex-col items-center gap-2">
      <button
        type="button"
        onClick={handleClick}
        disabled={waiting}
        data-auth-action="max"
        className="w-full h-11 inline-flex items-center justify-center gap-2 rounded-[16px] border border-[var(--border-strong)] bg-[color-mix(in_srgb,var(--bg-card)_62%,transparent)] px-4 text-sm font-medium text-[var(--text-primary)] shadow-[inset_0_1px_0_color-mix(in_srgb,#ffffff_45%,transparent),0_8px_20px_rgba(0,0,0,0.07)] backdrop-blur-md transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-60"
      >
        <MaxIcon size={20} />
        {waiting ? (showConsentPrompt ? 'Отметьте согласие, вход продолжится' : 'Подтвердите вход в MAX…') : 'Войти через MAX'}
      </button>
      {waiting && !showConsentPrompt && (
        // Вход подтверждается в боте двумя нажатиями (22.10): «Старт» сам по
        // себе вход не выдаёт — бот спрашивает, вы ли входите.
        <p className="text-xs text-[var(--text-secondary)] text-center">
          В MAX нажмите «Старт», затем «Да, это я».
        </p>
      )}
      {waiting && deepLink && (
        <a
          href={deepLink}
          target="_blank"
          rel="noopener noreferrer"
          className="text-xs text-[var(--ocean)] underline"
        >
          Не открылся MAX? Нажмите здесь
        </a>
      )}
    </div>
  );
}
