/**
 * Заявка «перенос» у партнёра (#5013, раздел 3): карточка, подтверждение,
 * сообщения партнёру и туристу.
 *
 * Дата меняется только здесь и только нажатием партнёра: заявка на перенос и
 * исходная запись под замками, новая дата проверена по календарю, прежняя
 * запись сохраняется той же строкой (связь `source_kind/source_id`). Статус,
 * цена и оплата брони не меняются. Действующее предупреждение на новую дату
 * не запрещает перенос, но партнёр подтверждает его отдельно.
 */
import { transaction } from '@/lib/database';
import { getPublicBaseUrl } from '@/lib/config';
import { kamchatkaDate } from '@/lib/analytics/kamchatka-day';
import { tourDurationDays, tourEndDate } from '@/lib/bookings/duration';
import { assertDaysOpen, readTourDays, ReserveError, tourDurationOf } from '@/lib/bookings/reserve';
import { recordSourceEventQuietly } from '@/lib/crm/events';
import { cabinetPayload } from '@/lib/chat-cabinet/payload';
import { ownerReplyButton } from '@/lib/requests/request-chat';
import { escapeLine } from '@/lib/text/escape-html';
import { checkDeparture, situationWords, stampWords, warningTitle, type DepartureCheck } from '@/lib/trips/departure-warnings';
import { dayWords } from '@/lib/requests/reschedule/rules';
import type { RequestCard } from '@/lib/requests/reschedule/screen-types';
import { db, logFail, ifLandsLate, outOfTime, SEND_TIMEOUT_MS, sendToTourist, within, type DeliverDeps, type OfferActor } from '@/lib/requests/reschedule/offers';
import { lockSource, MOVE_BOOKING_SQL, MOVE_LEAD_SQL, MOVE_SEAT_SQL, type Db, type SourceKind } from '@/lib/requests/reschedule/sources';

export interface RescheduleRequest {
  id: string;
  partnerId: string;
  tourId: number;
  tourTitle: string;
  source: { kind: SourceKind; id: string };
  leadId: string | null;
  fromDate: string;
  /** null — турист ответил «не смогу в эти даты». */
  toDate: string | null;
  status: 'pending' | 'confirmed' | 'superseded';
  /** Имя туриста — ПД. */
  name: string | null;
  answeredAt: string;
  durationDays: number;
}

interface Row extends Record<string, unknown> {
  id: string; partner_id: string; tour_id: string; title: string; source_kind: SourceKind; source_id: string; lead_id: string | null;
  from_date: string; to_date: string | null; status: RescheduleRequest['status']; name: string | null; answered_at: string;
  multi_day_count: number | null; duration_hours: string | number | null; category: string | null;
}

const REQUEST_COLUMNS_SQL = `
  SELECT q.id::text AS id, q.partner_id::text AS partner_id, q.tour_id::text AS tour_id, ot.title, q.source_kind, q.source_id,
         COALESCE(b.lead_id, l.id)::text AS lead_id, to_char(q.from_date, 'YYYY-MM-DD') AS from_date, to_char(q.to_date, 'YYYY-MM-DD') AS to_date,
         q.status, COALESCE(b.tourist_name, s.tourist_name, l.name)::text AS name,
         to_char(q.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS answered_at, ot.multi_day_count, ot.duration_hours, p.category
    FROM departure_reschedule_requests q
    JOIN operator_tours ot ON ot.id = q.tour_id
    JOIN partners p ON p.id = q.partner_id
    LEFT JOIN operator_bookings b ON q.source_kind = 'booking' AND b.id::text = q.source_id
    LEFT JOIN tour_seat_requests s ON q.source_kind = 'seat_request' AND s.id::text = q.source_id
    LEFT JOIN leads l ON q.source_kind = 'lead' AND l.id::text = q.source_id`;

const toRequest = (r: Row): RescheduleRequest => ({
  id: r.id, partnerId: r.partner_id, tourId: Number(r.tour_id), tourTitle: r.title, source: { kind: r.source_kind, id: r.source_id }, leadId: r.lead_id,
  fromDate: r.from_date, toDate: r.to_date, status: r.status, name: r.name?.trim() || null, answeredAt: r.answered_at,
  durationDays: tourDurationDays(tourDurationOf(r)),
});

export const REQUEST_SQL = `${REQUEST_COLUMNS_SQL} WHERE q.id = $1::uuid AND q.partner_id = ANY($2::uuid[])`;

export async function loadRequest(partnerIds: readonly string[], id: string): Promise<RescheduleRequest | null> {
  const { rows: [r] } = await db.query<Row>(REQUEST_SQL, [id, [...partnerIds]]);
  return r ? toRequest(r) : null;
}

export const PENDING_REQUESTS_SQL = `${REQUEST_COLUMNS_SQL}
   WHERE q.partner_id = ANY($1::uuid[]) AND q.status = 'pending' AND GREATEST(q.from_date, q.to_date) >= $2::date
   ORDER BY q.created_at DESC LIMIT 50`;

/** Заявки «перенос», ждущие партнёра, — для мини-приложения. Исходный день прошёл, а выбранный впереди — ещё ждёт. */
export async function loadPendingRequests(partnerIds: readonly string[], now: Date = new Date()): Promise<RescheduleRequest[]> {
  const { rows } = await db.query<Row>(PENDING_REQUESTS_SQL, [[...partnerIds], kamchatkaDate(now)]);
  return rows.map(toRequest);
}

// ── Слова карточки ───────────────────────────────────────────────────────────

export const REQUEST_TITLE = 'Новая заявка на перенос';
export const NOT_A_BOOKING = 'Это заявка, не бронь. Дата станет новой датой выезда только после вашего подтверждения.';

export function requestCard(r: RescheduleRequest, check: DepartureCheck | null): RequestCard {
  return {
    title: REQUEST_TITLE,
    answer: r.toDate ? `выбирает ${dayWords(r.toDate)}` : 'не сможет в предложенные даты — нужен ваш ответ',
    tour: r.tourTitle, was: `было ${dayWords(r.fromDate)}`, answeredAt: `Ответ: ${stampWords(r.answeredAt)}`,
    note: r.toDate ? NOT_A_BOOKING : 'Заявка не отменена. Предложите другие даты или напишите туристу.',
    warnings: check ? [...check.warnings.map((w) => `${warningTitle(w)}. Источник: ${w.sourceTitle}.`), situationWords(check)].filter(Boolean) : [],
  };
}

/** Актуальная обстановка на выбранную дату; даты нет — проверять нечего. */
export const requestCheck = async (r: RescheduleRequest): Promise<DepartureCheck | null> =>
  (r.toDate ? checkDeparture(r.tourId, r.toDate, r.durationDays) : null);

/** Текст карточки для чата; `withName` — только MAX и кабинет владельца. */
/** `where` — где имя увидит читающий, если здесь его нет: менеджеру команды его не показывает и MAX. */
export function requestHtml(r: RescheduleRequest, check: DepartureCheck | null, withName: boolean, where = 'в MAX и в кабинете на сайте'): string {
  const c = requestCard(r, check);
  const who = withName && r.name ? `<b>${escapeLine(r.name)}</b>` : 'Турист';
  return [
    `<b>${c.title}</b>`,
    [`${who} ${r.toDate ? `выбирает <b>${dayWords(r.toDate)}</b>` : c.answer}`, `«${escapeLine(c.tour)}» · ${c.was}`, c.answeredAt].join('\n'),
    ...(c.warnings.length > 0 ? [`На ${dayWords(r.toDate!)}: ${c.warnings.map(escapeLine).join('\n')}`] : []),
    c.note,
    ...(withName ? [] : [`Имя туриста — ${where}.`]),
  ].join('\n\n');
}

export function requestButtons(r: RescheduleRequest): Array<{ text: string; payload: string }> {
  return [
    ...(r.toDate ? [{ text: `Подтвердить ${dayWords(r.toDate)}`, payload: cabinetPayload.rescheduleConfirm(r.id) }] : []),
    { text: r.toDate ? 'Предложить другую дату' : 'Предложить другие даты', payload: cabinetPayload.rescheduleOther(r.id) },
    ...(r.leadId ? [{ ...ownerReplyButton({ kind: 'lead', id: r.leadId }), text: 'Написать' }] : []),
  ];
}

// ── Подтверждение ────────────────────────────────────────────────────────────

export type ConfirmOutcome =
  | { outcome: 'confirmed' | 'already'; request: RescheduleRequest }
  | { outcome: 'warned'; request: RescheduleRequest; check: DepartureCheck }
  | { outcome: 'refused'; why: string }
  | { outcome: 'not_found' };

class Refused extends Error {}

const REFUSED_BY_CODE: Partial<Record<ReserveError['code'], string>> = {
  DATE_BLOCKED: 'эта дата закрыта в вашем календаре. Откройте её или предложите другую.',
  DATE_CLOSED_BY_PLATFORM: 'эту дату закрыл Ведар по описанию тура. Предложите другую.',
};

/** «Подтвердить 6 января»: перенести дату этого туриста и один раз ему сообщить. */
export async function confirmRequest(
  actor: OfferActor, id: string, opts: { despiteWarning?: boolean; now?: Date } = {}, deps: DeliverDeps = {},
): Promise<ConfirmOutcome> {
  const now = opts.now ?? new Date();
  const request = await loadRequest(actor.partnerIds, id);
  if (!request) return { outcome: 'not_found' };
  if (request.status === 'confirmed') return { outcome: 'already', request };
  if (request.status === 'superseded') return { outcome: 'refused', why: 'Вы уже отправили туристу новое предложение — ждём ответа на него. Дата не изменена.' };
  const to = request.toDate;
  if (!to) return { outcome: 'refused', why: 'Турист не выбрал дату — подтверждать нечего. Предложите другие даты или напишите ему.' };
  if (to < kamchatkaDate(now)) return { outcome: 'refused', why: `${dayWords(to)} уже прошло. Предложите другую дату.` };
  if (!opts.despiteWarning) {
    const check = await checkDeparture(request.tourId, to, request.durationDays, { now: () => now.getTime() });
    if (check.state === 'warning') return { outcome: 'warned', request, check };
  }
  let moved = false;
  try {
    await transaction(async (client) => {
      const tx = client as unknown as Db;
      // Тот же замок тура, что у новой брони: одновременная бронь на эту дату подождёт.
      const { rows: [tour] } = await tx.query<{ max_participants: number | null }>(
        'SELECT max_participants FROM operator_tours WHERE id = $1::bigint AND deleted_at IS NULL FOR UPDATE', [request.tourId],
      );
      if (!tour) throw new Refused('Тур не найден — дата не изменена.');
      const { rows: [lock] } = await tx.query<{ status: string }>('SELECT status FROM departure_reschedule_requests WHERE id = $1::uuid FOR UPDATE', [id]);
      if (lock?.status !== 'pending') return;
      const src = await lockSource(tx, request.source.kind, request.source.id);
      if (!src || !src.live || src.tourId !== request.tourId) throw new Refused('Исходная заявка уже закрыта — дата не изменена.');
      if (src.date !== request.fromDate) throw new Refused(`Исходная заявка уже стоит на ${dayWords(src.date)} — дата не изменена.`);
      const end = tourEndDate(to, request.durationDays);
      const days = await readTourDays(client, request.tourId, to, end, request.source.kind === 'booking' ? { excludeBookingId: request.source.id } : {});
      assertDaysOpen(days, {
        participants: src.participants, maxParticipants: tour.max_participants === null ? null : Number(tour.max_participants), durationDays: request.durationDays,
      });
      if (request.source.kind === 'booking') {
        await tx.query(MOVE_BOOKING_SQL, [request.source.id, to, end, request.durationDays, actor.userId, `Перенос выезда с ${request.fromDate} на ${to}: выбор туриста, подтверждение партнёра`]);
      } else if (request.source.kind === 'seat_request') {
        await tx.query(MOVE_SEAT_SQL, [request.source.id, to]);
      } else {
        await tx.query(MOVE_LEAD_SQL, [request.source.id, to, request.fromDate, actor.via]);
      }
      await tx.query(
        `UPDATE departure_reschedule_requests SET status = 'confirmed', decided_at = NOW(), decided_by = $2::uuid, decided_via = $3::text, claimed_until = NULL WHERE id = $1::uuid`,
        [id, actor.userId, actor.via],
      );
      moved = true;
    });
  } catch (err) {
    if (err instanceof Refused) return { outcome: 'refused', why: err.message };
    // Слова гейта называют число мест — здесь их нет (#5013: остаток мест не показываем).
    if (err instanceof ReserveError) return { outcome: 'refused', why: `${dayWords(to)} подтвердить нельзя: ${REFUSED_BY_CODE[err.code] ?? 'по вашему календарю на эту дату места заняты. Предложите другую.'}` };
    if ((err as { code?: string })?.code === '23505') return { outcome: 'refused', why: `У этого туриста уже есть заявка на ${dayWords(to)} — дата не изменена.` };
    throw err;
  }
  const fresh = (await loadRequest(actor.partnerIds, id))!;
  const tellTourist = (): Promise<unknown> =>
    notifyTourists({ requestId: id }, deps).catch((err: unknown) => logFail('туристу о подтверждении не сообщено', err));
  if (!moved) {
    if (fresh.status !== 'confirmed') return { outcome: 'refused', why: 'Заявка на перенос уже закрыта — дата не изменена.' };
    // Два нажатия разом: замок второго мог заслонить строку от сообщения первого (SKIP LOCKED).
    // Захват не даст отправить дважды.
    await tellTourist();
    return { outcome: 'already', request: fresh };
  }
  if (request.source.kind !== 'seat_request') {
    await recordSourceEventQuietly({
      kind: 'change', sourceKind: request.source.kind === 'booking' ? 'operator_booking' : 'lead', sourceId: request.source.id,
      actorKind: 'partner_user', actorUserId: actor.userId, title: `Дата выезда: ${dayWords(request.fromDate)} → ${dayWords(to)}`,
      payload: { change: 'reschedule', from: request.fromDate, to },
    });
  }
  await tellTourist();
  return { outcome: 'confirmed', request: fresh };
}

/** Итог партнёру. У запроса мест срок ответа пошёл заново — сказать, что на него надо ответить. */
export function confirmedWords(r: RescheduleRequest): string {
  const base = `Готово: новая дата выезда — ${dayWords(r.toDate!)}, было ${dayWords(r.fromDate)}. Туристу сообщаем.`;
  return r.source.kind === 'seat_request' ? `${base} Запрос мест перенесён на новую дату — ответьте на него во «Входящих» в течение двух часов.` : base;
}

// ── Сообщения ────────────────────────────────────────────────────────────────

const CLAIM_CONFIRMED_SQL = `
  WITH due AS (
    SELECT q.id FROM departure_reschedule_requests q JOIN departure_reschedule_recipients r ON r.id = q.recipient_id
     WHERE q.status = 'confirmed' AND q.tourist_notified_at IS NULL AND q.tourist_attempts < 5 AND r.chat_id IS NOT NULL
       AND (q.claimed_until IS NULL OR q.claimed_until < NOW()) AND q.to_date >= (NOW() AT TIME ZONE 'Asia/Kamchatka')::date
       AND ($1::uuid IS NULL OR q.id = $1::uuid)
     ORDER BY q.decided_at LIMIT 50 FOR UPDATE OF q SKIP LOCKED
  )
  UPDATE departure_reschedule_requests q SET claimed_until = NOW() + INTERVAL '3 minutes', tourist_attempts = q.tourist_attempts + 1
    FROM due, departure_reschedule_recipients r, operator_tours ot
   WHERE q.id = due.id AND r.id = q.recipient_id AND ot.id = q.tour_id
  RETURNING q.id::text AS id, r.channel, r.chat_id, ot.title, q.source_kind,
            to_char(q.from_date, 'YYYY-MM-DD') AS from_date, to_char(q.to_date, 'YYYY-MM-DD') AS to_date,
            (q.source_kind = 'booking' AND EXISTS (SELECT 1 FROM operator_bookings b WHERE b.id::text = q.source_id AND b.booking_status IN ('confirmed', 'pending_payment'))) AS booked`;

const TOURIST_TOLD_SQL = `
  UPDATE departure_reschedule_requests
     SET tourist_notified_at = CASE WHEN $2::boolean THEN NOW() END, claimed_until = CASE WHEN $2::boolean THEN NULL ELSE NOW() + INTERVAL '10 minutes' END
   WHERE id = $1::uuid AND ($2::boolean OR tourist_notified_at IS NULL)`;

/** «Перенос подтверждён» туристу — один раз; недошедшее повторяет крон. */
export async function notifyTourists(input: { requestId?: string } = {}, deps: DeliverDeps = {}): Promise<{ picked: number; sent: number }> {
  if (outOfTime(deps)) return { picked: 0, sent: 0 };
  const send = deps.send ?? sendToTourist;
  const { rows } = await db.query<{
    id: string; channel: 'max' | 'telegram'; chat_id: string; title: string; from_date: string; to_date: string; booked: boolean;
  }>(CLAIM_CONFIRMED_SQL, [input.requestId ?? null]);
  let sent = 0;
  let picked = 0;
  for (const r of rows) {
    if (outOfTime(deps)) break;
    picked += 1;
    const html = [
      '<b>Перенос подтверждён</b>',
      `«${escapeLine(r.title)}»: новая дата выезда — <b>${dayWords(r.to_date)}</b>, было ${dayWords(r.from_date)}.`,
      ...(r.booked ? [] : ['Это дата вашей заявки. Саму заявку организатор подтверждает отдельно.']),
    ].join('\n\n');
    const sending = send({ channel: r.channel, chatId: r.chat_id }, html, []);
    const res = await within(sending, SEND_TIMEOUT_MS, { ok: false, code: 'timeout' })
      .catch((err: unknown) => { logFail('сообщение о подтверждении не отправлено', err); return { ok: false as const, code: 'exception' }; });
    if (res.ok) sent += 1;
    await db.query(TOURIST_TOLD_SQL, [r.id, res.ok]);
    if (!res.ok && res.code === 'timeout') ifLandsLate(sending, () => db.query(TOURIST_TOLD_SQL, [r.id, true]));
  }
  const left = rows.slice(picked);
  if (left.length > 0) {
    await db.query(
      'UPDATE departure_reschedule_requests SET claimed_until = NULL, tourist_attempts = GREATEST(tourist_attempts - 1, 0) WHERE id = ANY($1::uuid[])', [left.map((r) => r.id)],
    );
  }
  return { picked, sent };
}

/** Захват: нажатие туриста и крон не пишут партнёру об одном и том же дважды. */
const CLAIM_PARTNER_SQL = `
  UPDATE departure_reschedule_requests SET claimed_until = NOW() + INTERVAL '3 minutes'
   WHERE id = $1::uuid AND status = 'pending' AND partner_notified_at IS NULL AND (claimed_until IS NULL OR claimed_until < NOW())
  RETURNING id`;
/** Захват снимается только свой: после подтверждения он уже у сообщения туристу. */
const PARTNER_TOLD_SQL = `
  UPDATE departure_reschedule_requests
     SET partner_notified_at = CASE WHEN $2::boolean THEN NOW() ELSE partner_notified_at END,
         claimed_until = CASE WHEN status = 'pending' THEN NULL ELSE claimed_until END
   WHERE id = $1::uuid`;

/** Партнёру: «Новая заявка на перенос». Имя — только в MAX; в Telegram — без имени. */
export async function notifyPartner(requestId: string): Promise<boolean> {
  const { rows: [claimed] } = await db.query<{ id: string }>(CLAIM_PARTNER_SQL, [requestId]);
  if (!claimed) return false;
  let told = false;
  try {
    told = await tellPartner(requestId);
  } finally {
    await db.query(PARTNER_TOLD_SQL, [requestId, told]);
  }
  return told;
}

async function tellPartner(requestId: string): Promise<boolean> {
  const { rows: [row] } = await db.query<Row>(`${REQUEST_COLUMNS_SQL} WHERE q.id = $1::uuid`, [requestId]);
  if (!row) return false;
  const r = toRequest(row);
  const { reachForPartner } = await import('@/lib/partners/reach');
  const reach = await reachForPartner(r.partnerId);
  if (!reach?.reachable) {
    console.error(`[reschedule] партнёру ${r.partnerId} о заявке на перенос не сообщено: ${reach === null ? 'адрес не прочитался' : 'нет ни MAX, ни Telegram'}`);
    return false;
  }
  const { sendPdAlert } = await import('@/lib/notifications/pd-alert');
  const check = await requestCheck(r);
  const buttons = requestButtons(r);
  const res = await sendPdAlert({
    text: requestHtml(r, check, true), stub: requestHtml(r, check, false),
    buttons: [...buttons, { text: 'Открыть в кабинете', url: `${getPublicBaseUrl()}/hub/${row.category === 'guide' ? 'guide' : 'operator'}/inbox` }],
    stubActions: reach.telegramSource === 'partner' ? buttons : [],
    to: { maxChatId: reach.maxChatId, telegramChatId: reach.telegramChatId },
  });
  return (res.channel === 'max' && res.delivered) || res.channel === 'telegram-stub';
}

const UNTOLD_PARTNERS_SQL = `
  SELECT q.id::text AS id FROM departure_reschedule_requests q
   WHERE q.status = 'pending' AND q.partner_notified_at IS NULL
     AND q.created_at BETWEEN NOW() - INTERVAL '12 hours' AND NOW() - INTERVAL '5 minutes'
   ORDER BY q.created_at LIMIT 20`;

/** Письмо партнёру — вместе с проверкой обстановки на новую дату. */
export const PARTNER_TIMEOUT_MS = 30_000;
/**
 * После стольких мс от начала шага крона новое сообщение переноса не начинается:
 * самое долгое (PARTNER_TIMEOUT_MS) должно кончиться до срока шага, 180 с.
 */
export const RESCHEDULE_START_BUDGET_MS = 140_000;

/** Добивка (`out_of_time` — срок вышел, остальное — следующему прогону): предложения туристам, подтверждения туристам, заявки партнёрам. Отказ базы — исключение. */
export async function retryUndelivered(deps: DeliverDeps = {}): Promise<{ offers: number; confirmations: number; partners: number; out_of_time: boolean }> {
  const { deliverOffers } = await import('@/lib/requests/reschedule/offers');
  const offers = await deliverOffers({}, deps);
  const confirmations = await notifyTourists({}, deps);
  const { rows } = await db.query<{ id: string }>(UNTOLD_PARTNERS_SQL);
  let partners = 0;
  for (const r of rows) {
    if (outOfTime(deps)) break;
    const told = notifyPartner(r.id).catch((err: unknown) => { logFail('партнёру не сообщено', err); return false; });
    if (await within(told, PARTNER_TIMEOUT_MS, false)) partners += 1;
  }
  return { offers: offers.sent, confirmations: confirmations.sent, partners, out_of_time: outOfTime(deps) };
}
