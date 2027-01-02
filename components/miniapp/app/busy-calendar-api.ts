/**
 * Запросы календаря занятости (#5013) к /api/miniapp/partner/calendar. Нет
 * связи — исход `offline`: выбор остаётся на экране, «закрыто» не говорится.
 */
import type { CalendarRole, CalendarView, CalendarWriteInput, CalendarWriteView, WarningsView } from '@/lib/tours/closures/screen-types';
import { logSwallowedFailure } from '@/lib/observability/swallowed';

const API = '/api/miniapp/partner/calendar';

export type BusyTrouble = { outcome: 'guest' | 'not_partner' | 'not_found' | 'failed' | 'offline' | 'rate_limited' | 'bad_request' } | { outcome: 'refused'; why: string };

async function call(url: string, init?: RequestInit): Promise<Record<string, unknown> & { outcome: string }> {
  try {
    const res = await fetch(url, { cache: 'no-store', credentials: 'include', ...init });
    const j = (await res.json().catch(() => null)) as (Record<string, unknown> & { outcome: string }) | null;
    return j && typeof j.outcome === 'string' ? j : { outcome: 'failed' };
  } catch (err) {
    logSwallowedFailure('miniapp/calendar', 'запрос не прошёл', err);
    return { outcome: 'offline' };
  }
}
const KNOWN = ['guest', 'not_partner', 'not_found', 'failed', 'offline', 'rate_limited', 'bad_request'] as const;
const troubleOf = (r: Record<string, unknown>): BusyTrouble => {
  if (r.outcome === 'refused' && typeof r.why === 'string') return { outcome: 'refused', why: r.why };
  return { outcome: KNOWN.find((k) => k === r.outcome) ?? 'failed' };
};
const url = (role: CalendarRole, month: string | null, part?: string): string =>
  `${API}?${new URLSearchParams({ role, ...(month ? { month } : {}), ...(part ? { part } : {}) }).toString()}`;

/** Ответ не той формы — не «всё открыто», а «не прочиталось». */
export async function loadCalendar(role: CalendarRole, month: string | null): Promise<CalendarView | BusyTrouble> {
  const r = await call(url(role, month));
  const whole = r.outcome === 'ok' && typeof r.today === 'string' && typeof r.month === 'string'
    && [r.tours, r.closed, r.requests, r.trips, r.closures].every(Array.isArray);
  return whole ? r as unknown as CalendarView : troubleOf(r);
}
export async function loadWarnings(role: CalendarRole, month: string): Promise<WarningsView | BusyTrouble> {
  const r = await call(url(role, month, 'warnings'));
  return r.outcome === 'ok' && Array.isArray(r.warnings) ? r as unknown as WarningsView : troubleOf(r);
}
export async function writeCalendar(body: CalendarWriteInput): Promise<CalendarWriteView | BusyTrouble> {
  const r = await call(API, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const whole = r.outcome === 'opened' ? Array.isArray(r.stillClosed)
    : (r.outcome === 'preview' || r.outcome === 'changed' || r.outcome === 'closed') && Array.isArray(r.items);
  return whole ? r as unknown as CalendarWriteView : troubleOf(r);
}

export function busyTroubleText(t: BusyTrouble): string {
  switch (t.outcome) {
    case 'refused': return t.why;
    case 'guest': return 'Сессия закончилась — откройте мини-приложение заново из чата бота.';
    case 'not_partner': return 'Этот аккаунт не привязан к кабинету партнёра. Привяжите его в чате бота.';
    case 'not_found': return 'Среди ваших туров или закрытий этого нет. Ничего не изменено — обновите календарь.';
    case 'offline': return 'Нет связи, ответа от сервера нет. Ваш выбор сохранён на экране — повторите, когда связь появится: дважды ничего не закроется.';
    case 'rate_limited': return 'Слишком много нажатий подряд. Подождите минуту.';
    default: return 'Не получилось: сбой на нашей стороне. Ничего не закрыто — повторите через минуту.';
  }
}
