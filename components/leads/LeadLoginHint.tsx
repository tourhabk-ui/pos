'use client';

/**
 * Строка под кнопкой формы заявки: заявку отправляют после входа (слово
 * владельца 14.12). Видна гостю, пока вход не подтверждён; вошедшему — нет.
 * Ведёт на обычный экран входа (/auth/login) с возвратом на эту страницу.
 * Не новый экран — строка в существующей форме.
 */
import { useOptionalAuth } from '@/contexts/AuthContext';
import { LEAD_LOGIN_HINT, leadLoginHref } from '@/lib/leads/login-gate';

interface Props {
  /** Свой адрес входа (виджет на чужом сайте ведёт на страницу Ведара). */
  href?: string;
  /** Открыть в новой вкладке (виджет в iframe). */
  newTab?: boolean;
  className?: string;
}

export function LeadLoginHint({ href, newTab, className }: Props) {
  const user = useOptionalAuth()?.user ?? null;
  if (user) return null;
  return (
    <p className={className ?? 'text-xs text-[var(--text-muted)] mt-2'} data-lead-login-hint="">
      {LEAD_LOGIN_HINT}{' '}
      <a
        href={href ?? '/auth/login'}
        className="text-[var(--ocean)] underline underline-offset-2 inline-flex min-h-[44px] items-center"
        {...(newTab ? { target: '_blank', rel: 'noopener' } : {})}
        onClick={href ? undefined : (e) => {
          // Возврат именно на эту страницу (с её адресом) — в момент нажатия.
          e.preventDefault();
          window.location.assign(leadLoginHref(window.location.pathname + window.location.search));
        }}
      >
        Войти
      </a>
    </p>
  );
}
