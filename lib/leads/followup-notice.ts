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
 * Сообщение компании собирается из того же, что показывает карточка не взятой
 * заявки (`unclaimedSourceData`): та же маска на КАЖДОЕ значение и те же
 * убранные ключи с именами. До 11.12 маска шла по готовой строке, и правила,
 * которые узнают имя по концу текста («Спасибо, Мария»), переставали
 * срабатывать, когда за значением стояло продолжение строки; название жилья
 * печаталось, хотя карточка его прячет. Теперь сообщение не показывает больше,
 * чем карточка. Маска по готовой строке оставлена вторым слоем.
 *
 * Значения берутся только из ключей, которые сообщение читает, и только
 * укороченными (`noticeSource`): `source_data` публичной формы — свободный
 * ввод без предела длины, а маски на длинной строке латиницы или цифр
 * квадратичны (замер проверки 11.12: значение в 80 000 знаков — 19 секунд
 * процессора на одно сообщение, а очередь идёт в процессе веб-сервера).
 *
 * Менеджеру Ведара заявка уходит целиком — через `sendPdAlert`: имя и телефон
 * только в MAX, в Telegram — заглушка без них, тем же составом, что у компании.
 */
import { cutBeforeRedact, redactChatPD } from '@/lib/security/pii-redact';
import { oneLine } from '@/lib/security/one-line';
import { tripFactsOf, tripRequestLines } from '@/lib/planner/trip-request-lines';
import { CONTACT_HIDDEN_NOTE, unclaimedSourceData } from '@/lib/leads/unclaimed-contact';
import { QUEUE_COMPANIES_MAX } from '@/lib/leads/followup-state';
import { ruDate } from '@/lib/manager-queue/words';
import { leadInterestWords } from '@/lib/leads/interest-words';
import type { PdAlertParams } from '@/lib/notifications/pd-alert';

export interface QueueLead {
  id: string;
  name: string;
  phone: string;
  /** Свободный ввод формы; у заявки с главной — NULL. */
  source_data: unknown;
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
  return oneLine(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// ── Что из заявки попадает в сообщение ────────────────────────────────────────

/** Ключи `source_data`, из которых собирается сообщение. Прочие в него не попадают и масок не тратят. */
const NOTICE_KEYS = [
  'interests', 'group_over_seats', 'participants', 'date',
  'arrival', 'departure', 'date_from', 'date_to', 'trip_days', 'party', 'wishes', 'plan',
  'desired_dates', 'trip_group_size',
] as const;

/**
 * Значение длиннее обрезается с многоточием: сообщение ведёт в кабинет, а не
 * заменяет карточку. Обрезается оно до маски (`cutBeforeRedact`), без
 * последнего слова и хвоста телефона: обрубок «+7 914 123-45-» маска не узнала
 * бы, и компания увидела бы то, что карточка прячет (ревью 11.12).
 */
const VALUE_MAX = 200;
/** Готовая строка сообщения — не длиннее. */
const LINE_MAX = 240;
/** Сколько значений всего берётся из заявки (план на три недели — меньше пятисот). */
const VALUES_MAX = 3000;
const LIST_MAX = 60;
const DEPTH_MAX = 8;
/** Предел текста сообщения: у Telegram — 4096 знаков, запас — на разметку и хвост. */
const TEXT_MAX = 3500;
/** Строка на месте того, что в сообщение не вошло. */
export const NOTICE_CUT_LINE = 'Остальное — в заявке в кабинете.';

/** Обрезка по длине; половина суррогатной пары в конце — не символ, мессенджер такой текст не примет. */
function clip(s: string, max: number): string {
  if (s.length <= max) return s;
  let cut = s.slice(0, max);
  const last = cut.charCodeAt(cut.length - 1);
  if (last >= 0xd800 && last <= 0xdbff) cut = cut.slice(0, -1);
  return `${cut}…`;
}

function boundedCopy(value: unknown, budget: { left: number }, depth: number): unknown {
  budget.left -= 1;
  if (typeof value === 'string') {
    const read = cutBeforeRedact(value, VALUE_MAX);
    return read.cut ? `${read.text}…` : read.text;
  }
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    const out: unknown[] = [];
    if (depth >= DEPTH_MAX) return out;
    for (const item of value) {
      if (out.length >= LIST_MAX || budget.left <= 0) break;
      out.push(boundedCopy(item, budget, depth + 1));
    }
    return out;
  }
  const out: Record<string, unknown> = {};
  if (depth >= DEPTH_MAX) return out;
  for (const [k, v] of Object.entries(value)) {
    if (budget.left <= 0) break;
    out[k] = boundedCopy(v, budget, depth + 1);
  }
  return out;
}

/**
 * Копия `source_data` для сообщения: только читаемые ключи, строки не длиннее
 * `VALUE_MAX`, значений не больше `VALUES_MAX`. Не объект (NULL у заявки с
 * главной, массив, строка) — пусто.
 */
function noticeSource(sourceData: unknown): Record<string, unknown> {
  if (!sourceData || typeof sourceData !== 'object' || Array.isArray(sourceData)) return {};
  const sd = sourceData as Record<string, unknown>;
  const budget = { left: VALUES_MAX };
  const out: Record<string, unknown> = {};
  for (const key of NOTICE_KEYS) {
    if (Object.prototype.hasOwnProperty.call(sd, key)) out[key] = boundedCopy(sd[key], budget, 0);
  }
  return out;
}

/** То же, что карточка не взятой заявки показывает компании: без имён, свободный текст — сквозь маску. */
function hiddenSource(lead: QueueLead): Record<string, unknown> {
  const shown = unclaimedSourceData(noticeSource(lead.source_data), [lead.name]);
  return shown && typeof shown === 'object' && !Array.isArray(shown) ? shown as Record<string, unknown> : {};
}

function interestsOf(sd: Record<string, unknown>): string[] {
  const raw = sd.interests;
  return Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string' && v.trim() !== '') : [];
}

interface Fact { label: string | null; value: string }

/** Сколько строк поездки (даты, состав, дни плана, жильё) берёт сообщение. */
const TRIP_LINES_MAX = 12;

/**
 * Что просят, строками без разметки: интересы, группа сверх мест, даты,
 * состав, пожелания, план. Имени и телефона здесь нет — они в своих колонках.
 * `more` — строк поездки больше, чем вошло: сообщение говорит об этом, а не
 * обрывает план молча (план на десять дней с жильём — уже шестнадцать строк).
 */
function requestFacts(sd: Record<string, unknown>): { facts: Fact[]; more: boolean } {
  const interests = interestsOf(sd);
  const facts: Fact[] = [];
  // Коды форм (`volcano`) — словами (`lib/leads/interest-words`): компании
  // уходило «Интересы: volcano, fishing» (разбор текстов 11.12).
  if (interests.length > 0) facts.push({ label: 'Интересы', value: leadInterestWords(interests).join(', ') });
  // Заявка на большую группу после отказа исполнителя тура (08.11): чей тур и
  // чей отказ — не называется, только группа и дата. Дата — тем же видом, что
  // в строке «Даты» (10.01.2027); записана не датой — печатается как записана,
  // пустая — не печатается.
  if (sd.group_over_seats === true) {
    const people = typeof sd.participants === 'number' ? String(sd.participants) : '?';
    const day = typeof sd.date === 'string' ? ruDate(sd.date.trim()) : null;
    facts.push({ label: 'Группа', value: `${people} чел.${day ? `, ${day}` : ''} — исполнитель выбранного тура не смог взять всю группу` });
  }
  const trip = tripRequestLines(tripFactsOf(sd));
  for (const line of trip.slice(0, TRIP_LINES_MAX)) facts.push({ label: null, value: line });
  return { facts: facts.map((f) => ({ label: f.label, value: clip(f.value, LINE_MAX) })), more: trip.length > TRIP_LINES_MAX };
}

function factLine(fact: Fact, mask: (s: string) => string): string {
  const value = esc(mask(fact.value));
  return fact.label ? `<b>${fact.label}:</b> ${value}` : value;
}

/** Готовые строки заявки; не всё вошло — последней стоит `NOTICE_CUT_LINE`. */
function factLines(sd: Record<string, unknown>, mask: (s: string) => string): string[] {
  const { facts, more } = requestFacts(sd);
  const lines = facts.map((f) => factLine(f, mask));
  return more ? [...lines, NOTICE_CUT_LINE] : lines;
}

/**
 * Строки заявки, которые помещаются в сообщение рядом с `fixed` знаками
 * остального текста. Не поместилось — последней стоит `NOTICE_CUT_LINE`:
 * сообщение длиннее предела мессенджер не принял бы вовсе, и заявка
 * возвращалась бы в очередь каждый раз с тем же исходом.
 */
function fitFacts(lines: string[], fixed: number): string[] {
  const out: string[] = [];
  let used = fixed + NOTICE_CUT_LINE.length + 1;
  for (const line of lines) {
    if (used + line.length + 1 > TEXT_MAX) return [...out, NOTICE_CUT_LINE];
    out.push(line);
    used += line.length + 1;
  }
  return out;
}

const textLength = (lines: string[]): number => lines.reduce((n, l) => n + l.length + 1, 0);

/** Кнопка, по которой компания открывает заявку в кабинете и берёт её. */
export const OPERATOR_QUEUE_LINK_TEXT = 'Открыть заявку';

/** Строки заявки без персональных данных: для компании и для заглушки менеджеру в Telegram. */
function hiddenFactLines(lead: QueueLead): string[] {
  return factLines(hiddenSource(lead), (s) => redactChatPD(s, [lead.name]));
}

/**
 * Сообщение компании о заявке без адресата. Персональных данных нет: его
 * можно отправить в любой чат партнёра (`sendPartnerNotice`).
 */
export function operatorQueueNotice(lead: QueueLead): string {
  const head = ['<b>Заявка ждёт ответа — её пока никто не взял</b>', ''];
  const tail = ['Заявку видят и другие компании на Ведаре.', CONTACT_HIDDEN_NOTE];
  const facts = fitFacts(hiddenFactLines(lead), textLength(head) + textLength(tail) + 1);
  return [...head, ...facts, ...(facts.length > 0 ? [''] : []), ...tail].join('\n');
}

export interface EscalationCounts {
  /** Скольким компаниям сообщение о заявке дошло: их чаты его приняли. */
  notified: number;
  /**
   * Скольким заявку отправляли без записи об исходе. Так писала очередь до
   * 11.12: счёт рос на каждую отправку, приняли её или нет. «Получили» об
   * этих компаниях не говорится (`lib/leads/followup-state`).
   */
  sentUnconfirmed: number;
  /** Скольким не дошло: их чаты сообщение не приняли. */
  undelivered: number;
}

/** Про отправки, исход которых очередь не записала: дошло или нет — неизвестно. */
const UNCONFIRMED_NOTE = 'дошло ли сообщение, тогда не записывалось';

/**
 * Число для слов менеджеру: целое от 1 до предела очереди, иначе 0. Как
 * записано оно не печатается: счёт из `source_data` давней заявки мог быть
 * чем угодно, хоть телефоном.
 */
function count(n: unknown): number {
  return typeof n === 'number' && Number.isInteger(n) && n > 0 && n <= QUEUE_COMPANIES_MAX ? n : 0;
}

function escalationWhy(reason: EscalationReason, counts: EscalationCounts): string[] {
  const notified = count(counts.notified);
  const sentUnconfirmed = count(counts.sentUnconfirmed);
  const undelivered = count(counts.undelivered);
  if (reason === 'no_consent') {
    const lines = ['Согласия на передачу данных компаниям у заявки нет, поэтому очередь её компаниям не предлагает. Свяжитесь с человеком сами.'];
    // Заявка могла уйти компаниям до 11.12, когда очередь согласия не спрашивала
    // и не записывала, принял ли чат сообщение.
    if (notified > 0) lines.push(`До этого сообщение о ней получили компаний: ${notified}.`);
    if (sentUnconfirmed > 0) lines.push(`Раньше очередь отправляла её компаниям: ${sentUnconfirmed} — ${UNCONFIRMED_NOTE}.`);
    return lines;
  }
  const lines: string[] = [];
  const seen: string[] = [];
  if (notified > 0) seen.push(`Сообщение о заявке получили компаний: ${notified}.`);
  if (sentUnconfirmed > 0) seen.push(`Раньше очередь отправляла заявку компаниям: ${sentUnconfirmed} — ${UNCONFIRMED_NOTE}.`);
  if (seen.length > 0) lines.push(`${seen.join(' ')} Её никто не взял.`);
  if (undelivered > 0) lines.push(`Не дошло компаниям: ${undelivered} — их чаты сообщение не приняли.`);
  if (seen.length === 0 && undelivered === 0) lines.push('Компаний с подключённым чатом для этой заявки не нашлось.');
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
  const why = escalationWhy(reason, counts);
  const id = `<code>${esc(lead.id)}</code>`;

  const textHead = [head, '', `<b>Имя:</b> ${esc(clip(lead.name, VALUE_MAX))}`, `<b>Телефон:</b> ${esc(clip(lead.phone, VALUE_MAX))}`];
  const textTail = ['', ...why, id];
  // Менеджеру в MAX — как записано в заявке (только укорочено): он и есть тот, кто отвечает человеку.
  const fullFacts = factLines(noticeSource(lead.source_data), (s) => s);

  const stubHead = [head, '', `Заявка ${id}.`];
  const stubTail = ['', ...why, 'Имя и телефон — в MAX и в кабинете.'];
  // В Telegram — тот же состав, что уходит компании: без имён и контактов,
  // вписанных в свободные поля публичной формы.
  const hiddenFacts = hiddenFactLines(lead);

  return {
    text: [...textHead, ...fitFacts(fullFacts, textLength(textHead) + textLength(textTail)), ...textTail].join('\n'),
    stub: [...stubHead, ...fitFacts(hiddenFacts, textLength(stubHead) + textLength(stubTail)), ...stubTail].join('\n'),
    buttons: [{ text: 'Открыть заявку', url: cabinetUrl }],
  };
}
