/**
 * Что происходит с бронью тура, на которую оператор не ответил (#3960, план
 * #3957, шаг 3).
 *
 * Решение 30.11 в #3957: срок ответа — 24 часа, автоотмены нет. Бронь
 * подтверждает или отклоняет оператор; без ответа её видят люди:
 *  - через 2 часа — одно напоминание оператору в чат (lib/crm/inbox-reminders,
 *    тихие часы 22–08 по Камчатке);
 *  - через 24 часа — тревога владельцу платформы с именами операторов и
 *    числом броней (lib/agents/watchdog, checkUnconfirmedBookings);
 *  - через 48 часов — напоминание самому оператору, раз в сутки и не ночью
 *    (lib/agents/watchdog, checkOperatorNoResponse).
 *
 * Числа здесь — те, по которым работают кроны: Watchdog берёт часы отсюда
 * параметром запроса. Справка оператора собирает слова отсюда же, поэтому
 * обещать того, чего код не делает («иначе автоотмена»), ей нечем.
 */
import { INBOX_REMIND_AFTER_MINUTES, QUIET_FROM_HOUR, QUIET_TO_HOUR } from '@/lib/crm/reminder-schedule';

/** Срок ответа на бронь: прошёл — о брони узнаёт владелец платформы. */
export const BOOKING_ANSWER_DEADLINE_HOURS = 24;
/** Через сколько часов Watchdog напоминает самому оператору. */
export const BOOKING_OPERATOR_NUDGE_HOURS = 48;

/** «2 часа», «24 часа», «48 часов». */
export function hoursNominative(n: number): string {
  const d = n % 10;
  const dd = n % 100;
  if (d === 1 && dd !== 11) return `${n} час`;
  if (d >= 2 && d <= 4 && (dd < 12 || dd > 14)) return `${n} часа`;
  return `${n} часов`;
}

/** «в течение 24 часов», «в течение 21 часа». */
export function hoursGenitive(n: number): string {
  return n % 10 === 1 && n % 100 !== 11 ? `${n} часа` : `${n} часов`;
}

const clock = (h: number) => `${String(h).padStart(2, '0')}:00`;

/** Подсказка в карточке «Бронирования» справки. */
export function bookingDeadlineTip(): string {
  return `Подтвердите или отклоните в течение ${hoursGenitive(BOOKING_ANSWER_DEADLINE_HOURS)}`;
}

/** Строки «Важно знать» справки: срок и что будет без ответа — в порядке времени. */
export function bookingAnswerLadder(): string[] {
  const remindHours = INBOX_REMIND_AFTER_MINUTES / 60;
  return [
    `Ответьте на бронь в течение ${hoursGenitive(BOOKING_ANSWER_DEADLINE_HOURS)}: подтвердите или отклоните.`,
    `Через ${hoursNominative(remindHours)} без ответа — одно напоминание в ваш чат (MAX или Telegram). ` +
      `С ${clock(QUIET_FROM_HOUR)} до ${clock(QUIET_TO_HOUR)} по Камчатке напоминания не уходят — придёт утром.`,
    `Через ${hoursNominative(BOOKING_ANSWER_DEADLINE_HOURS)} о брони без ответа узнаёт администратор Ведара.`,
    `Через ${hoursNominative(BOOKING_OPERATOR_NUDGE_HOURS)} — напоминание вам в чат, раз в сутки и не ночью.`,
    'Сама бронь не отменяется: подтверждаете или отклоняете её вы.',
  ];
}

/**
 * Строка в заглушке брони для Telegram (имён туриста там нет): где ответить.
 * «Входящие» — раздел кабинета в чате, там у брони кнопки «Подтвердить» и
 * «Отклонить» (lib/chat-cabinet/screens); кнопка «Входящие» стоит в строке под
 * сообщениями бота. Решение 30.11 в #3957: только эта строка, без обещаний.
 */
export const BOOKING_ANSWER_TELEGRAM_LINE = 'Ответить — во «Входящих» чата или в кабинете.';
