/**
 * Слова шагов переноса (#5013): одни на /m и на бота. Без базы.
 *
 * Числа туристов и людей здесь нет нигде. Имена — только когда вызывающий
 * вправе их показать (`withNames`: владелец в MAX); иначе — «Заявка».
 */
import type { Offer, RecipientView } from '@/lib/requests/reschedule/offers';
import type { ReviewView, SentView, WarnedView } from '@/lib/requests/reschedule/screen-types';
import { warningTitle, type DepartureCheck } from '@/lib/trips/departure-warnings';
import type { DepartureSource } from '@/lib/requests/reschedule/sources';
import {
  CANNOT_WORDS, OFFER_TITLE, RESCHEDULE_CLOSE_REASON, WRITE_ORGANIZER, dayButton, daysList, dayWithWeekday, dayWords, offerParagraphs, warnedMark,
} from '@/lib/requests/reschedule/rules';

export const offerHead = (o: Offer): string => `Выезд ${dayWithWeekday(o.originalDate)}. Причина: ${o.reason.replace(/[.\s]+$/, '')}.`;

const personOf = (name: string | null, withNames: boolean): string => (withNames && name ? name : 'Заявка');

export function reviewView(offer: Offer, sources: readonly DepartureSource[], withNames: boolean): ReviewView {
  const date = dayWords(offer.originalDate);
  const channels = new Set(sources.map((s) => s.channel));
  const where = channels.has('max') ? 'в MAX' : channels.has('telegram') ? 'в Telegram' : null;
  const withoutMax = sources.filter((s) => s.channel !== 'max').map((s) => (s.channel === 'telegram'
    ? `${personOf(s.name, withNames)}: нет MAX — сообщение уйдёт в Telegram.`
    : `${personOf(s.name, withNames)}: нет ни MAX, ни Telegram — сообщение не дойдёт. Предложение будет на странице статуса заявки; напишите или позвоните сами.`));
  return {
    happens: [
      { label: 'Выезд', text: `${offer.tourTitle}, ${date}` },
      offer.only
        ? { label: date, text: 'остаётся как есть: предложение уходит одному туристу' }
        : { label: date, text: `закроется для новых заявок, причина «${RESCHEDULE_CLOSE_REASON}»` },
      { label: offer.only ? 'Турист' : 'Туристы', text: where
        ? `${offer.only ? 'получит' : 'получат'} ${where} сообщение с датами ${daysList(offer.altDates)}`
        : 'сообщение доставить некуда: чаты туристов не подключены' },
      { label: 'Их ответ', text: 'придёт вам как новая заявка, не бронь' },
    ],
    previewTitle: OFFER_TITLE,
    preview: offerParagraphs(offer),
    previewButtons: [...offer.altDates.map((d) => `${dayButton(d)}${warnedMark(offer, d)}`), CANNOT_WORDS,
      ...(sources.some((s) => s.leadId) ? [WRITE_ORGANIZER] : [])],
    withoutMax: [...new Set(withoutMax)],
    kept: `Уже полученные заявки на ${date} не отменяются. Решение по каждой — за вами.`,
  };
}

export function sentView(offer: Offer, recipients: readonly RecipientView[], withNames: boolean): SentView {
  const date = dayWords(offer.originalDate);
  const missed = recipients.filter((r) => r.state === 'undelivered');
  const all = missed.length === 0;
  const none = missed.length === recipients.length;
  return {
    ok: all,
    title: all ? 'Предложение отправлено' : none ? 'Предложение не дошло' : 'Предложение отправлено не всем',
    text: none && !all
      ? 'Ни одному туристу сообщение пока не доставлено. Предложение есть на странице статуса заявки; повторим отправку тем, у кого подключён чат.'
      : `${all ? (offer.only ? 'Турист получил' : `Туристы с заявками на ${date} получили`) : 'Остальные получили'} даты ${daysList(offer.altDates)}. Ответы придут во «Входящие» как новые заявки.`,
    undelivered: [...new Set(missed.map((r) => `${personOf(r.name, withNames)}: не доставлено. Напишите или позвоните сами.`))],
    closed: offer.only ? null : `${date}: закрыт для новых заявок · причина «${RESCHEDULE_CLOSE_REASON}». Полученные заявки остались у вас.`,
  };
}

/** Состояние туриста словами. */
export function recipientWords(r: RecipientView): string {
  if (r.confirmed && r.answerDate) return `${dayWords(r.answerDate)} — вы подтвердили`;
  if (r.state === 'date') return dayWords(r.answerDate!);
  return r.state === 'cannot' ? CANNOT_WORDS : r.state === 'undelivered' ? 'Не доставлено' : 'Пока не ответил';
}

export const recipientName = (r: RecipientView, withNames: boolean): string => personOf(r.name, withNames);

export const choiceLine = (o: Offer): string => (o.altDates.length === 0
  ? 'Пока ничего не выбрано.'
  : `Выбрано ${o.altDates.length} из 3: ${daysList(o.altDates)}.`);

/** «01.01 20:00» — короткая метка проверки для чата. */
export const shortStamp = (iso: string): string => new Intl.DateTimeFormat('ru-RU', {
  timeZone: 'Asia/Kamchatka', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
}).format(new Date(iso)).replace(',', '');

export const START_PAST = 'Этот выезд уже прошёл — переносить нечего.';
export const START_NO_SOURCES = 'На этот выезд нет ни броней, ни заявок — предлагать перенос некому.';

/** На новую дату тоже есть предупреждение: подтверждение — отдельным нажатием. */
export function warnedConfirmView(date: string, check: DepartureCheck): WarnedView {
  return {
    title: `На ${dayWords(date)} тоже есть предупреждение`,
    lines: check.warnings.map((w) => `${warningTitle(w)}. Источник: ${w.sourceTitle}.`),
    note: 'Дата пока не изменена. Подтвердить перенос или предложить другую — решаете вы.',
    confirm: `Всё равно подтвердить ${dayWords(date)}`,
  };
}
