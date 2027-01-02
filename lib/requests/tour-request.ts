/**
 * lib/requests/tour-request.ts — короткая заявка на тур со страницы тура:
 * имя, телефон, число людей, дата по желанию. Без входа.
 *
 * Бронь тура (`/api/hub/bookings/create`) держит место и остаётся после входа.
 * Гость с 14.12 упирался в экран входа и заявки не оставлял: за 16 дней ни
 * одной. Эта дверь пишет не бронь, а заявку оператору тура — ту же, что у
 * ИИ-агента (`create_booking_request`): общий префикс, по которому узнаётся
 * повтор, те же правила даты, мест, сезона и закрытия парка. Мест она не
 * занимает.
 *
 * Контакт подтверждается после отправки в боте MAX или Telegram (1551,
 * lib/leads/contact-verify); до этого заявку видит только администратор.
 *
 * «Мест нет», «вне сезона», «парк закрыт» и «не смог проверить» — разные
 * исходы (§4.0), и заявки нет ни в одном. Дату можно не называть: тогда её
 * согласует оператор, и календарь не спрашивается.
 *
 * Сторожа: tests/unit/tour-request.test.ts (сервис и дверь — вызовом),
 * tests/unit/booking-form-guest.test.tsx (форма — рендером),
 * tests/integration/lead-contact-verify.pg.test.ts (настоящая база).
 */
import { createHash } from 'node:crypto';
import { pool } from '@/lib/db-pool';
import type { PdConsentRecord } from '@/lib/legal/pd-consent';
import { LEAD_VERIFY_NOT_ISSUED } from '@/lib/leads/contact-verify';
import { createLeadDetailed, findRecentLeadByCommentPrefix } from '@/lib/leads/create';
import { PLATFORM_CLOSED_LEAD_NOTE } from '@/lib/mcp/booking-closed-date';
import { groupOverSeats, groupOverSeatsLine, loadTourGroupFacts } from '@/lib/mcp/booking-capacity';
import { checkBookingPark } from '@/lib/mcp/booking-park-note';
import { createPlannerCache, fetchAvailabilityForTour } from '@/lib/planner/data';
import { tourRequestPrefix } from '@/lib/requests/tour-date-question';
import { isRealDate, kamchatkaToday } from '@/lib/seat-requests/core';
import { tourKeepsSchedule } from '@/lib/seat-requests/service';
import { hitsPartnerClosure, TourDateClosedError } from '@/lib/tours/closed-days';
import { isClosedByPlatform } from '@/lib/tours/date-closure';
import { tourOpenByLinkSql } from '@/lib/tours/public-visibility';
import { dateInWindow, outOfSeasonText, requestWindow, type WindowInput } from '@/lib/tours/request-window';
import { SLOTS_ORIGIN_PLATFORM, VEDAR_SEATS_LEAD_NOTE } from '@/lib/tours/seats-origin';

export const TOUR_FOR_REQUEST_SQL = `
  SELECT ot.id::text AS id, ot.title, ot.operator_id::text AS operator_id, p.name AS operator_name,
         ot.season_start::text AS season_start, ot.season_end::text AS season_end,
         ot.duration_type, ot.multi_day_count, ot.duration_hours
    FROM operator_tours ot
    LEFT JOIN partners p ON p.id = ot.operator_id
   WHERE ot.id = $1::bigint AND ${tourOpenByLinkSql('ot')}`;

type TourRow = WindowInput & { id: string; title: string; operator_id: string | null; operator_name: string | null };

export interface TourRequestInput {
  tourId: number;
  /** null — человек дату не выбрал: её согласует оператор. */
  date: string | null;
  participants: number;
  name: string;
  /** Уже нормализованный телефон. */
  phone: string;
  comment?: string | null;
  consent: PdConsentRecord;
  isSelf?: boolean;
  sourceUrl?: string;
  /** Вошёл через MAX/Telegram — контакт подтверждён при записи; иначе — код в боте. */
  verifiedVia?: 'max' | 'telegram' | null;
  visitor?: Parameters<typeof createLeadDetailed>[0]['visitor'];
  /** Ключ повтора той же отправки формы. Не ПД. */
  formKey?: string | null;
  /** Отпечаток полей этой отправки. Совпал с ключом — та же заявка. */
  formFp?: string | null;
}

export type TourRequestOutcome =
  | { state: 'sent'; leadId: string; created: boolean; comment: string; tourTitle: string; operatorId: string | null; operatorName: string | null }
  | { state: 'bad_date' }
  | { state: 'past' }
  | { state: 'no_tour' }
  | { state: 'route_closed'; why: string }
  | { state: 'out_of_season'; why: string }
  | { state: 'no_seats'; remaining: number }
  /** Тур, календарь или расписание не прочитались — «не знаю», а не «мест нет». */
  | { state: 'unknown' }
  | { state: 'failed' }
  /** Тот же ключ, другие поля: вторую заявку не пишем. */
  | { state: 'key_conflict' };

/** Начало комментария заявки без даты: по нему узнаётся повтор. */
export function undatedRequestPrefix(tourTitle: string, tourId: number | string): string {
  return `[Заявка на тур] Тур "${tourTitle}" (ID${tourId}), дата не выбрана,`;
}

/** Отпечаток полей заявки. Телефон в отпечаток входит, в лог — нет. */
export function tourRequestFingerprint(input: { tourId: number; date: string | null; participants: number; phone: string; name: string }): string {
  return createHash('sha256')
    .update([String(input.tourId), input.date ?? '', String(input.participants), input.phone, input.name.trim()].join('\n'))
    .digest('hex');
}

async function findLeadByFormKey(key: string): Promise<{ id: string; fp: string | null } | null | 'unknown'> {
  try {
    const { rows } = await pool.query<{ id: string; fp: string | null }>(
      `SELECT id::text AS id, source_data->>'form_fp' AS fp
         FROM leads
        WHERE source_data->>'form_key' = $1
          AND created_at > NOW() - INTERVAL '24 hours'
        LIMIT 1`,
      [key],
    );
    const row = rows[0];
    return row?.id ? row : null;
  } catch (err) {
    logFail('повтор по ключу не прочитан', err);
    return 'unknown';
  }
}

function logFail(what: string, err: unknown): void {
  const e = err as { code?: string; message?: string } | null;
  console.error(`[tour-request] ${what}: SQLSTATE ${e?.code ?? 'нет'}`, e?.message ?? String(err));
}

/** Что дата добавляет к заявке, или отказ. */
async function dateNotes(tour: TourRow, date: string, participants: number, today: string): Promise<
  { ok: true; note: string; source: Record<string, unknown> } | { ok: false; outcome: TourRequestOutcome }
> {
  const refuse = (outcome: TourRequestOutcome) => ({ ok: false as const, outcome });
  const tourId = Number(tour.id);
  const park = await checkBookingPark(tour.id, date, today);
  if (park.closed) return refuse({ state: 'route_closed', why: park.closed });
  // Раньше мест и расписания: тур без календаря и группа больше мест иначе
  // прошли бы заявкой на день, который партнёр закрыл (#5013).
  const closed = await hitsPartnerClosure(tour.id, date);
  if (closed === null) return refuse({ state: 'unknown' });
  if (closed) return refuse({ state: 'no_seats', remaining: 0 });

  let slot: Awaited<ReturnType<typeof fetchAvailabilityForTour>>[number] | undefined;
  try {
    [slot] = await fetchAvailabilityForTour(tour.id, date, date, createPlannerCache());
  } catch (err) {
    logFail(`занятость тура ${tour.id} не прочитана`, err);
    return refuse({ state: 'unknown' });
  }
  const remaining = slot?.remaining ?? 0;
  const vedarSeats = slot?.vedarSeats === true;
  const seats = vedarSeats ? { seats_origin: SLOTS_ORIGIN_PLATFORM } : {};
  const seatsNote = vedarSeats ? VEDAR_SEATS_LEAD_NOTE : '';
  if (remaining >= participants) return { ok: true, note: seatsNote, source: seats };

  const hasSchedule = await tourKeepsSchedule(tourId);
  if (hasSchedule === null) return refuse({ state: 'unknown' });
  if (!hasSchedule) {
    const window = requestWindow(tour, today);
    if (window.kind === 'season' && !dateInWindow(window, date)) {
      return refuse({ state: 'out_of_season', why: outOfSeasonText(window, date) });
    }
  }
  const facts = await loadTourGroupFacts(tourId);
  const group = groupOverSeats(facts, { tourId, participants, remaining, hasSchedule, vedarSeats });
  if (group) {
    return {
      ok: true,
      note: ` Группа больше мест: ${groupOverSeatsLine(group)} Возьмёте ли всю группу (ещё машины, несколько выездов)?${seatsNote}`,
      source: { ...seats, group_over_seats: true, seats_on_date: group.seats_on_date, interests: facts?.activityType ? [facts.activityType] : [] },
    };
  }
  // Календаря у тура нет: места знает только оператор.
  if (!hasSchedule) return { ok: true, note: '', source: {} };
  // Дата есть в открытом календаре, людей больше записанных мест: заявка
  // оператору на согласование, места не занимаются (#5012). Число мест в ответ
  // браузера не кладём. Закрытую дату (её нет в открытом календаре) не сохраняем.
  if (slot && remaining < participants) {
    return {
      ok: true,
      note: ` Людей больше, чем записано свободных мест на эту дату. Возьмёте ли всю группу (ещё машины, несколько выездов)?${seatsNote}`,
      source: { ...seats, group_over_seats: true },
    };
  }
  if (remaining === 0) {
    const byVedar = await isClosedByPlatform(tour.id, date);
    if (byVedar === null) return refuse({ state: 'unknown' });
    if (byVedar) return { ok: true, note: PLATFORM_CLOSED_LEAD_NOTE, source: { date_closed_by: 'platform' } };
  }
  return refuse({ state: 'no_seats', remaining: vedarSeats ? 0 : remaining });
}

/** Записать заявку гостя оператору тура. Запись — только после всех проверок. */
export async function sendTourRequest(input: TourRequestInput): Promise<TourRequestOutcome> {
  const today = kamchatkaToday();
  if (input.date !== null) {
    if (!isRealDate(input.date)) return { state: 'bad_date' };
    if (input.date < today) return { state: 'past' };
  }

  let tour: TourRow | undefined;
  try {
    ({ rows: [tour] } = await pool.query<TourRow>(TOUR_FOR_REQUEST_SQL, [String(input.tourId)]));
  } catch (err) {
    logFail(`тур ${input.tourId} не прочитан`, err);
    return { state: 'unknown' };
  }
  if (!tour) return { state: 'no_tour' };

  const dated = input.date === null ? null : await dateNotes(tour, input.date, input.participants, today);
  if (dated && !dated.ok) return dated.outcome;

  const prefix = input.date === null ? undatedRequestPrefix(tour.title, tour.id) : tourRequestPrefix(tour.title, tour.id, input.date);
  const comment = `${prefix} участников ${input.participants}.${dated?.note ?? ''}${input.comment ? ` ${input.comment}` : ''}`;
  const sent = (leadId: string, created: boolean): TourRequestOutcome => ({
    state: 'sent', leadId, created, comment, tourTitle: tour.title, operatorId: tour.operator_id, operatorName: tour.operator_name,
  });

  // Повтор узнаётся, только когда контакт подтверждён мессенджером. Гость пишет
  // телефон сам: по чужому телефону он получил бы ключ чужой заявки. Поэтому у
  // него каждая отправка — своя заявка со своей ссылкой подтверждения.
  const existing = input.verifiedVia ? await findRecentLeadByCommentPrefix(input.phone, prefix, { releasedOnly: true }) : null;
  if (existing) return sent(existing, false);
  if (input.formKey) {
    const prior = await findLeadByFormKey(input.formKey);
    if (prior === 'unknown') return { state: 'unknown' };
    if (prior?.id) {
      if (input.formFp && prior.fp && prior.fp !== input.formFp) return { state: 'key_conflict' };
      return sent(prior.id, false);
    }
  }
  let saved: Awaited<ReturnType<typeof createLeadDetailed>>;
  try {
    saved = await createLeadDetailed({
      name: input.name,
      phone: input.phone,
      comment,
      route_title: tour.title,
      operator_id: tour.operator_id ?? undefined,
      source_url: input.sourceUrl,
      source_data: {
        source: 'tour_page', form: 'tour-request',
        ...(input.formKey ? { form_key: input.formKey, form_fp: input.formFp ?? null } : {}),
        tour_id: tour.id, participants: input.participants,
        ...(input.date === null ? {} : { date: input.date }),
        ...(dated?.source ?? {}),
      },
      pd_consent: input.consent,
      is_self: input.isSelf === true,
      visitor: input.visitor ?? null,
      contact_verify: input.verifiedVia ?? 'required',
      distinct: !input.verifiedVia,
    });
  } catch (err) {
    if (err instanceof TourDateClosedError) return { state: 'no_seats', remaining: 0 };
    throw err;
  }
  if (saved) return sent(saved.id, saved.created);
  if (input.formKey) {
    const again = await findLeadByFormKey(input.formKey);
    if (again && again !== 'unknown' && again.id) return sent(again.id, false);
  }
  return { state: 'failed' };
}

/** Слова человеку, когда заявки нет. `null` — заявка записана. */
export function tourRequestRefusal(o: TourRequestOutcome): { status: number; error: string; field?: string } | null {
  const undated = 'Выберите другую или отправьте заявку без даты: оператор предложит свою.';
  switch (o.state) {
    case 'sent': return null;
    case 'bad_date': return { status: 400, error: 'Такой даты нет в календаре — проверьте дату.', field: 'booking_date' };
    case 'past': return { status: 422, error: 'Эта дата уже прошла — выберите другую.', field: 'booking_date' };
    case 'no_tour': return { status: 404, error: 'Такого тура на Ведаре нет.' };
    case 'route_closed': return { status: 422, error: `Маршрут тура закрыт на эту дату. ${o.why}`, field: 'booking_date' };
    case 'out_of_season': return { status: 422, error: o.why, field: 'booking_date' };
    case 'no_seats':
      return {
        status: 422, field: 'booking_date',
        error: `На эту дату оператор заявку не принимает. ${undated}`,
      };
    case 'key_conflict':
      return { status: 409, error: 'Эта отправка уже записана с другими данными. Обновите страницу, если нужна другая заявка.' };
    case 'unknown': return { status: 503, error: 'Не удалось проверить дату — заявка не отправлена. Попробуйте через минуту или отправьте без даты.' };
    case 'failed': return { status: 503, error: 'Не удалось записать заявку — попробуйте через минуту.' };
  }
}

/** Что сказать после отправки. Срок ответа оператора не обещается: система его не держит. */
export function tourRequestSentText(awaitingContact: boolean, hasVerify: boolean): string {
  if (awaitingContact && !hasVerify) return `Заявка записана. Это не бронь: места не закреплены. ${LEAD_VERIFY_NOT_ISSUED}`;
  return awaitingContact
    ? 'Заявка записана. Оператор получит её, когда вы подтвердите контакт. Это не бронь: места не закреплены.'
    : 'Заявка отправлена оператору. Это не бронь: дату и места подтвердит он.';
}
