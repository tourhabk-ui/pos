/**
 * Ответ туриста на предложение перенести выезд (#5013, раздел 3).
 *
 * Выбор даты в одной транзакции записывает ответ и рождает заявку «перенос»,
 * связанную с исходной заявкой или бронью. Сама исходная запись не меняется:
 * новую дату закрепляет только партнёр (lib/requests/reschedule/requests).
 *
 * Нажать вправе только чат, которому предложение отправлено; дата — только из
 * предложения. Повторное нажатие отвечает прежним итогом, второй заявки нет.
 */
import { transaction } from '@/lib/database';
import { kamchatkaDate } from '@/lib/analytics/kamchatka-day';
import { escapeLine } from '@/lib/text/escape-html';
import { requestKeyHash } from '@/lib/mcp/request-status';
import type { ChatReply } from '@/lib/requests/request-chat-service';
import { dayWords, offerParagraphs, parseReschedulePress, type TouristAnswer } from '@/lib/requests/reschedule/rules';
import { db, logFail } from '@/lib/requests/reschedule/offers';
import { SEAT_OPEN_SQL, type Db, type SourceKind } from '@/lib/requests/reschedule/sources';

const TEXT = {
  unknown: 'Кнопка не распознана — ничего не изменено. Откройте последнее сообщение о переносе.',
  notYours: 'Это предложение отправлено не в этот чат — ничего не изменено.',
  failed: 'Ответ не записан: сбой на нашей стороне. Нажмите ещё раз через минуту.',
  superseded: 'Организатор прислал новое предложение вместо этого. Ответьте, пожалуйста, на последнее сообщение.',
  expired: 'Предложение больше не действует: дата выезда уже прошла. Ничего не изменено.',
  closed: 'Ваша заявка на этот выезд уже закрыта или перенесена — ответ не нужен.',
  notInOffer: 'Этой даты нет в предложении. Выберите одну из дат в последнем сообщении.',
  noChat: 'По этой заявке переписка в чате не подключена. Напишите организатору на странице заявки — ссылка в сообщении о ней — или позвоните по телефону оттуда.',
  noThread: 'По этой заявке переписки нет. Ответьте кнопкой с датой или «Не смогу в эти даты» — организатор получит ваш ответ.',
} as const;

const chosenText = (date: string): string =>
  `Записали: вам подходит ${dayWords(date)}. Это заявка, не бронь: дату подтвердит организатор, и мы сразу напишем.`;
const CANNOT_TEXT = 'Передали организатору, что предложенные даты вам не подходят. Ваша заявка не отменена — он ответит вам.';

interface RecipientRow extends Record<string, unknown> {
  id: string; channel: string | null; chat_id: string | null; source_kind: SourceKind; source_id: string;
  partner_id: string; tour_id: string; title: string; original_date: string; reason: string;
  alt_dates: string[]; alt_warned: string[]; superseded: boolean;
  answer: 'date' | 'cannot' | null; answer_date: string | null; request_status: string | null; live: boolean; lead_id: string | null;
}

/** Исходная запись ещё стоит на дате выезда и не закрыта. */
const SOURCE_LIVE_SQL = `CASE r.source_kind
    WHEN 'booking' THEN EXISTS (SELECT 1 FROM operator_bookings b WHERE b.id::text = r.source_id AND b.deleted_at IS NULL
           AND b.booking_status IN ('new', 'confirmed', 'pending_payment') AND b.booking_date = o.original_date)
    WHEN 'seat_request' THEN EXISTS (SELECT 1 FROM tour_seat_requests s WHERE s.id::text = r.source_id
           AND ${SEAT_OPEN_SQL} AND s.tour_date = o.original_date)
    ELSE EXISTS (SELECT 1 FROM leads l WHERE l.id::text = r.source_id
           AND l.status NOT IN ('lost', 'converted', 'cancelled') AND l.source_data->>'date' = to_char(o.original_date, 'YYYY-MM-DD')
           AND NOT EXISTS (SELECT 1 FROM operator_bookings bb WHERE bb.lead_id = l.id AND bb.deleted_at IS NULL))
  END`;

const recipientSql = (where: string): string => `
  SELECT r.id::text AS id, r.channel, r.chat_id, r.source_kind, r.source_id,
         o.partner_id::text AS partner_id, o.tour_id::text AS tour_id, ot.title,
         to_char(o.original_date, 'YYYY-MM-DD') AS original_date, o.reason,
         o.alt_dates::text[] AS alt_dates, o.alt_warned::text[] AS alt_warned,
         (r.superseded_at IS NOT NULL OR o.status = 'superseded') AS superseded,
         r.answer, to_char(r.answer_date, 'YYYY-MM-DD') AS answer_date, q.status AS request_status,
         ${SOURCE_LIVE_SQL} AS live,
         CASE r.source_kind WHEN 'lead' THEN r.source_id
              WHEN 'booking' THEN (SELECT b2.lead_id::text FROM operator_bookings b2 WHERE b2.id::text = r.source_id) END AS lead_id
    FROM departure_reschedule_recipients r
    JOIN departure_reschedule_offers o ON o.id = r.offer_id
    JOIN operator_tours ot ON ot.id = o.tour_id
    LEFT JOIN departure_reschedule_requests q ON q.recipient_id = r.id
   WHERE ${where}`;

export const RECIPIENT_BY_TOKEN_SQL = recipientSql('r.token = $1::uuid');

/**
 * Предложение по ключу статуса: заявка ключа, её бронь или её запрос мест; действующее и последнее.
 * Ответить за туриста может только ключ НОВОЙ заявки (`opens_chat`, 1350): ключ
 * повтора получил бы любой, кто знает чужой телефон, тур и дату. Запросу мест
 * повтор ключа не выдаёт, поэтому его ключ годится и без отметки; переданный
 * другому агенту (`handoff:`) — только статус.
 */
export const RECIPIENT_BY_KEY_SQL = `${recipientSql(`
    r.superseded_at IS NULL AND o.status <> 'draft' AND EXISTS (
      SELECT 1 FROM agent_request_keys k
       WHERE k.key_hash = $1::text AND k.expires_at > NOW()
         AND (k.opens_chat OR (k.seat_request_id IS NOT NULL AND k.tool_name NOT LIKE 'handoff:%')) AND (
         (r.source_kind = 'lead' AND r.source_id = k.lead_id::text)
         OR (r.source_kind = 'seat_request' AND r.source_id = k.seat_request_id::text)
         OR (r.source_kind = 'booking' AND EXISTS (
              SELECT 1 FROM operator_bookings kb WHERE kb.id::text = r.source_id AND kb.lead_id = k.lead_id))
         OR (r.source_kind = 'booking' AND EXISTS (
              SELECT 1 FROM tour_seat_requests ks WHERE ks.id = k.seat_request_id AND ks.booking_id::text = r.source_id))))`)}
   ORDER BY r.created_at DESC LIMIT 1`;

export type AnswerOutcome =
  | { outcome: 'recorded' | 'already'; answer: 'date' | 'cannot'; date: string | null; confirmed: boolean; requestId: string | null }
  | { outcome: 'superseded' | 'expired' | 'closed' | 'not_in_offer' };

/** Итог без записи: предложение заменено, прошло, уже отвечено. null — можно отвечать. */
function settled(r: RecipientRow, today: string): AnswerOutcome | null {
  if (r.answer && r.request_status !== 'superseded') {
    return { outcome: 'already', answer: r.answer, date: r.answer_date, confirmed: r.request_status === 'confirmed', requestId: null };
  }
  if (r.superseded) return { outcome: 'superseded' };
  if (r.original_date < today) return { outcome: 'expired' };
  if (!r.live) return { outcome: 'closed' };
  return null;
}

export const ANSWER_SQL = `
  WITH a AS (
    UPDATE departure_reschedule_recipients r
       SET answer = CASE WHEN $2::date IS NULL THEN 'cannot' ELSE 'date' END, answer_date = $2::date,
           answered_at = NOW(), answered_via = $3::text, claimed_until = NULL
     WHERE r.id = $1::uuid AND r.answer IS NULL AND r.superseded_at IS NULL
    RETURNING r.id, r.offer_id, r.source_kind, r.source_id, r.answer_date
  )
  INSERT INTO departure_reschedule_requests (recipient_id, partner_id, tour_id, source_kind, source_id, from_date, to_date)
  SELECT a.id, o.partner_id, o.tour_id, a.source_kind, a.source_id, o.original_date, a.answer_date
    FROM a JOIN departure_reschedule_offers o ON o.id = a.offer_id
  RETURNING id::text AS id`;

async function applyAnswer(row: RecipientRow, answer: Exclude<TouristAnswer, { kind: 'write' }>, via: 'max' | 'telegram' | 'page', now: Date): Promise<AnswerOutcome> {
  return transaction(async (client) => {
    const tx = client as unknown as Db;
    // Замок строки: два нажатия разом дают одну заявку, второе читает итог первого.
    await tx.query('SELECT 1 FROM departure_reschedule_recipients WHERE id = $1::uuid FOR UPDATE', [row.id]);
    const { rows: [fresh] } = await tx.query<RecipientRow>(recipientSql('r.id = $1::uuid'), [row.id]);
    const done = settled(fresh!, kamchatkaDate(now));
    if (done) return done;
    if (answer.kind === 'date' && (!fresh!.alt_dates.includes(answer.date) || answer.date < kamchatkaDate(now))) return { outcome: 'not_in_offer' };
    const date = answer.kind === 'date' ? answer.date : null;
    const { rows: [q] } = await tx.query<{ id: string }>(ANSWER_SQL, [row.id, date, via]);
    return { outcome: 'recorded', answer: answer.kind === 'date' ? 'date' : 'cannot', date, confirmed: false, requestId: q!.id };
  });
}

async function afterAnswer(o: AnswerOutcome): Promise<void> {
  if (o.outcome !== 'recorded' || !o.requestId) return;
  const { notifyPartner } = await import('@/lib/requests/reschedule/requests');
  await notifyPartner(o.requestId).catch((err: unknown) => logFail('партнёру об ответе туриста не сообщено', err));
}

export function answerWords(o: AnswerOutcome): string {
  switch (o.outcome) {
    case 'superseded': return TEXT.superseded;
    case 'expired': return TEXT.expired;
    case 'closed': return TEXT.closed;
    case 'not_in_offer': return TEXT.notInOffer;
    default:
      if (o.answer === 'cannot') return CANNOT_TEXT;
      return o.confirmed ? `Организатор уже подтвердил перенос на ${dayWords(o.date!)}.` : chosenText(o.date!);
  }
}

/** Нажатие туриста в личном чате. `presserId` — кто нажал, из заверенного апдейта MAX. */
export async function pressReschedule(input: {
  payload: string; channel: 'max' | 'telegram'; chatId: string | number; presserId?: number | null; now?: Date;
}): Promise<ChatReply> {
  const say = (text: string): ChatReply => ({ text: escapeLine(text), buttons: [] });
  const press = parseReschedulePress(input.payload);
  if (!press) return say(TEXT.unknown);
  try {
    const { rows: [r] } = await db.query<RecipientRow>(RECIPIENT_BY_TOKEN_SQL, [press.token]);
    const mine = r && r.channel === input.channel && r.chat_id !== null
      && (r.chat_id === String(input.chatId) || (input.channel === 'max' && input.presserId != null && r.chat_id === `u${input.presserId}`));
    if (!r || !mine) return say(TEXT.notYours);
    if (press.answer.kind === 'write') return await writeToOrganizer(r, input.channel, Number(input.chatId));
    const o = await applyAnswer(r, press.answer, input.channel, input.now ?? new Date());
    await afterAnswer(o);
    return say(answerWords(o));
  } catch (err) {
    logFail('ответ туриста не записан', err);
    return say(TEXT.failed);
  }
}

/** «Написать организатору» — прежняя переписка по заявке, своей здесь нет. */
async function writeToOrganizer(r: RecipientRow, channel: 'max' | 'telegram', chatId: number): Promise<ChatReply> {
  if (!r.lead_id) return { text: TEXT.noThread, buttons: [] };
  if (channel !== 'max') return { text: TEXT.noChat, buttons: [] };
  const { myTripWritePayload, pressMyTripWrite } = await import('@/lib/requests/my-trip-write');
  const { armChatWait } = await import('@/lib/requests/request-chat-service');
  const target = { kind: 'lead' as const, id: r.lead_id };
  const { rows: [l] } = await db.query<{ bound: string | null }>('SELECT guest_max_chat_id::text AS bound FROM leads WHERE id = $1::uuid', [r.lead_id]);
  return l?.bound === String(chatId) ? armChatWait('guest', target, chatId, 'max') : pressMyTripWrite(myTripWritePayload(target), chatId);
}

// ── Страница статуса заявки ──────────────────────────────────────────────────

export interface PageOffer {
  paragraphs: string[];
  dates: Array<{ date: string; label: string; warning: boolean }>;
  /** Можно ли ответить сейчас. */
  open: boolean;
  /** Итог словами, когда ответ уже есть или предложение не действует. */
  result: string | null;
}

async function byKey(rawKey: string): Promise<RecipientRow | null> {
  const { rows: [r] } = await db.query<RecipientRow>(RECIPIENT_BY_KEY_SQL, [requestKeyHash(rawKey)]);
  return r ?? null;
}

const pageView = (r: RecipientRow, today: string): PageOffer => {
  const done = settled(r, today);
  return {
    paragraphs: offerParagraphs({ tourTitle: r.title, originalDate: r.original_date, reason: r.reason, altDates: r.alt_dates, altWarned: r.alt_warned }),
    dates: r.alt_dates.map((date) => ({ date, label: dayWords(date), warning: r.alt_warned.includes(date) })),
    open: done === null, result: done ? answerWords(done) : null,
  };
};

/** Предложение по ключу статуса; null — действующего нет. Отказ базы — исключение. */
export async function readOfferByKey(rawKey: string, now: Date = new Date()): Promise<PageOffer | null> {
  const r = await byKey(rawKey);
  return r ? pageView(r, kamchatkaDate(now)) : null;
}

export async function answerByKey(rawKey: string, answer: Exclude<TouristAnswer, { kind: 'write' }>, now: Date = new Date()): Promise<{ text: string; recorded: boolean } | null> {
  const r = await byKey(rawKey);
  if (!r) return null;
  const o = await applyAnswer(r, answer, 'page', now);
  await afterAnswer(o);
  return { text: answerWords(o), recorded: o.outcome === 'recorded' || o.outcome === 'already' };
}
