/**
 * lib/leads/followup-notice.ts — что очередь заявок без адресата
 * (`/api/cron/leads-followup`) пишет компании и что — менеджеру Ведара.
 *
 * Компании уходит заявка БЕЗ имени и телефона (11.12). Слово владельца 14.11:
 * имя и контакты человека компания узнаёт, когда возьмёт заявку. Кабинет это
 * правило уже исполнял (`lib/leads/unclaimed-contact`), а очередь оставалась
 * названным исключением: имя и телефон получал очередной оператор, не занимая
 * заявку. Пока очередь брала только статус `new`, исключение почти не
 * срабатывало; с отбором по всем статусам без ответа человека оно стало бы
 * обычным путём — каждые два часа имя и телефон человека получала бы
 * следующая компания. Теперь сообщение говорит, что просят, и ведёт в кабинет:
 * там заявку берут, и только взявшей открываются контакты.
 *
 * Свободный текст заявки идёт через ту же маску, что в карточке не взятой
 * заявки (`redactChatPD`): телефон, почта, ник и имя, вписанные человеком в
 * пожелания, из сообщения уходят.
 *
 * Менеджеру Ведара заявка уходит целиком — через `sendPdAlert`: имя и телефон
 * только в MAX, в Telegram — заглушка без них.
 */
import { redactChatPD, redactPII } from '@/lib/security/pii-redact';
import { tripFactsOf, tripRequestLines } from '@/lib/planner/trip-request-lines';
import { CONTACT_HIDDEN_NOTE } from '@/lib/leads/unclaimed-contact';
import type { PdAlertParams } from '@/lib/notifications/pd-alert';

/** Поля `source_data`, которые читает очередь. */
export interface QueueLeadSource {
  interests?: unknown;
  /** Заявка на группу сверх мест (lib/mcp/booking-capacity, 08.11). */
  group_over_seats?: unknown;
  participants?: unknown;
  date?: unknown;
}

export interface QueueLead {
  id: string;
  name: string;
  phone: string;
  source_data: QueueLeadSource | null;
}

/** Почему заявка ушла менеджеру Ведара, а не следующей компании. */
export type EscalationReason =
  /** Подходящих компаний, которым её ещё не предлагали, не осталось. */
  | 'no_operators'
  /** У заявки не записано согласие на передачу данных компаниям. */
  | 'no_consent';

export const ESCALATION_EVENT_TITLE: Record<EscalationReason, string> = {
  no_operators: 'Заявка передана менеджеру Ведара: компаний, которым её ещё можно предложить, не осталось',
  no_consent: 'Заявка передана менеджеру Ведара: согласия на передачу данных компаниям нет',
};

/** Разметка мессенджера: значения стоят только в тексте, не в атрибутах. */
function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function interestsOf(sd: QueueLeadSource | null): string[] {
  const raw = sd?.interests;
  return Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string' && v.trim() !== '') : [];
}

/**
 * Что просят, строками без разметки: интересы, группа сверх мест, даты,
 * состав, пожелания, план. Имени и телефона здесь нет — они в своих колонках.
 */
function requestFacts(lead: QueueLead): Array<{ label: string | null; value: string }> {
  const sd = lead.source_data;
  const interests = interestsOf(sd);
  const facts: Array<{ label: string | null; value: string }> = [];
  if (interests.length > 0) facts.push({ label: 'Интересы', value: interests.join(', ') });
  // Заявка на большую группу после отказа исполнителя тура (08.11): чей тур и
  // чей отказ — не называется, только группа и дата.
  if (sd?.group_over_seats === true) {
    const people = typeof sd.participants === 'number' ? String(sd.participants) : '?';
    const date = typeof sd.date === 'string' ? `, ${sd.date}` : '';
    facts.push({ label: 'Группа', value: `${people} чел.${date} — исполнитель выбранного тура не смог взять всю группу` });
  }
  for (const line of tripRequestLines(tripFactsOf(sd)).slice(0, 12)) facts.push({ label: null, value: line });
  return facts;
}

function factLine(fact: { label: string | null; value: string }, mask: (s: string) => string): string {
  const value = esc(mask(fact.value));
  return fact.label ? `<b>${fact.label}:</b> ${value}` : value;
}

/** Кнопка, по которой компания открывает заявку в кабинете и берёт её. */
export const OPERATOR_QUEUE_LINK_TEXT = 'Открыть заявку';

/**
 * Сообщение компании о заявке без адресата. Персональных данных нет: его
 * можно отправить в любой чат партнёра (`sendPartnerNotice`).
 */
export function operatorQueueNotice(lead: QueueLead): string {
  const mask = (s: string): string => redactChatPD(s, [lead.name]);
  const facts = requestFacts(lead).map((f) => factLine(f, mask));
  return [
    '<b>Заявка ждёт ответа — её пока никто не взял</b>',
    '',
    ...facts,
    ...(facts.length > 0 ? [''] : []),
    'Заявку видят и другие компании на Ведаре.',
    CONTACT_HIDDEN_NOTE,
  ].join('\n');
}

export interface EscalationCounts {
  /** Скольким компаниям сообщение о заявке дошло. */
  notified: number;
  /** Скольким не дошло: их чаты сообщение не приняли. */
  undelivered: number;
}

function escalationWhy(reason: EscalationReason, counts: EscalationCounts): string[] {
  if (reason === 'no_consent') {
    const lines = ['Согласия на передачу данных компаниям у заявки нет, поэтому очередь её компаниям не предлагает. Свяжитесь с человеком сами.'];
    // Заявка могла уйти компаниям до 11.12, когда очередь согласия не спрашивала.
    if (counts.notified > 0) lines.push(`До этого сообщение о ней получили компаний: ${counts.notified}.`);
    return lines;
  }
  const lines: string[] = [];
  if (counts.notified > 0) lines.push(`Сообщение о заявке получили компаний: ${counts.notified}. Её никто не взял.`);
  if (counts.undelivered > 0) lines.push(`Не дошло компаниям: ${counts.undelivered} — их чаты сообщение не приняли.`);
  if (counts.notified === 0 && counts.undelivered === 0) lines.push('Компаний с подключённым чатом для этой заявки не нашлось.');
  lines.push('Компаний, которым её ещё можно предложить, не осталось.');
  return lines;
}

/**
 * Сообщение менеджеру Ведара: `text` с именем и телефоном — только в MAX,
 * `stub` без них — в Telegram (`sendPdAlert`).
 */
export function adminEscalationAlert(
  lead: QueueLead,
  reason: EscalationReason,
  counts: EscalationCounts,
  cabinetUrl: string,
): Pick<PdAlertParams, 'text' | 'stub' | 'buttons'> {
  const head = reason === 'no_consent'
    ? '<b>Заявка без согласия на передачу — ответьте сами</b>'
    : '<b>Заявка без ответа — нужна ручная обработка</b>';
  const facts = requestFacts(lead);
  const why = escalationWhy(reason, counts);
  return {
    text: [
      head,
      '',
      `<b>Имя:</b> ${esc(lead.name)}`,
      `<b>Телефон:</b> ${esc(lead.phone)}`,
      ...facts.map((f) => factLine(f, (s) => s)),
      '',
      ...why,
      `<code>${esc(lead.id)}</code>`,
    ].join('\n'),
    stub: [
      head,
      '',
      `Заявка <code>${esc(lead.id)}</code>.`,
      // Поля анкеты и плана — свободный ввод публичной формы: в Telegram только
      // сквозь чистку, телефон и почта оттуда не уходят.
      ...facts.map((f) => factLine(f, (s) => redactPII(s))),
      '',
      ...why,
      'Имя и телефон — в MAX и в кабинете.',
    ].join('\n'),
    buttons: [{ text: 'Открыть заявку', url: cabinetUrl }],
  };
}
