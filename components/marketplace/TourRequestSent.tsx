'use client';

/**
 * Итог короткой заявки на тур (30.12): что записано и что сделать дальше —
 * подтвердить контакт в боте. Стоит на месте формы: вторая отправка не нужна,
 * а шаг, без которого оператор заявку не получит, не прячется под полями.
 */
import { useEffect, useRef } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { LeadContactVerify } from '@/components/leads/LeadContactVerify';
import type { LeadVerifyLinks } from '@/lib/leads/contact-verify';

export interface TourRequestSentView { message: string; page: string | null; verify: LeadVerifyLinks | null }

export function TourRequestSent({ sent, tourTitle }: { sent: TourRequestSentView; tourTitle?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
    ref.current?.scrollIntoView?.({ block: 'center' });
  }, []);
  return (
    <div ref={ref} tabIndex={-1} role="status" data-tour-request-sent="" className="space-y-4 outline-none">
      <div>
        <h2 className="ds-h2 mb-0.5 flex items-center gap-2">
          <CheckCircle2 className="w-6 h-6 shrink-0 text-[var(--success)]" aria-hidden="true" />
          Заявка записана
        </h2>
        {tourTitle && <p className="text-sm text-[var(--text-secondary)]">{tourTitle}</p>}
      </div>
      <p className="text-sm text-[var(--text-primary)]">{sent.message}</p>
      <LeadContactVerify verify={sent.verify} to="оператору тура" />
      {sent.page && (
        <a href={sent.page} className="inline-flex min-h-[44px] items-center text-sm font-medium text-[var(--ocean)] underline underline-offset-2">
          Открыть страницу заявки
        </a>
      )}
    </div>
  );
}
