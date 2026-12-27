/** PR-студия: общие ответы роутов админки. */
import { NextResponse } from 'next/server';
import type { AssistFailure } from './assist';

export const fail = (error: string, status: number, extra: Record<string, unknown> = {}) =>
  NextResponse.json({ success: false, error, ...extra }, { status });

export const reason = (err: unknown) => (err instanceof Error ? err.message : String(err)).slice(0, 200);

/** Отказ помощника словами: «не ответил», «предел исчерпан» и «ответ не принят» — три разных исхода. */
export function assistFailure(f: AssistFailure, extra: Record<string, unknown> = {}): NextResponse {
  if (f.state === 'budget_stopped') {
    return fail('Суточный предел расхода на модели исчерпан. Помощник заработает завтра; текст можно править вручную.', 429, extra);
  }
  if (f.state === 'unavailable') return fail('Модель не ответила. Попробуйте ещё раз позже; текст не изменён.', 503, extra);
  if (f.state === 'has_contacts') {
    return fail('В тексте телефон или почта. Модели зарубежные, контакты к ним не отправляем: уберите их и нажмите ещё раз.', 422, extra);
  }
  return fail('Ответ модели не принят: она изменила факты. Текст не изменён.', 422, { reasons: f.reasons, ...extra });
}
