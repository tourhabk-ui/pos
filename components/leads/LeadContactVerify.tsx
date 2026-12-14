'use client';

/**
 * Шаг после отправки формы заявки: подтвердить контакт в боте MAX или
 * Telegram (1551, правило владельца 11.12, «да» 14.12). До подтверждения
 * заявку видит только менеджер Ведара, компаниям она не уходит.
 *
 * Ссылки и код выдаёт сервер (`verify` в ответе /api/leads и
 * /api/leads/tour-date-question, lib/leads/contact-verify-service). Нет их —
 * компонент ничего не рисует: подтверждать нечего (повтор уже подтверждённой
 * заявки) или ключ не записался — форма показывает свой прежний текст.
 */
import { useState } from 'react';
import { MessageCircle, Send, Copy, Check, ShieldCheck } from 'lucide-react';
import type { LeadVerifyLinks } from '@/lib/leads/contact-verify';

/** Ссылки подтверждения из ответа двери; что-то не так — null. */
export function parseLeadVerify(data: unknown): LeadVerifyLinks | null {
  if (typeof data !== 'object' || data === null) return null;
  const v = (data as { verify?: unknown }).verify;
  if (typeof v !== 'object' || v === null) return null;
  const { max_link, telegram_link, code } = v as Record<string, unknown>;
  const safe = (u: unknown, host: string) => {
    if (typeof u !== 'string') return null;
    try {
      const url = new URL(u);
      return url.protocol === 'https:' && (url.hostname === host || url.hostname.endsWith(`.${host}`)) ? u : null;
    } catch { return null; }
  };
  const max = safe(max_link, 'max.ru');
  const tg = safe(telegram_link, 't.me');
  if (!max || !tg || typeof code !== 'string' || !/^lv_[A-Za-z0-9_-]{32}$/.test(code)) return null;
  return { max_link: max, telegram_link: tg, code };
}

export interface LeadContactVerifyProps {
  verify: LeadVerifyLinks | null;
  /** Кому уйдёт заявка после подтверждения, в дательном: «оператору «Берег»», «компаниям». */
  to?: string;
  /** Форма живёт на чужом сайте (виджет): ссылки — в новой вкладке и так, но без opener. */
  className?: string;
}

export function LeadContactVerify({ verify, to = 'компаниям', className = '' }: LeadContactVerifyProps) {
  const [copied, setCopied] = useState(false);
  if (!verify) return null;

  async function copy() {
    try {
      await navigator.clipboard.writeText(verify!.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { /* без буфера обмена код всё равно виден и выделяется */ }
  }

  return (
    <section
      aria-labelledby="lead-verify-title"
      className={`rounded-lg border border-[var(--border)] bg-[var(--bg-card,var(--bg-hover))] p-4 text-left ${className}`}
      data-testid="lead-contact-verify"
    >
      <h3 id="lead-verify-title" className="flex items-center gap-2 font-semibold text-[var(--text-primary)]">
        <ShieldCheck className="w-5 h-5 flex-shrink-0 text-[var(--accent,var(--primary))]" aria-hidden />
        Остался один шаг: подтвердите контакт
      </h3>
      <p className="mt-2 text-sm text-[var(--text-secondary)]">
        Заявка уйдёт {to}, когда вы подтвердите, что это вы. Откройте бот Ведара в MAX или Telegram и нажмите «Старт».
      </p>
      <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
        <a href={verify.max_link} target="_blank" rel="noopener noreferrer" className="ds-btn ds-btn-primary inline-flex w-full items-center justify-center gap-2 whitespace-nowrap">
          <MessageCircle className="w-4 h-4" aria-hidden />
          Подтвердить в MAX
        </a>
        <a href={verify.telegram_link} target="_blank" rel="noopener noreferrer" className="ds-btn ds-btn-secondary inline-flex w-full items-center justify-center gap-2 whitespace-nowrap">
          <Send className="w-4 h-4" aria-hidden />
          Подтвердить в Telegram
        </a>
      </div>
      <details className="mt-3 text-sm text-[var(--text-secondary)]">
        <summary className="cursor-pointer select-none">Бот открылся без кнопки «Старт»?</summary>
        <p className="mt-2">Отправьте боту это сообщение:</p>
        <div className="mt-1 flex items-center gap-2">
          <code className="min-w-0 flex-1 break-all rounded bg-[var(--bg-hover)] px-2 py-1 text-xs text-[var(--text-primary)]">{verify.code}</code>
          <button type="button" onClick={copy} className="ds-btn ds-btn-secondary inline-flex items-center gap-1 px-2 py-1 text-xs" aria-label="Скопировать код">
            {copied ? <Check className="w-3.5 h-3.5" aria-hidden /> : <Copy className="w-3.5 h-3.5" aria-hidden />}
            {copied ? 'Скопирован' : 'Копировать'}
          </button>
        </div>
      </details>
      <p className="mt-3 text-xs text-[var(--text-muted,var(--text-secondary))]">
        Пока контакт не подтверждён, заявку видит только менеджер Ведара. Ссылка действует 7 дней.
      </p>
    </section>
  );
}
