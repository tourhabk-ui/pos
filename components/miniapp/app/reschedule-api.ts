/**
 * Запросы экранов переноса выезда (#5013) к /api/miniapp/partner/reschedule.
 * Нет связи — исход `offline`: экран оставляет выбор на месте и не говорит,
 * что что-то отправлено.
 */
import type { ConfirmView, MoveView, MoveWriteInput, TodayView } from '@/lib/requests/reschedule/screen-types';
import { logSwallowedFailure } from '@/lib/observability/swallowed';

const API = '/api/miniapp/partner/reschedule';

export type Trouble = { outcome: 'guest' | 'not_partner' | 'owner_only' | 'not_found' | 'failed' | 'offline' | 'rate_limited' | 'bad_request' } | { outcome: 'refused'; why: string };
export type MoveReply = MoveView | Trouble;
export type WriteReply = MoveView | ConfirmView | Trouble | { outcome: 'cancelled' };

async function call<T extends { outcome: string }>(url: string, init?: RequestInit): Promise<T | Trouble> {
  try {
    const res = await fetch(url, { cache: 'no-store', credentials: 'include', ...init });
    const j = (await res.json().catch(() => null)) as T | null;
    return j && typeof j.outcome === 'string' ? j : { outcome: 'failed' };
  } catch (err) {
    logSwallowedFailure('miniapp/reschedule', 'запрос не прошёл', err);
    return { outcome: 'offline' };
  }
}

export async function loadToday(): Promise<TodayView | Trouble> {
  const v = await call<TodayView>(API);
  // Ответ не той формы — не «выездов нет», а «не прочиталось».
  if (v.outcome !== 'ok') return v;
  const whole = [v.warnings, v.requests, v.days].every(Array.isArray) && v.days.every((d) => Array.isArray(d.departures));
  return whole ? v : { outcome: 'failed' };
}
export const loadMove = (offer: string, month?: string): Promise<MoveReply> =>
  call<MoveView>(`${API}?${new URLSearchParams({ offer, ...(month ? { month } : {}) }).toString()}`);
export const writeMove = (body: MoveWriteInput): Promise<WriteReply> =>
  call(API, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

export function troubleText(t: Trouble): string {
  switch (t.outcome) {
    case 'refused': return t.why;
    case 'guest': return 'Сессия закончилась — откройте мини-приложение заново из чата бота.';
    case 'not_partner': return 'Этот аккаунт не привязан к кабинету туроператора. Привяжите его в чате бота.';
    case 'owner_only': return 'Перенос предлагает и подтверждает владелец кабинета. Здесь ничего не изменено.';
    case 'not_found': return 'Этот перенос не найден или уже закрыт. Вернитесь в «Сегодня».';
    case 'offline': return 'Нет связи. Ничего не отправлено, ваш выбор сохранён на экране — повторите, когда связь появится.';
    case 'rate_limited': return 'Слишком много нажатий подряд. Подождите минуту.';
    default: return 'Не получилось: сбой на нашей стороне. Ничего не закрыто и не отправлено — повторите через минуту.';
  }
}
