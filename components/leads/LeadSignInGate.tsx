'use client';

/**
 * Просьба войти вместо полей формы заявки (слово владельца 11.12: «человек без
 * регистрации не может запрашивать лид потому что возможен спам», «на всех
 * страницах»). Спокойно и коротко: зачем вход и что после него человек
 * вернётся к этой же форме. Не смогли проверить вход — так и сказано: это не
 * «вы не вошли» (§4.0). Прочее на странице (SOS, 112, туры) не трогается —
 * компонент стоит только на месте полей.
 */
import { useState } from 'react';
import { LogIn, UserPlus, RefreshCw, ShieldCheck } from 'lucide-react';
import { leadLoginHref } from '@/lib/leads/sign-in-gate';
import type { LeadSignInState } from '@/hooks/use-lead-sign-in';

export const LEAD_GATE_TITLE = 'Заявку можно оставить после входа';
export const LEAD_GATE_TEXT =
  'Так мы защищаем операторов и вас от спама: заявки без аккаунта не принимаются. ' +
  'Вход займёт минуту — после него вы вернётесь к этой форме.';

interface Props {
  state: LeadSignInState;
  /**
   * Куда вернуть после входа. Не задан — текущая страница (путь и строка
   * запроса), прочитанная после монтирования.
   */
  returnPath?: string;
  /** Адрес Ведара для формы на чужом домене; на vedarai.ru — не нужен. */
  base?: string;
  /** Открыть вход в новой вкладке: окно виджета на сайте партнёра, сайт партнёра. */
  newTab?: boolean;
  className?: string;
}

export function LeadSignInGate({ state, returnPath, base = '', newTab = false, className = '' }: Props) {
  // Ссылки входа рисуются только после проверки сессии в браузере (на сервере
  // и при гидратации — «Проверяем вход…»), поэтому адрес окна читается сразу.
  const [current] = useState<string>(() =>
    typeof window === 'undefined' ? '/' : `${window.location.pathname}${window.location.search}`);
  const here = returnPath ?? current;

  if (state === 'signed_in') return null;

  if (state === 'checking') {
    return (
      <p role="status" data-lead-gate="checking" className={`text-sm text-[var(--text-muted)] ${className}`}>
        Проверяем вход…
      </p>
    );
  }

  const linkProps = newTab ? { target: '_blank', rel: 'noopener noreferrer' } : {};

  return (
    <section
      lang="ru"
      data-lead-gate={state}
      aria-labelledby="lead-gate-title"
      className={`rounded-lg border border-[var(--border)] bg-[var(--bg-card)] p-5 space-y-3 ${className}`}
    >
      <div className="flex items-start gap-3">
        <ShieldCheck className="w-5 h-5 text-[var(--ocean)] flex-shrink-0 mt-0.5" aria-hidden="true" />
        <div className="space-y-1.5">
          <p id="lead-gate-title" className="text-base font-semibold text-[var(--text-primary)] text-balance">
            {state === 'unchecked' ? 'Не смогли проверить вход' : LEAD_GATE_TITLE}
          </p>
          <p className="text-sm text-[var(--text-secondary)]">
            {state === 'unchecked'
              ? 'Сервер не ответил, вошли ли вы. Это не значит, что вы не вошли. Обновите страницу через минуту.'
              : LEAD_GATE_TEXT}
          </p>
        </div>
      </div>
      <div className="flex flex-wrap gap-3">
        {state === 'unchecked' ? (
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="ds-btn ds-btn-primary inline-flex items-center gap-2"
          >
            <RefreshCw className="w-4 h-4" aria-hidden="true" />Обновить
          </button>
        ) : (
          <>
            <a href={leadLoginHref(here, 'login', base)} {...linkProps} className="ds-btn ds-btn-primary inline-flex items-center gap-2" data-lead-gate-login>
              <LogIn className="w-4 h-4" aria-hidden="true" />Войти
            </a>
            <a href={leadLoginHref(here, 'register', base)} {...linkProps} className="ds-btn ds-btn-secondary inline-flex items-center gap-2">
              <UserPlus className="w-4 h-4" aria-hidden="true" />Зарегистрироваться
            </a>
          </>
        )}
      </div>
    </section>
  );
}
