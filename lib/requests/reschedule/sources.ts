/**
 * Заявки и брони одного выезда («тур + дата») и канал каждого туриста (#5013).
 *
 * Источников три: бронь, запрос мест и заявка на тур с датой. Заявка, по
 * которой уже есть живая бронь, второй раз не считается. Заявка с
 * неподтверждённым контактом партнёру ещё не выдана — сюда не входит.
 *
 * Канал — только подтверждённая связь этой заявки: чат, открывший её ключом,
 * чат, записанный при создании, привязанный аккаунт. По телефону и имени
 * получатель не ищется. MAX раньше Telegram. Чат MAX, известный лишь номером
 * пользователя (вход на сайт через MAX), записывается как «u<номер>».
 */
import { leadReleasedSql } from '@/lib/leads/contact-verify';

export type SourceKind = 'booking' | 'seat_request' | 'lead';

type Row = Record<string, unknown>;
export interface Db { query<T extends Row = Row>(sql: string, params?: unknown[]): Promise<{ rows: T[]; rowCount: number | null }> }

const LEAD_TOUR_SQL = `CASE WHEN l.source_data->>'tour_id' ~ '^[0-9]{1,18}$' THEN (l.source_data->>'tour_id')::bigint END`;
/** Заявка, закрытая для партнёра: отказ, отмена, уже бронь. */
const LEAD_OPEN_SQL = `l.status NOT IN ('lost', 'converted', 'cancelled')`;
/**
 * Запрос мест, который ещё можно переносить: одно правило для списка выездов,
 * ответа туриста и подтверждения. `answered_at` у ждущего — оператор уже ответил,
 * и ответ исполняется (1108): через секунды это бронь или отказ.
 */
export const SEAT_OPEN_SQL = `(s.status = 'expired' OR (s.status = 'pending' AND s.answered_at IS NULL))`;

/**
 * Живые источники. `$1` — карточки партнёра (uuid[]), `$2` — даты (text[]),
 * `$3` — тур или NULL.
 */
export const SOURCES_SQL = `
    SELECT 'booking'::text AS kind, b.id::text AS id, b.operator_tour_id AS tour_id, b.booking_date AS d,
           b.tourist_name::text AS name, (b.booking_status IN ('confirmed', 'pending_payment')) AS confirmed,
           b.lead_id, NULL::uuid AS seat_id, b.user_id, b.metadata, b.created_at::timestamptz AS created_at
      FROM operator_bookings b
      JOIN operator_tours ot ON ot.id = b.operator_tour_id AND ot.operator_id = ANY($1::uuid[])
     WHERE b.deleted_at IS NULL AND b.booking_status IN ('new', 'confirmed', 'pending_payment')
       AND b.booking_date = ANY($2::text[]::date[]) AND ($3::bigint IS NULL OR b.operator_tour_id = $3::bigint)
    UNION ALL
    SELECT 'seat_request', s.id::text, s.tour_id, s.tour_date, s.tourist_name::text, FALSE,
           NULL::uuid, s.id, NULL::uuid, NULL::jsonb, s.created_at
      FROM tour_seat_requests s
      JOIN operator_tours ot ON ot.id = s.tour_id AND ot.operator_id = ANY($1::uuid[])
     WHERE ${SEAT_OPEN_SQL}
       AND ((s.status = 'pending' AND s.deadline_at > NOW())
            -- Срок ответа вышел, пока турист выбирал дату: запрос с действующим предложением жив.
            OR EXISTS (
                  SELECT 1 FROM departure_reschedule_recipients dr
                   WHERE dr.source_kind = 'seat_request' AND dr.source_id = s.id::text AND dr.superseded_at IS NULL))
       AND s.tour_date = ANY($2::text[]::date[]) AND ($3::bigint IS NULL OR s.tour_id = $3::bigint)
    UNION ALL
    SELECT 'lead', l.id::text, ot.id, (l.source_data->>'date')::date, l.name::text, FALSE,
           l.id, NULL::uuid, NULL::uuid, NULL::jsonb, l.created_at
      FROM leads l
      JOIN operator_tours ot ON ot.id = ${LEAD_TOUR_SQL} AND ot.operator_id = l.operator_id
     WHERE l.operator_id = ANY($1::uuid[]) AND l.source_data->>'date' = ANY($2::text[])
       AND ${LEAD_OPEN_SQL} AND COALESCE(l.is_self, FALSE) = FALSE AND ${leadReleasedSql('l')}
       AND ($3::bigint IS NULL OR ot.id = $3::bigint)
       AND NOT EXISTS (SELECT 1 FROM operator_bookings bb WHERE bb.lead_id = l.id AND bb.deleted_at IS NULL)`;

/** Чат туриста по его заявке; нет подтверждённой связи — NULL. */
const CHANNEL_LATERAL = `
  LEFT JOIN LATERAL (
    SELECT x.channel, x.chat_id FROM (
      SELECT c.channel, c.chat_id, CASE c.origin WHEN 'created' THEN 0 ELSE 1 END AS rank
        FROM chat_request_links c JOIN agent_request_keys k ON k.id = c.key_id
       WHERE k.expires_at > NOW() AND k.opens_chat
         AND (k.lead_id = src.lead_id OR k.seat_request_id = src.seat_id)
      UNION ALL
      SELECT 'max', lm.guest_max_chat_id::text, 2 FROM leads lm WHERE lm.id = src.lead_id AND lm.guest_max_chat_id IS NOT NULL
      UNION ALL
      SELECT 'telegram', lt.telegram_chat_id::text, 2 FROM leads lt WHERE lt.id = src.lead_id
      UNION ALL
      SELECT sr.reply_channel::text, sr.tourist_chat_id::text, 2 FROM tour_seat_requests sr
       WHERE (sr.id = src.seat_id OR (src.kind = 'booking' AND sr.booking_id::text = src.id))
         AND sr.reply_channel IN ('max', 'telegram')
      UNION ALL
      SELECT CASE WHEN src.metadata->>'platform' = 'max' THEN 'max' ELSE 'telegram' END, src.metadata->>'tg_chat_id', 2
      UNION ALL
      SELECT 'max', 'u' || um.max_user_id::text, 3 FROM users um WHERE um.id = src.user_id AND um.max_user_id IS NOT NULL
      UNION ALL
      SELECT 'telegram', COALESCE(ut.telegram_chat_id, ut.telegram_id)::text, 3 FROM users ut WHERE ut.id = src.user_id
    ) x
    WHERE COALESCE(x.chat_id, '') <> ''
    ORDER BY (x.channel = 'max') DESC, x.rank, x.chat_id
    LIMIT 1
  ) ch ON TRUE`;

export const DEPARTURES_SQL = `
  WITH src AS (${SOURCES_SQL})
  SELECT src.tour_id::text AS tour_id, to_char(src.d, 'YYYY-MM-DD') AS date, ot.title, ot.operator_id::text AS partner_id,
         bool_or(src.confirmed) AS has_booking, bool_or(NOT src.confirmed) AS has_requests,
         ot.multi_day_count, ot.duration_hours
    FROM src JOIN operator_tours ot ON ot.id = src.tour_id
   GROUP BY src.tour_id, src.d, ot.title, ot.operator_id, ot.multi_day_count, ot.duration_hours
   ORDER BY src.d, ot.title, src.tour_id`;

export interface DepartureRow {
  tourId: number;
  date: string;
  title: string;
  partnerId: string;
  hasBooking: boolean;
  hasRequests: boolean;
  multi_day_count: number | null;
  duration_hours: number | null;
}

/** Выезды партнёра на даты, включая те, на которые есть только неподтверждённые заявки. */
export async function loadPartnerDepartures(db: Db, partnerIds: readonly string[], dates: readonly string[]): Promise<DepartureRow[]> {
  if (partnerIds.length === 0 || dates.length === 0) return [];
  const { rows } = await db.query<{
    tour_id: string; date: string; title: string; partner_id: string; has_booking: boolean; has_requests: boolean;
    multi_day_count: number | null; duration_hours: string | number | null;
  }>(DEPARTURES_SQL, [[...partnerIds], [...dates], null]);
  return rows.map((r) => ({
    tourId: Number(r.tour_id), date: r.date, title: r.title, partnerId: r.partner_id,
    hasBooking: r.has_booking, hasRequests: r.has_requests,
    multi_day_count: r.multi_day_count, duration_hours: r.duration_hours === null ? null : Number(r.duration_hours),
  }));
}

export const DEPARTURE_SOURCES_SQL = `
  WITH src AS (${SOURCES_SQL})
  SELECT src.kind, src.id, src.name, src.confirmed, src.lead_id::text AS lead_id, ch.channel, ch.chat_id
    FROM src ${CHANNEL_LATERAL}
   WHERE $4::text IS NULL OR (src.kind = $4::text AND src.id = $5::text)
   ORDER BY src.created_at, src.kind, src.id`;

export interface DepartureSource {
  kind: SourceKind;
  id: string;
  /** Имя туриста — ПД: только владельцу в MAX и в его кабинете. */
  name: string | null;
  confirmed: boolean;
  leadId: string | null;
  channel: 'max' | 'telegram' | null;
  chatId: string | null;
}

/** Заявки и брони выезда; `only` — одна из них. */
export async function loadDepartureSources(
  db: Db, partnerId: string, tourId: number, date: string, only: { kind: SourceKind; id: string } | null,
): Promise<DepartureSource[]> {
  const { rows } = await db.query<{
    kind: SourceKind; id: string; name: string | null; confirmed: boolean; lead_id: string | null;
    channel: 'max' | 'telegram' | null; chat_id: string | null;
  }>(DEPARTURE_SOURCES_SQL, [[partnerId], [date], tourId, only?.kind ?? null, only?.id ?? null]);
  return rows.map((r) => ({
    kind: r.kind, id: r.id, name: r.name?.trim() || null, confirmed: r.confirmed, leadId: r.lead_id,
    channel: r.chat_id ? r.channel : null, chatId: r.chat_id,
  }));
}

// ── Перенос самой записи после подтверждения партнёром ───────────────────────

/** Сколько мест держит источник и жив ли он. Число — для проверки календаря, наружу не отдаётся. */
export const LOCK_SOURCE_SQL: Readonly<Record<SourceKind, string>> = {
  booking: `
    SELECT to_char(b.booking_date, 'YYYY-MM-DD') AS date, b.participants::int AS participants, b.booking_status::text AS status,
           (b.deleted_at IS NULL AND b.booking_status IN ('new', 'confirmed', 'pending_payment')) AS live, b.operator_tour_id::text AS tour_id
      FROM operator_bookings b WHERE b.id = $1::bigint FOR UPDATE`,
  seat_request: `
    SELECT to_char(s.tour_date, 'YYYY-MM-DD') AS date, s.participants::int AS participants, s.status::text AS status,
           ${SEAT_OPEN_SQL} AS live, s.tour_id::text AS tour_id
      FROM tour_seat_requests s WHERE s.id = $1::uuid FOR UPDATE`,
  lead: `
    SELECT l.source_data->>'date' AS date,
           CASE WHEN l.source_data->>'participants' ~ '^[0-9]{1,3}$' THEN (l.source_data->>'participants')::int ELSE 1 END AS participants,
           l.status::text AS status, ${LEAD_OPEN_SQL} AS live, l.source_data->>'tour_id' AS tour_id
      FROM leads l WHERE l.id = $1::uuid FOR UPDATE`,
};

export interface LockedSource { date: string; participants: number; status: string; live: boolean; tourId: number }

export async function lockSource(db: Db, kind: SourceKind, id: string): Promise<LockedSource | null> {
  const { rows: [r] } = await db.query<{ date: string; participants: number; status: string; live: boolean; tour_id: string }>(LOCK_SOURCE_SQL[kind], [id]);
  return r ? { date: r.date, participants: Number(r.participants), status: r.status, live: r.live, tourId: Number(r.tour_id) } : null;
}

export const MOVE_BOOKING_SQL = `
  WITH u AS (
    UPDATE operator_bookings SET booking_date = $2::date, end_date = $3::date, duration_days = $4::int, updated_at = NOW()
     WHERE id = $1::bigint RETURNING id, booking_status
  )
  INSERT INTO booking_logs (booking_id, from_status, to_status, changed_by, comment)
  SELECT u.id, u.booking_status, u.booking_status, $5::uuid, $6::text FROM u`;

/** Срок ответа по запросу мест идёт заново: на новую дату его ещё никто не спрашивал. */
export const MOVE_SEAT_SQL = `
  UPDATE tour_seat_requests
     SET tour_date = $2::date, status = 'pending', deadline_at = NOW() + INTERVAL '2 hours', updated_at = NOW()
   WHERE id = $1::uuid`;

export const MOVE_LEAD_SQL = `
  WITH u AS (
    UPDATE leads l
       SET source_data = jsonb_set(l.source_data, '{date}', to_jsonb($2::text)),
           comment = regexp_replace(l.comment, 'дата [0-9]{4}-[0-9]{2}-[0-9]{2},', 'дата ' || $2::text || ','),
           desired_dates = CASE WHEN l.desired_dates = $3::text THEN $2::text ELSE l.desired_dates END
     WHERE l.id = $1::uuid
    RETURNING l.id
  )
  INSERT INTO lead_activity_log (lead_id, actor, action, details)
  SELECT u.id, 'operator', 'reschedule_confirmed', jsonb_build_object('from', $3::text, 'to', $2::text, 'channel', $4::text)
    FROM u`;
