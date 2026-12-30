'use client';

/**
 * Строка у кнопки формы заявки: нужен ли вход. Видна гостю, вошедшему — нет.
 *
 * По умолчанию дверь открыта гостю (30.12), и строка говорит, что будет после
 * отправки: подтверждение контакта в боте. `door="login"` — дверь, которая без
 * входа не принимает (запрос мест, жильё, прокат, машина, /confirm): ведёт на
 * экран входа с возвратом на эту страницу. Какая дверь какая, решает сервер
 * (lib/leads/lead-session); связку держит tests/unit/lead-login-gate.test.ts.
 */
import { useOptionalAuth } from '@/contexts/AuthContext';
import { LEAD_GUEST_HINT, LEAD_LOGIN_HINT, leadLoginHref } from '@/lib/leads/login-gate';

interface Props {
  door?: 'guest' | 'login';
  className?: string;
}

export function LeadLoginHint({ door = 'guest', className }: Props) {
  const user = useOptionalAuth()?.user ?? null;
  if (user) return null;
  const cls = className ?? 'text-xs text-[var(--text-muted)] mt-2';
  if (door === 'guest') return <p className={cls} data-lead-guest-hint="">{LEAD_GUEST_HINT}</p>;
  return (
    <p className={cls} data-lead-login-hint="">
      {LEAD_LOGIN_HINT}{' '}
      <a
        href="/auth/login"
        className="text-[var(--ocean)] underline underline-offset-2 inline-flex min-h-[44px] items-center"
        onClick={(e) => {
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
