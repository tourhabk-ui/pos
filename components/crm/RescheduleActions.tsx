'use client';

/**
 * Заявка «перенос» во «Входящих» кабинета (#5013): кто и какую дату выбрал,
 * обстановка на неё сейчас и «Подтвердить». Это заявка, не бронь: дату меняет
 * только подтверждение. Действующее предупреждение подтверждают отдельно.
 */
import { useEffect, useState } from 'react';
import { CRM_RESCHEDULE_API } from './api';
import type { AnswerNotice } from './CharterRequestActions';

interface Card { answer: string; tour: string; was: string; answeredAt: string; note: string; warnings: string[]; name: string | null; date: string | null; ownerOnly: boolean }
interface Warned { title: string; lines: string[]; note: string; confirm: string }
interface Reply { success: boolean; error?: string; data?: Partial<Card> & { message?: string; warned?: Warned } }

async function call(id: string, body?: Record<string, unknown>): Promise<Reply> {
  try {
    const res = await fetch(`${CRM_RESCHEDULE_API}/${encodeURIComponent(id)}`, body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      : { cache: 'no-store' });
    return ((await res.json().catch(() => null)) as Reply | null) ?? { success: false, error: `Сервер ответил ${res.status}` };
  } catch {
    return { success: false, error: 'Нет связи с сервером — дата не изменена. Попробуйте ещё раз.' };
  }
}

const dayRu = (iso: string): string => new Date(`${iso}T00:00:00Z`).toLocaleDateString('ru-RU', { timeZone: 'UTC', day: 'numeric', month: 'long' });

export function RescheduleActions({ requestId, onAnswered }: { requestId: string; onAnswered: (notice: AnswerNotice) => void }) {
  const [card, setCard] = useState<Card | null>(null);
  const [warned, setWarned] = useState<Warned | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    void call(requestId).then((r) => {
      if (!live) return;
      if (r.success && r.data) setCard(r.data as Card);
      else setError(r.error ?? 'Заявка не прочиталась.');
    });
    return () => { live = false; };
  }, [requestId]);

  async function confirm(despite: boolean): Promise<void> {
    setBusy(true);
    setError(null);
    const r = await call(requestId, despite ? { despite_warning: true } : {});
    if (r.success && r.data?.message) onAnswered({ text: r.data.message, tone: 'ok' });
    else if (r.success && r.data?.warned) setWarned(r.data.warned);
    else setError(r.error ?? 'Дата не изменена.');
    setBusy(false);
  }

  return (
    <div className="space-y-2 pt-1" data-reschedule-actions>
      {card && (
        <>
          <p className="text-sm text-[var(--text-primary)]"><b>{card.name ?? 'Турист'}</b> {card.answer}</p>
          <p className="text-xs text-[var(--text-secondary)]">{card.was}. {card.answeredAt}.</p>
          {card.warnings.map((w) => <p key={w} className="text-xs text-[var(--text-secondary)]">{w}</p>)}
        </>
      )}
      {warned && (
        <div className="text-xs text-[var(--text-primary)] space-y-1" role="status">
          <p className="font-semibold">{warned.title}</p>
          {warned.lines.map((l) => <p key={l}>{l}</p>)}
          <p>{warned.note}</p>
        </div>
      )}
      {card?.date && (
        <button type="button" disabled={busy} onClick={() => void confirm(warned !== null)} className="ds-btn ds-btn-primary">
          {warned ? warned.confirm : `Подтвердить ${dayRu(card.date)}`}
        </button>
      )}
      {card && (
        <p className="text-xs text-[var(--text-muted)]">
          {card.ownerOnly ? 'Перенос подтверждает владелец кабинета.' : 'Предложить другую дату можно в чате MAX или в мини-приложении.'}
        </p>
      )}
      {error && <p role="alert" className="text-xs text-[var(--danger)]">{error}</p>}
    </div>
  );
}
