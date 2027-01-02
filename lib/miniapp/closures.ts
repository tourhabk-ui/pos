/**
 * Календарь занятости в /m (#5013, раздел 4): месяц, предпросмотр, закрытие,
 * «Открыть снова». Правила и запись — lib/tours/closures, вход — сессия
 * мини-приложения, владение — как у кабинетов ролей.
 *
 * Менеджер команды закрывает даты, как и раньше, но имён туристов не видит и
 * переноса не предлагает: это решения владельца. Имя отдаётся только владельцу
 * и только в MAX; в Telegram — «Заявка».
 */
import {
  cardsForRole, guideAssignments, isMonth, monthBounds, ownedTourCards, whoFromSession, type Query,
} from '@/lib/miniapp/partner';
import { kamchatkaDate } from '@/lib/analytics/kamchatka-day';
import {
  applyClosure, listClosures, loadClosedDaysOf, loadClosureTours, loadRequestDays, logFail, openPlainDay, previewClosure, reopenClosure,
  type ClosureActor, type ClosurePreview, type ClosureSpec,
} from '@/lib/tours/closures/service';
import { loadWarningDays } from '@/lib/tours/closures/warnings';
import { leftWords, requestDates, requestLine, type RequestLine } from '@/lib/tours/closures/views';
import type {
  CalendarRole, CalendarView, CalendarWriteInput, CalendarWriteView, PreviewView, WarningsView,
} from '@/lib/tours/closures/screen-types';

type Denied = { outcome: 'guest' | 'not_partner' | 'not_found' | 'failed' };
type Said = { outcome: 'refused'; why: string };
interface Deps { query: Query; now?: Date; env?: NodeJS.ProcessEnv }

const PAGE = 30;

interface Access { outcome: 'ok'; actor: ClosureActor; owned: ReadonlySet<string>; names: boolean }

async function access(headers: Headers, role: CalendarRole, deps: Deps): Promise<Denied | Access> {
  const who = await whoFromSession(headers, deps.query, deps.env ?? process.env);
  if (!who) return { outcome: 'guest' };
  const cards = await cardsForRole(deps.query, who, role);
  if (cards.length === 0) return { outcome: 'not_partner' };
  return {
    outcome: 'ok', actor: { partnerIds: cards.map((c) => c.id), userId: who.userId, via: 'miniapp' },
    owned: new Set(await ownedTourCards(deps.query, who)), names: who.platform === 'max',
  };
}

export async function readCalendar(headers: Headers, input: { role: CalendarRole; month?: string | null }, deps: Deps): Promise<Denied | CalendarView> {
  const today = kamchatkaDate(deps.now ?? new Date());
  const month = isMonth(input.month) ? input.month : today.slice(0, 7);
  const { from, to } = monthBounds(month);
  try {
    const a = await access(headers, input.role, deps);
    if (a.outcome !== 'ok') return a;
    const ids = a.actor.partnerIds;
    const tours = await loadClosureTours(ids, null, today);
    const [closed, requests, closures, trips] = await Promise.all([
      loadClosedDaysOf(tours, from, to), loadRequestDays(tours, from, to), listClosures(ids, from, to),
      input.role === 'guide' ? guideAssignments(deps.query, [...ids], from, to) : Promise.resolve(new Set<string>()),
    ]);
    return {
      outcome: 'ok', today, month, owner: ids.some((id) => a.owned.has(id)),
      tours: tours.map((t) => ({ id: t.id, title: t.title, lastStart: t.lastStart })), closed, requests, trips: [...trips].sort(),
      closures: closures.map((c) => ({
        id: c.id, mode: c.mode, from: c.from!, to: c.to!, weekdays: c.weekdays, reason: c.reason!, all: c.scope === 'all', tours: c.activeTours,
      })),
    };
  } catch (err) {
    logFail('календарь в мини-приложении не прочитан', err);
    return { outcome: 'failed' };
  }
}

/** Отдельным запросом: предупреждения не задерживают календарь. */
export async function readWarnings(headers: Headers, input: { role: CalendarRole; month?: string | null }, deps: Deps): Promise<Denied | WarningsView> {
  const today = kamchatkaDate(deps.now ?? new Date());
  const month = isMonth(input.month) ? input.month : today.slice(0, 7);
  const { from, to } = monthBounds(month);
  try {
    const a = await access(headers, input.role, deps);
    if (a.outcome !== 'ok') return a;
    const tours = await loadClosureTours(a.actor.partnerIds, null, today);
    return { outcome: 'ok', month, ...(await loadWarningDays(tours.map((t) => t.id), from, to)) };
  } catch (err) {
    logFail('предупреждения календаря не прочитаны', err);
    return { outcome: 'failed' };
  }
}

const linesOf = (p: ClosurePreview, a: Access, today: string): RequestLine[] =>
  p.items.map((i) => {
    const own = a.owned.has(i.partnerId);
    const line = requestLine(i, today, a.names && own);
    return { ...line, move: line.move && own };
  });

function previewView(p: ClosurePreview, a: Access, today: string, page = 0): Omit<PreviewView, 'outcome'> {
  const all = linesOf(p, a, today);
  return { days: p.dates.length, mark: p.mark, total: all.length, items: all.slice(page * PAGE, (page + 1) * PAGE), more: all.length > (page + 1) * PAGE };
}

/** Чужой тур: отказ всей операции, без уточнения, какой именно. */
const FOREIGN: Denied = { outcome: 'not_found' };

export async function writeCalendar(headers: Headers, input: CalendarWriteInput, deps: Deps): Promise<Denied | Said | CalendarWriteView> {
  const today = kamchatkaDate(deps.now ?? new Date());
  try {
    const a = await access(headers, input.role, deps);
    if (a.outcome !== 'ok') return a;
    if (input.action === 'reopen') {
      const r = await reopenClosure(a.actor, input.id);
      return r.outcome === 'opened' ? { outcome: 'opened', stillClosed: r.stillClosed } : { outcome: 'not_found' };
    }
    if (input.action === 'open_day') {
      if (input.date < today) return { outcome: 'refused', why: 'Прошедший день не меняется.' };
      const r = await openPlainDay(a.actor, input.tours, input.date, today);
      if (r.outcome === 'foreign') return FOREIGN;
      return r.n > 0 ? { outcome: 'opened', stillClosed: [] } : { outcome: 'refused', why: 'Этот день держит другое закрытие или Ведар — здесь его не открыть.' };
    }
    const spec: ClosureSpec = { tours: input.tours, mode: input.mode, from: input.from, to: input.to, weekdays: input.weekdays };
    if (input.action === 'preview') {
      const p = await previewClosure(a.actor, spec, today);
      return p.outcome === 'ok' ? { outcome: 'preview', ...previewView(p.preview, a, today, input.page) } : p.outcome === 'foreign' ? FOREIGN : p;
    }
    const r = await applyClosure(a.actor, { id: input.id, spec, reason: input.reason, seen: input.seen }, today);
    if (r.outcome === 'foreign') return FOREIGN;
    if (r.outcome === 'refused') return r;
    if (r.outcome === 'changed') return { outcome: 'changed', ...previewView(r.preview, a, today) };
    const items = linesOf(r.preview, a, today);
    const waiting = items.filter((i) => i.waiting);
    return {
      outcome: 'closed', id: r.id, reason: r.reason, items: items.slice(0, 100), total: items.length, left: leftWords(items),
      waiting: waiting.length, waitingDates: waiting.length > 0 ? requestDates(waiting) : '',
    };
  } catch (err) {
    logFail('календарь в мини-приложении не записан', err);
    return { outcome: 'failed' };
  }
}
