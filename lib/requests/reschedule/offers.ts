/**
 * Предложение перенести выезд (#5013, раздел 3): один сервис на бота и /m.
 *
 * Порядок: черновик → 2–3 даты → проверка → «Отправить туристам». До отправки
 * ничего не закрывается и не рассылается. Отправка — одна транзакция (статус
 * черновика меняется один раз, исходная дата закрывается, получатели
 * записываются), затем рассылка по записанным получателям; повтор берёт
 * только тех, кому не дошло (`retryUndelivered`, крон answer-notices).
 *
 * Закрытие исходной даты останавливает только новые заявки: полученные заявки
 * и брони не меняются. Дату, закрытую Ведаром или закрытую партнёром раньше,
 * отправка не переписывает.
 */
import { transaction, query } from '@/lib/database';
import { logText } from '@/lib/log/log-text';
import { kamchatkaDate, shiftDate } from '@/lib/analytics/kamchatka-day';
import { leadReleasedSql } from '@/lib/leads/contact-verify';
import { tourDurationDays } from '@/lib/bookings/duration';
import { tourDurationOf } from '@/lib/bookings/reserve';
import { horizonLastDate } from '@/lib/tours/availability-open';
import { dateInWindow, requestWindow } from '@/lib/tours/request-window';
import { checkTourDepartures, warningReason, type DepartureCheck } from '@/lib/trips/departure-warnings';
import {
  ALT_DATES_MAX, ALT_DATES_MIN, DAY_BLOCK_WORDS, RESCHEDULE_CLOSE_REASON, TOO_MANY_DATES,
  dayWords, offerHtml, touristButtons, type DayBlock,
} from '@/lib/requests/reschedule/rules';
import type { PickDay } from '@/lib/requests/reschedule/screen-types';
import { loadDepartureSources, type Db, type DepartureSource, type SourceKind } from '@/lib/requests/reschedule/sources';

export type OfferDoor = 'max' | 'telegram' | 'miniapp' | 'site';
export type OfferStatus = 'draft' | 'sending' | 'sent' | 'partially_sent' | 'error' | 'superseded' | 'cancelled';

/** Кто действует: карточки партнёра проверяет вызывающий (кабинет чата, сессия мини-приложения). */
export interface OfferActor {
  partnerIds: readonly string[];
  userId: string | null;
  via: OfferDoor;
}

export interface Offer {
  id: string;
  partnerId: string;
  tourId: number;
  tourTitle: string;
  originalDate: string;
  only: { kind: SourceKind; id: string } | null;
  reason: string;
  altDates: string[];
  altWarned: string[];
  status: OfferStatus;
  sentAt: string | null;
  durationDays: number;
}

export const db: Db = { query: (sql, params) => query(sql, params) };

const LOG = '[reschedule]';
export function logFail(what: string, err: unknown): void {
  const code = (err as { code?: unknown })?.code;
  console.error(`${LOG} ${what}:`, typeof code === 'string' ? `SQLSTATE=${logText(code, 10)}` : 'SQLSTATE=нет', logText(err instanceof Error ? err.name : 'сбой', 60));
}

const TOUR_COLUMNS = `ot.title, ot.multi_day_count, ot.duration_hours`;
const OFFER_COLUMNS = `
  o.id::text AS id, o.partner_id::text AS partner_id, o.tour_id::text AS tour_id, ${TOUR_COLUMNS},
  to_char(o.original_date, 'YYYY-MM-DD') AS original_date, o.only_source_kind, o.only_source_id, o.reason,
  o.alt_dates::text[] AS alt_dates, o.alt_warned::text[] AS alt_warned, o.status,
  to_char(o.sent_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS sent_at`;

interface OfferRow extends Record<string, unknown> {
  id: string; partner_id: string; tour_id: string; title: string; multi_day_count: number | null; duration_hours: string | number | null;
  original_date: string; only_source_kind: SourceKind | null; only_source_id: string | null; reason: string;
  alt_dates: string[]; alt_warned: string[]; status: OfferStatus; sent_at: string | null;
}

const toOffer = (r: OfferRow): Offer => ({
  id: r.id, partnerId: r.partner_id, tourId: Number(r.tour_id), tourTitle: r.title, originalDate: r.original_date,
  only: r.only_source_kind && r.only_source_id ? { kind: r.only_source_kind, id: r.only_source_id } : null,
  reason: r.reason, altDates: r.alt_dates, altWarned: r.alt_warned, status: r.status, sentAt: r.sent_at,
  durationDays: tourDurationDays(tourDurationOf(r)),
});

export const OFFER_SQL = `
  SELECT ${OFFER_COLUMNS}
    FROM departure_reschedule_offers o JOIN operator_tours ot ON ot.id = o.tour_id
   WHERE o.id = $1::uuid AND o.partner_id = ANY($2::uuid[])`;

/** null — предложения нет или оно чужое. */
export async function loadOffer(actor: Pick<OfferActor, 'partnerIds'>, offerId: string, exec: Db = db): Promise<Offer | null> {
  const { rows: [r] } = await exec.query<OfferRow>(OFFER_SQL, [offerId, [...actor.partnerIds]]);
  return r ? toOffer(r) : null;
}

const TOUR_SQL = `
  SELECT ot.id::text AS id, ot.operator_id::text AS partner_id, ${TOUR_COLUMNS},
         ot.season_start::text AS season_start, ot.season_end::text AS season_end, ot.duration_type
    FROM operator_tours ot
   WHERE ot.id = $1::bigint AND ot.operator_id = ANY($2::uuid[]) AND ot.deleted_at IS NULL`;

interface TourRow extends Record<string, unknown> {
  id: string; partner_id: string; title: string; multi_day_count: number | null; duration_hours: string | number | null;
  season_start: string | null; season_end: string | null; duration_type: string | null;
}

async function loadTour(partnerIds: readonly string[], tourId: number, exec: Db = db): Promise<TourRow | null> {
  const { rows: [r] } = await exec.query<TourRow>(TOUR_SQL, [tourId, [...partnerIds]]);
  return r ?? null;
}

// ── Черновик ─────────────────────────────────────────────────────────────────

export const DRAFT_SQL = `
  INSERT INTO departure_reschedule_offers AS o
         (partner_id, tour_id, original_date, only_source_kind, only_source_id, reason, warning_snapshot, created_via, created_by)
  VALUES ($1::uuid, $2::bigint, $3::date, $4::text, $5::text, $6::text, $7::jsonb, $8::text, $9::uuid)
  ON CONFLICT (partner_id, tour_id, original_date, COALESCE(only_source_kind, ''), COALESCE(only_source_id, ''))
        WHERE status = 'draft'
  DO UPDATE SET reason = EXCLUDED.reason, warning_snapshot = EXCLUDED.warning_snapshot, updated_at = NOW()
  RETURNING o.id::text AS id`;

/** Причина, когда предупреждения Ведара на эти дни нет: сказать о предупреждении было бы неправдой. */
export const REASON_WITHOUT_WARNING = 'погодные условия, по решению организатора';
/** Партнёр закрыл день не из-за погоды (#5013): погоду туристу не называем, его собственную причину — тоже. */
export const REASON_CLOSED = 'в этот день выезд не проводится, по решению организатора';
const CLOSED_NOT_WEATHER_SQL = `
  SELECT bool_and(c.reason <> 'weather') AS other FROM tour_closure_days cd JOIN tour_closures c ON c.id = cd.closure_id
   WHERE cd.tour_id = $1::bigint AND cd.date = $2::date AND cd.released_at IS NULL AND c.status = 'applied'`;

export type StartOutcome =
  | { outcome: 'ok'; offer: Offer; check: DepartureCheck }
  | { outcome: 'not_found' | 'past' | 'no_sources' };

/** «Перенести выезд»: начать или продолжить черновик. Отказ базы — исключение. */
export async function startOffer(
  actor: OfferActor,
  input: { tourId: number; date: string; only?: { kind: SourceKind; id: string } | null; reason?: string | null },
  now: Date = new Date(),
): Promise<StartOutcome> {
  if (input.date < kamchatkaDate(now)) return { outcome: 'past' };
  const tour = await loadTour(actor.partnerIds, input.tourId);
  if (!tour) return { outcome: 'not_found' };
  const only = input.only ?? null;
  const sources = await loadDepartureSources(db, tour.partner_id, input.tourId, input.date, only);
  if (sources.length === 0) return { outcome: 'no_sources' };
  const days = tourDurationDays(tourDurationOf(tour));
  const check = (await checkTourDepartures(input.tourId, [input.date], days, { now: () => now.getTime() })).get(input.date)!;
  const { rows: [held] } = await db.query<{ other: boolean | null }>(CLOSED_NOT_WEATHER_SQL, [input.tourId, input.date]);
  const reason = input.reason?.trim() || (held?.other ? REASON_CLOSED : check.warnings[0] ? warningReason(check.warnings[0]) : REASON_WITHOUT_WARNING);
  const { rows: [r] } = await db.query<{ id: string }>(DRAFT_SQL, [
    tour.partner_id, input.tourId, input.date, only?.kind ?? null, only?.id ?? null, reason, JSON.stringify(check), actor.via, actor.userId,
  ]);
  return { outcome: 'ok', offer: (await loadOffer(actor, r!.id))!, check };
}

// ── Календарь выбора ─────────────────────────────────────────────────────────

const CLOSED_SQL = `
  SELECT to_char(ta.date, 'YYYY-MM-DD') AS date, COALESCE(ta.closed_by = 'platform', FALSE) AS platform
    FROM tour_availability ta
   WHERE ta.operator_tour_id = $1::bigint AND ta.date BETWEEN $2::date AND $3::date
     AND ta.deleted_at IS NULL AND ta.is_cancelled IS TRUE`;

/** Какие дни нельзя предложить. Многодневный тур не начинается, если закрыт любой его день. */
async function readBlocks(
  tour: TourRow, originalDate: string, dates: readonly string[], now: Date, exec: Db = db,
): Promise<Map<string, DayBlock | null>> {
  const today = kamchatkaDate(now);
  const days = tourDurationDays(tourDurationOf(tour));
  const sorted = [...dates].sort();
  const { rows } = sorted.length === 0 ? { rows: [] } : await exec.query<{ date: string; platform: boolean }>(
    CLOSED_SQL, [tour.id, sorted[0], shiftDate(sorted[sorted.length - 1]!, days - 1)],
  );
  const closed = new Map(rows.map((r) => [r.date, r.platform]));
  const window = requestWindow({
    season_start: tour.season_start, season_end: tour.season_end, duration_type: tour.duration_type,
    multi_day_count: tour.multi_day_count, duration_hours: tour.duration_hours === null ? null : Number(tour.duration_hours),
  }, today);
  const last = horizonLastDate(today);
  return new Map(dates.map((d): [string, DayBlock | null] => {
    if (d < today) return [d, 'past'];
    if (d === originalDate) return [d, 'original'];
    if (d > last) return [d, 'too_far'];
    if (!dateInWindow(window, d)) return [d, 'out_of_season'];
    for (let i = 0; i < days; i += 1) {
      const platform = closed.get(shiftDate(d, i));
      if (platform !== undefined) return [d, platform ? 'closed_by_vedar' : 'closed'];
    }
    return [d, null];
  }));
}

const DAYS_WITH_REQUESTS_SQL = `
  SELECT DISTINCT to_char(x.d, 'YYYY-MM-DD') AS date FROM (
    SELECT b.booking_date AS d FROM operator_bookings b
     WHERE b.operator_tour_id = $1::bigint AND b.deleted_at IS NULL AND b.booking_status IN ('new', 'confirmed', 'pending_payment')
    UNION ALL
    SELECT s.tour_date FROM tour_seat_requests s WHERE s.tour_id = $1::bigint AND s.status = 'pending'
    UNION ALL
    SELECT (l.source_data->>'date')::date FROM leads l
     WHERE l.source_data->>'tour_id' = $1::text AND l.source_data->>'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
       AND l.operator_id = $4::uuid AND l.status NOT IN ('lost', 'converted', 'cancelled') AND COALESCE(l.is_self, FALSE) = FALSE AND ${leadReleasedSql('l')}
  ) x WHERE x.d BETWEEN $2::date AND $3::date`;

/** Дни для выбора с `from` по `to` (один месяц за раз). */
export async function pickDays(offer: Offer, from: string, to: string, now: Date = new Date()): Promise<PickDay[]> {
  const dates: string[] = [];
  for (let d = from; d <= to && dates.length < 62; d = shiftDate(d, 1)) dates.push(d);
  const tour = await loadTour([offer.partnerId], offer.tourId);
  if (!tour) return [];
  const [blocks, busy] = await Promise.all([
    readBlocks(tour, offer.originalDate, dates, now),
    db.query<{ date: string }>(DAYS_WITH_REQUESTS_SQL, [String(offer.tourId), from, to, offer.partnerId]),
  ]);
  const open = dates.filter((d) => blocks.get(d) !== 'past');
  const checks = await checkTourDepartures(offer.tourId, open, offer.durationDays, { now: () => now.getTime() });
  const withRequests = new Set(busy.rows.map((r) => r.date));
  return dates.map((date) => {
    const c = checks.get(date);
    return {
      date, block: blocks.get(date) ?? null, warning: c?.state === 'warning', unchecked: c?.state === 'unchecked',
      requests: withRequests.has(date),
    };
  });
}

/** Ближайшие дни, которые можно предложить, — кнопками бота. */
export async function nearestDays(offer: Offer, count: number, now: Date = new Date()): Promise<PickDay[]> {
  const from = shiftDate(kamchatkaDate(now), 1);
  return (await pickDays(offer, from, shiftDate(from, 45), now)).filter((d) => d.block === null).slice(0, count);
}

export type SetDatesOutcome =
  | { outcome: 'ok'; offer: Offer }
  | { outcome: 'refused'; why: string }
  | { outcome: 'not_draft'; offer: Offer }
  | { outcome: 'not_found' };

/** Записать выбор в черновик: от нуля до трёх дат, каждая проверена сервером. */
export async function setOfferDates(actor: OfferActor, offerId: string, dates: readonly string[], now: Date = new Date()): Promise<SetDatesOutcome> {
  const offer = await loadOffer(actor, offerId);
  if (!offer) return { outcome: 'not_found' };
  if (offer.status !== 'draft') return { outcome: 'not_draft', offer };
  const uniq = [...new Set(dates)].sort();
  if (uniq.length > ALT_DATES_MAX) return { outcome: 'refused', why: TOO_MANY_DATES };
  const tour = await loadTour(actor.partnerIds, offer.tourId);
  if (!tour) return { outcome: 'not_found' };
  const refused = refusedWhy(await readBlocks(tour, offer.originalDate, uniq, now));
  if (refused) return { outcome: 'refused', why: refused };
  const checks = await checkTourDepartures(offer.tourId, uniq, offer.durationDays, { now: () => now.getTime() });
  const warned = uniq.filter((d) => checks.get(d)?.state === 'warning');
  const { rowCount } = await db.query(
    `UPDATE departure_reschedule_offers SET alt_dates = $2::text[]::date[], alt_warned = $3::text[]::date[], updated_at = NOW()
      WHERE id = $1::uuid AND status = 'draft'`, [offer.id, uniq, warned],
  );
  const fresh = (await loadOffer(actor, offerId))!;
  return rowCount === 1 ? { outcome: 'ok', offer: fresh } : { outcome: 'not_draft', offer: fresh };
}

function refusedWhy(blocks: ReadonlyMap<string, DayBlock | null>): string | null {
  for (const [d, b] of blocks) if (b) return `${dayWords(d)} предложить нельзя: ${DAY_BLOCK_WORDS[b]}.`;
  return null;
}

/** «Отмена» касается только черновика: отправленное предложение ею не отменяется — вернётся оно само. */
export async function cancelDraft(
  actor: OfferActor, offerId: string,
): Promise<{ outcome: 'cancelled' | 'not_found' } | { outcome: 'not_draft'; offer: Offer }> {
  const { rowCount } = await db.query(
    `UPDATE departure_reschedule_offers SET status = 'cancelled', updated_at = NOW()
      WHERE id = $1::uuid AND partner_id = ANY($2::uuid[]) AND status = 'draft'`, [offerId, [...actor.partnerIds]],
  );
  if (rowCount === 1) return { outcome: 'cancelled' };
  const offer = await loadOffer(actor, offerId);
  if (!offer) return { outcome: 'not_found' };
  return offer.status === 'cancelled' ? { outcome: 'cancelled' } : { outcome: 'not_draft', offer };
}

/** Кому уйдёт предложение — для шага «Проверка». */
export const offerSources = (offer: Offer, exec: Db = db): Promise<DepartureSource[]> =>
  loadDepartureSources(exec, offer.partnerId, offer.tourId, offer.originalDate, offer.only);

// ── Отправка ─────────────────────────────────────────────────────────────────

/** Закрыть исходную дату. Уже закрытую — партнёром или Ведаром — не трогает. */
export const CLOSE_ORIGINAL_SQL = `
  INSERT INTO tour_availability AS ta (operator_tour_id, date, available_slots, is_cancelled, cancellation_reason)
  VALUES ($1::bigint, $2::date, 0, TRUE, $3::text)
  ON CONFLICT (operator_tour_id, date) DO UPDATE
     SET is_cancelled = TRUE, cancellation_reason = EXCLUDED.cancellation_reason, deleted_at = NULL, updated_at = NOW()
   WHERE ta.deleted_at IS NOT NULL OR ta.is_cancelled IS NOT TRUE`;

/** Прежние предложения по этим заявкам заменены: ответ на них заявки уже не создаст. */
export const SUPERSEDE_RECIPIENTS_SQL = `
  WITH s AS (SELECT * FROM unnest($2::text[], $3::text[]) AS t(kind, id)),
  r AS (
    UPDATE departure_reschedule_recipients r SET superseded_at = NOW(), claimed_until = NULL
      FROM s WHERE r.source_kind = s.kind AND r.source_id = s.id AND r.offer_id <> $1::uuid AND r.superseded_at IS NULL
    RETURNING r.id, r.offer_id
  ), q AS (
    UPDATE departure_reschedule_requests q SET status = 'superseded', decided_at = NOW()
      FROM r WHERE q.recipient_id = r.id AND q.status = 'pending'
    RETURNING q.id
  )
  SELECT COALESCE(array_agg(DISTINCT r.offer_id::text), '{}') AS offers FROM r`;

/** Предложение, у которого не осталось действующих получателей, — заменённое. */
const SUPERSEDE_OFFERS_SQL = `
  UPDATE departure_reschedule_offers o SET status = 'superseded', updated_at = NOW()
   WHERE o.id = ANY($1::uuid[]) AND o.status <> 'draft'
     AND NOT EXISTS (SELECT 1 FROM departure_reschedule_recipients r WHERE r.offer_id = o.id AND r.superseded_at IS NULL)`;

/** Турист уже выбрал дату и ждёт партнёра: новым общим предложением его выбор не стирается. */
const CHOSEN_SQL = `
  SELECT q.source_kind, q.source_id FROM departure_reschedule_requests q
   WHERE q.tour_id = $1::bigint AND q.from_date = $2::date AND q.status = 'pending' AND q.to_date IS NOT NULL`;

export type SendOutcome =
  | { outcome: 'sent'; offer: Offer }
  | { outcome: 'refused'; why: string }
  | { outcome: 'not_found' };

class Refused extends Error {}

/** «Отправить туристам». Повторное нажатие второй рассылки не создаёт — отвечает тем же итогом. */
export async function sendOffer(actor: OfferActor, offerId: string, now: Date = new Date(), deps: DeliverDeps = {}): Promise<SendOutcome> {
  let first = false;
  try {
    await transaction(async (client) => {
      const tx = client as unknown as Db;
      const { rows: [lock] } = await tx.query<{ status: OfferStatus }>(
        'SELECT status FROM departure_reschedule_offers WHERE id = $1::uuid AND partner_id = ANY($2::uuid[]) FOR UPDATE', [offerId, [...actor.partnerIds]],
      );
      if (!lock || lock.status !== 'draft') return;
      const offer = (await loadOffer(actor, offerId, tx))!;
      if (offer.altDates.length < ALT_DATES_MIN || offer.altDates.length > ALT_DATES_MAX) throw new Refused('Выберите 2–3 другие даты — без них предложение не отправить.');
      if (offer.originalDate < kamchatkaDate(now)) throw new Refused('Дата выезда уже прошла — предложение не отправлено.');
      const tour = await loadTour(actor.partnerIds, offer.tourId, tx);
      if (!tour) throw new Refused('Тур не найден среди ваших — предложение не отправлено.');
      const bad = refusedWhy(await readBlocks(tour, offer.originalDate, offer.altDates, now, tx));
      if (bad) throw new Refused(`${bad} Измените даты — ничего не отправлено.`);

      let sources = await offerSources(offer, tx);
      if (!offer.only) {
        const { rows: chosen } = await tx.query<{ source_kind: string; source_id: string }>(CHOSEN_SQL, [String(offer.tourId), offer.originalDate]);
        const skip = new Set(chosen.map((c) => `${c.source_kind}:${c.source_id}`));
        sources = sources.filter((s) => !skip.has(`${s.kind}:${s.id}`));
      }
      if (sources.length === 0) throw new Refused('Отправлять некому: заявок, ждущих предложения, на этот выезд нет. Ничего не изменено.');

      const { rows: [old] } = await tx.query<{ offers: string[] }>(SUPERSEDE_RECIPIENTS_SQL, [offer.id, sources.map((s) => s.kind), sources.map((s) => s.id)]);
      if (old && old.offers.length > 0) await tx.query(SUPERSEDE_OFFERS_SQL, [old.offers]);
      await tx.query(
        `INSERT INTO departure_reschedule_recipients (offer_id, source_kind, source_id, channel, chat_id, delivery)
         SELECT $1::uuid, t.kind, t.id, t.channel, t.chat_id, CASE WHEN t.chat_id IS NULL THEN 'no_channel' ELSE 'pending' END
           FROM unnest($2::text[], $3::text[], $4::text[], $5::text[]) AS t(kind, id, channel, chat_id)
         ON CONFLICT (offer_id, source_kind, source_id) DO NOTHING`,
        [offer.id, sources.map((s) => s.kind), sources.map((s) => s.id), sources.map((s) => s.channel), sources.map((s) => s.chatId)],
      );
      // Предложение одному туристу дату выезда остальных не закрывает.
      if (!offer.only) await tx.query(CLOSE_ORIGINAL_SQL, [String(offer.tourId), offer.originalDate, RESCHEDULE_CLOSE_REASON]);
      await tx.query(`UPDATE departure_reschedule_offers SET status = 'sending', sent_at = NOW(), updated_at = NOW() WHERE id = $1::uuid`, [offer.id]);
      first = true;
    });
  } catch (err) {
    if (err instanceof Refused) return { outcome: 'refused', why: err.message };
    throw err;
  }
  if (first) await deliverOffers({ offerId, now }, deps);
  const offer = await loadOffer(actor, offerId);
  if (!offer) return { outcome: 'not_found' };
  if (offer.status === 'cancelled') return { outcome: 'refused', why: 'Этот перенос отменён — ничего не отправлено. Начните заново в «Сегодня».' };
  return { outcome: 'sent', offer };
}

// ── Доставка ─────────────────────────────────────────────────────────────────

export const DELIVERY_MAX_ATTEMPTS = 5;

/** Взять недоставленных: захват на три минуты, дата выезда не прошла, предложение не заменено. */
export const CLAIM_RECIPIENTS_SQL = `
  WITH due AS (
    SELECT r.id FROM departure_reschedule_recipients r
      JOIN departure_reschedule_offers o ON o.id = r.offer_id
     WHERE r.delivery IN ('pending', 'failed') AND r.attempts < ${DELIVERY_MAX_ATTEMPTS}
       AND r.superseded_at IS NULL AND r.answer IS NULL
       AND (r.claimed_until IS NULL OR r.claimed_until < NOW())
       AND o.original_date >= $2::date AND ($1::uuid IS NULL OR o.id = $1::uuid)
     ORDER BY r.created_at LIMIT 50
       FOR UPDATE OF r SKIP LOCKED
  )
  UPDATE departure_reschedule_recipients r
     SET claimed_until = NOW() + INTERVAL '3 minutes', attempts = r.attempts + 1
    FROM due, departure_reschedule_offers o, operator_tours ot
   WHERE r.id = due.id AND o.id = r.offer_id AND ot.id = o.tour_id
  RETURNING r.id::text AS id, r.token::text AS token, r.channel, r.chat_id, r.offer_id::text AS offer_id,
            ot.title, to_char(o.original_date, 'YYYY-MM-DD') AS original_date, o.reason,
            o.alt_dates::text[] AS alt_dates, o.alt_warned::text[] AS alt_warned,
            (r.source_kind = 'lead' OR (r.source_kind = 'booking' AND EXISTS (
               SELECT 1 FROM operator_bookings b WHERE b.id::text = r.source_id AND b.lead_id IS NOT NULL))) AS can_write`;

/** Замок до подсчёта: из двух пересчётов разом последний видит все доставки. */
async function refreshStatus(offerIds: string[]): Promise<void> {
  await transaction(async (client) => {
    await client.query('SELECT 1 FROM departure_reschedule_offers WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE', [offerIds]);
    await client.query(OFFER_STATUS_SQL, [offerIds]);
  });
}

/**
 * Сообщение, не уложившееся в срок, могло всё-таки дойти: тогда оно отмечается
 * дошедшим, и добивка (не раньше чем через 10 минут) не шлёт его второй раз.
 */
export function ifLandsLate(sending: Promise<{ ok: boolean }>, mark: () => Promise<unknown>): void {
  void sending.then((r) => (r.ok ? mark() : undefined)).catch((err: unknown) => logFail('позднее сообщение не отмечено', err));
}

/** Захваченное, но не начатое — вернуть как было: попытки не случилось. */
const RELEASE_SQL = `
  UPDATE departure_reschedule_recipients SET claimed_until = NULL, attempts = GREATEST(attempts - 1, 0) WHERE id = ANY($1::uuid[])`;

const DELIVERED_SQL = `
  UPDATE departure_reschedule_recipients
     SET delivery = CASE WHEN $2::boolean THEN 'sent' ELSE 'failed' END,
         delivered_at = CASE WHEN $2::boolean THEN NOW() END,
         last_error = $3::text,
         claimed_until = CASE WHEN $2::boolean THEN NULL ELSE NOW() + INTERVAL '10 minutes' END
   WHERE id = $1::uuid AND ($2::boolean OR delivery NOT IN ('sent', 'no_channel'))`;

/** Итог рассылки: «отправлено», только когда дошло до каждого. */
export const OFFER_STATUS_SQL = `
  UPDATE departure_reschedule_offers o
     SET status = CASE WHEN c.sent = c.total THEN 'sent' WHEN c.sent > 0 THEN 'partially_sent' ELSE 'error' END, updated_at = NOW()
    FROM (SELECT offer_id, COUNT(*) AS total, COUNT(*) FILTER (WHERE delivery = 'sent') AS sent
            FROM departure_reschedule_recipients WHERE offer_id = ANY($1::uuid[]) GROUP BY offer_id) c
   WHERE o.id = c.offer_id AND o.status IN ('sending', 'sent', 'partially_sent', 'error')`;

export type SendMessage = (
  to: { channel: 'max' | 'telegram'; chatId: string }, html: string, buttons: Array<{ text: string; payload: string }>,
) => Promise<{ ok: true } | { ok: false; code: string }>;

export interface DeliverDeps {
  send?: SendMessage;
  /** После этого момента (мс) новое сообщение не начинается: у крона есть срок. */
  until?: number;
}

/** Срок одного сообщения: зависший мессенджер не держит остальных. */
export const SEND_TIMEOUT_MS = 20_000;
export const outOfTime = (deps: DeliverDeps): boolean => deps.until !== undefined && Date.now() >= deps.until;

export async function within<T>(p: Promise<T>, ms: number, late: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<T>((resolve) => { timer = setTimeout(() => resolve(late), ms); });
  return Promise.race([p, limit]).finally(() => clearTimeout(timer));
}

/** Сообщение туристу в его чат. Код отказа — без текста ошибки: в нём бывает номер чата. */
export const sendToTourist: SendMessage = async (to, html, buttons) => {
  if (to.channel === 'telegram') {
    const { defaultSendTelegram } = await import('@/lib/requests/answer-notice');
    return defaultSendTelegram(to.chatId, html, buttons);
  }
  if (to.chatId.startsWith('u')) {
    const { maxSendToUser } = await import('@/lib/notifications/max-channel');
    const r = await maxSendToUser(to.chatId.slice(1), html, { buttons, format: 'html' });
    return r.ok ? { ok: true } : { ok: false, code: 'api_error' };
  }
  const { defaultSendMax } = await import('@/lib/requests/answer-notice');
  return defaultSendMax(to.chatId, html, buttons);
};

/** Разослать недоставленное: одно предложение или всё, что ждёт (крон). */
export async function deliverOffers(input: { offerId?: string; now?: Date }, deps: DeliverDeps = {}): Promise<{ picked: number; sent: number }> {
  if (outOfTime(deps)) return { picked: 0, sent: 0 };
  const send = deps.send ?? sendToTourist;
  const { rows } = await db.query<{
    id: string; token: string; channel: 'max' | 'telegram'; chat_id: string; offer_id: string; title: string; original_date: string;
    reason: string; alt_dates: string[]; alt_warned: string[]; can_write: boolean;
  }>(CLAIM_RECIPIENTS_SQL, [input.offerId ?? null, kamchatkaDate(input.now ?? new Date())]);
  let sent = 0;
  const done: typeof rows = [];
  for (const r of rows) {
    if (outOfTime(deps)) break;
    done.push(r);
    const words = { tourTitle: r.title, originalDate: r.original_date, reason: r.reason, altDates: r.alt_dates, altWarned: r.alt_warned };
    let res: Awaited<ReturnType<SendMessage>>;
    const sending = send({ channel: r.channel, chatId: r.chat_id }, offerHtml(words), touristButtons(r.token, words, r.can_write));
    try {
      res = await within(sending, SEND_TIMEOUT_MS, { ok: false, code: 'timeout' });
    } catch (err) {
      logFail('сообщение туристу не отправлено', err);
      res = { ok: false, code: 'exception' };
    }
    if (res.ok) sent += 1;
    await db.query(DELIVERED_SQL, [r.id, res.ok, res.ok ? null : res.code.slice(0, 40)]);
    if (!res.ok && res.code === 'timeout') {
      ifLandsLate(sending, async () => {
        await db.query(DELIVERED_SQL, [r.id, true, null]);
        await refreshStatus([r.offer_id]);
      });
    }
  }
  const left = rows.slice(done.length);
  if (left.length > 0) await db.query(RELEASE_SQL, [left.map((r) => r.id)]);
  const offers = [...new Set([...done.map((r) => r.offer_id), ...(input.offerId ? [input.offerId] : [])])];
  if (offers.length > 0) await refreshStatus(offers);
  return { picked: done.length, sent };
}

// ── Кто ответил ──────────────────────────────────────────────────────────────

export type RecipientState = 'waiting' | 'date' | 'cannot' | 'undelivered';

export interface RecipientView {
  name: string | null;
  kind: SourceKind;
  state: RecipientState;
  answerDate: string | null;
  /** Заявка «перенос», ждущая партнёра. */
  requestId: string | null;
  confirmed: boolean;
}

const RECIPIENTS_SQL = `
  SELECT r.source_kind AS kind, r.delivery, r.answer, to_char(r.answer_date, 'YYYY-MM-DD') AS answer_date,
         q.id::text AS request_id, q.status AS request_status,
         COALESCE(b.tourist_name, s.tourist_name, l.name)::text AS name
    FROM departure_reschedule_recipients r
    LEFT JOIN departure_reschedule_requests q ON q.recipient_id = r.id
    LEFT JOIN operator_bookings b ON r.source_kind = 'booking' AND b.id::text = r.source_id
    LEFT JOIN tour_seat_requests s ON r.source_kind = 'seat_request' AND s.id::text = r.source_id
    LEFT JOIN leads l ON r.source_kind = 'lead' AND l.id::text = r.source_id
   WHERE r.offer_id = $1::uuid
   ORDER BY r.created_at, r.id`;

export async function loadRecipients(offerId: string): Promise<RecipientView[]> {
  const { rows } = await db.query<{
    kind: SourceKind; delivery: string; answer: 'date' | 'cannot' | null; answer_date: string | null;
    request_id: string | null; request_status: string | null; name: string | null;
  }>(RECIPIENTS_SQL, [offerId]);
  return rows.map((r) => ({
    name: r.name?.trim() || null, kind: r.kind,
    state: r.answer ?? (r.delivery === 'sent' ? 'waiting' : 'undelivered'),
    answerDate: r.answer_date, requestId: r.request_status === 'pending' ? r.request_id : null, confirmed: r.request_status === 'confirmed',
  }));
}

/** Последнее отправленное предложение по выезду — «Кто ответил» из «Сегодня». */
export async function latestOffer(actor: Pick<OfferActor, 'partnerIds'>, tourId: number, date: string): Promise<Offer | null> {
  const { rows: [r] } = await db.query<OfferRow>(`
    SELECT ${OFFER_COLUMNS}
      FROM departure_reschedule_offers o JOIN operator_tours ot ON ot.id = o.tour_id
     WHERE o.partner_id = ANY($1::uuid[]) AND o.tour_id = $2::bigint AND o.original_date = $3::date
       AND o.only_source_kind IS NULL AND o.status IN ('sending', 'sent', 'partially_sent', 'error')
     ORDER BY o.sent_at DESC LIMIT 1`, [[...actor.partnerIds], String(tourId), date]);
  return r ? toOffer(r) : null;
}
