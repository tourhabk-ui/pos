/**
 * Слова закрытия дат (#5013, раздел 4) — одни на /m и чат кабинета. Без базы:
 * файл читает и клиентский экран.
 *
 * Имя туриста попадает сюда, только если его уже разрешили показать: решает
 * вызывающий (владелец, MAX), здесь вместо отсутствующего имени — «Заявка».
 */
import { dayWords } from '@/lib/requests/reschedule/rules';
import {
  closedVerb, closureDatesWords, reasonLabel, requestsCount, shortDates, spanWords, toursCount, type ClosureDates, type ClosureReason,
} from '@/lib/tours/closures/rules';

/** Строка списка «Заявки на эти даты». */
export interface RequestLine { who: string; tour: string; tourId: string; date: string; endDate: string; status: string; waiting: boolean; move: boolean }

export function requestLine(
  a: { kind: string; tourId: string; tourTitle: string; date: string; endDate: string; name: string | null; confirmed: boolean }, today: string, showName: boolean,
): RequestLine {
  return {
    who: (showName && a.name) || (a.kind === 'reschedule_request' ? 'Заявка на перенос' : a.kind === 'booking' ? 'Бронь' : 'Заявка'),
    tour: a.tourTitle, tourId: a.tourId, date: a.date, endDate: a.endDate,
    status: a.confirmed ? 'Дата подтверждена вами ранее' : a.kind === 'reschedule_request' ? 'Турист просит перенести выезд на эту дату, ждёт ответа' : 'Ждёт ответа',
    waiting: !a.confirmed, move: a.kind !== 'reschedule_request' && a.date >= today,
  };
}

/** «все туры», «тур «Два вулкана»», «2 тура». */
export const scopeWords = (all: boolean, titles: readonly string[]): string =>
  (all ? 'все туры' : titles.length === 1 ? `тур «${titles[0]}»` : toursCount(titles.length));
/** «Закрыты … »: «по всем турам», «в туре «Два вулкана»», «у 2 туров». */
export const scopeWhere = (all: boolean, titles: readonly string[]): string =>
  (all ? 'по всем турам' : titles.length === 1 ? `у тура «${titles[0]}»` : `у выбранных туров: ${titles.length}`);

/** «13 января» или «13, 15 янв» — дни выезда заявок. */
export function requestDates(items: ReadonlyArray<{ date: string }>): string {
  const d = [...new Set(items.map((i) => i.date))].sort();
  return d.length === 1 ? dayWords(d[0]!) : shortDates(d);
}
export const conflictTitle = (items: ReadonlyArray<{ date: string }>): string => `На ${requestDates(items)} уже есть заявки`;
export const KEPT = 'Закрытие остановит только новые заявки. Полученные заявки не отменяются.';
export const conflictText = (d: ClosureDates, reason: ClosureReason): string => `Вы закрываете ${closureDatesWords(d)}, причина «${reasonLabel(reason)}». ${KEPT}`;
export const CHANGED = 'Пока вы выбирали, список заявок изменился. Ничего не закрыто — проверьте список ещё раз.';

/** «12–15 января закрыты · «Не работаю»». */
export const closedTitle = (d: ClosureDates, reason: ClosureReason): string =>
  (d.mode === 'weekly' ? `Закрыто ${closureDatesWords(d)}` : `${closureDatesWords(d)} ${closedVerb(d)}`) + ` · «${reasonLabel(reason)}»`;

/** Что осталось после закрытия; пусто — заявок на эти даты нет. */
export function leftWords(items: ReadonlyArray<{ date: string; waiting: boolean }>): string {
  const waiting = items.filter((i) => i.waiting);
  const sure = items.length - waiting.length;
  return [
    waiting.length > 0 ? `${requestsCount(waiting.length)} на ${requestDates(waiting)} ${waiting.length % 10 === 1 && waiting.length % 100 !== 11 ? 'осталась у вас и ждёт' : 'остались у вас и ждут'} ответа.` : '',
    sure > 0 ? `Подтверждённые вами ранее: ${sure}, они остаются в силе.` : '',
  ].filter(Boolean).join(' ');
}

/** «Открыть 12–15 января снова»; у повтора — «Открыть эти даты снова». */
export const reopenLabel = (d: ClosureDates): string => (d.mode === 'weekly' ? 'Открыть эти даты снова' : `Открыть ${spanWords(d.from, d.mode === 'day' ? d.from : d.to)} снова`);
export function reopenedWords(d: ClosureDates, stillClosed: readonly string[]): string {
  const what = d.mode === 'weekly' ? 'Закрытие снято.' : `${closureDatesWords(d)}: закрытие снято.`;
  return stillClosed.length === 0 ? `${what} Новые заявки на эти даты снова приходят.`
    : `${what} ${shortDates(stillClosed)} остаются закрытыми: их держит другое закрытие или Ведар.`;
}
