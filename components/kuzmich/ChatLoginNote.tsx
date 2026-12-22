/**
 * Карточка брони в чате Кузьмича получила «нужен вход» (слово владельца 14.12).
 * Чат при уходе со страницы не сохраняется, поэтому вход — в новой вкладке, а
 * карточка с введённым остаётся здесь.
 */
import { leadLoginHref } from '@/lib/leads/login-gate';

export function ChatLoginNote() {
  return (
    <p role="alert" className="text-xs text-[var(--text-secondary)]">
      Заявка ещё не отправлена.{' '}
      <a href={leadLoginHref('/kuzmich')} target="_blank" rel="noopener noreferrer" className="text-[var(--accent)] underline">
        Войдите в новой вкладке
      </a>
      , вернитесь сюда и отправьте ещё раз — введённое останется.
    </p>
  );
}
