/**
 * «Свои туры» гида — туры, которые гид продаёт сам (`operator_tours.operator_id`
 * = его карточка; первый такой гид заведён миграцией 1338).
 *
 * До 28.10 у гида не было своих туров: тур продавал оператор, гид работал в
 * его команде (`partners.guide_operator_id`), и весь кабинет гида читает туры
 * и брони через оператора. Брони собственных туров гида при этом записывались,
 * но подтвердить их было нечем: кабинет броней и календарь открыты только
 * категории `operator` (lib/operators/team-access). Владелец 28.10 выбрал
 * «раздел в кабинете гида».
 *
 * Здесь — чтение раздела: туры гида, брони и заявки по ним. Кто вправе —
 * карточка вошедшего гида (`getGuidePartnerId`), а не параметр запроса.
 * Смена статуса брони — общее правило продавца тура
 * (`lib/bookings/owner-status`), заявки — `lib/leads/owner-lead-status`,
 * открытие дат — общее `openTourDates`.
 */
import { query } from '@/lib/database';
import { KAMCHATKA_TODAY_SQL } from '@/lib/dates/kamchatka-today-sql';
import { LEAD_WAITING_STATUSES } from '@/lib/leads/owner-lead-words';
import { leadReleasedSql } from '@/lib/leads/contact-verify';
import { leadPeopleSql } from '@/lib/leads/lead-people';
import { publicTourSql } from '@/lib/tours/public-visibility';
import { publishBlockersSql } from '@/lib/guides/own-tour-publish';
import { normalizeField } from '@/lib/guides/tour-edit/store';
import { editorClips, photoCreditsOf, type EditorClip } from '@/lib/tours/editor-media';
import type { TourProgramStep } from '@/lib/tours/tour-write';
import { loadOwnTourEdits, type OwnTourEdit } from '@/lib/tours/moderation-read';
import { tourModerationState, type TourEditChange, type TourModerationState } from '@/lib/tours/moderation';

/**
 * Проверка правки администратором (план готовности 23.11, этап 4): содержание
 * тура идёт на витрину через очередь. Форме гида отдаётся «витрина плюс
 * правка на проверке» и слова о состоянии.
 */
export interface OwnTourModeration {
  state: TourModerationState;
  pending: { changes: TourEditChange[]; wantsPublish: boolean; since: string } | null;
  rejected: OwnTourEdit['rejected'];
}

export interface OwnTour {
  id: string;
  title: string;
  slug: string | null;
  is_published: boolean;
  is_active: boolean;
  base_price: string | null;
  /** Единица цены (`per_person` / `per_tour` / …) — для правки на сайте. */
  price_unit: string | null;
  max_participants: number | null;
  /** Тексты для правки на сайте: анонс и описание как записаны. */
  short_description: string | null;
  description: string | null;
  /** Программа дня, списки и фото — для правки формой на сайте (05.11). null — не записано. */
  program: TourProgramStep[] | null;
  included: string[] | null;
  not_included: string[] | null;
  what_to_bring: string[] | null;
  safety_notes: string[] | null;
  photos: string[];
  /** Клипы тура (1194) — ключи хранилища и адреса для превью. */
  video_clips: EditorClip[];
  /** Имя карточки гида — подпись «Фото: …» по умолчанию. */
  partner_name: string;
  /** Подписи снимков тура из карты партнёра (адрес → автор). */
  photo_credits: Record<string, string>;
  season_start: string | null;
  season_end: string | null;
  /** Открытые будущие даты с местами — как их видит календарь тура. */
  open_dates: number;
  /** Ответ шлюза каталога (`publicTourSql`) — видит ли тур турист. */
  on_storefront: boolean;
  /**
   * Чего не хватает до сайта — витринный гейт своего тура гида
   * (lib/guides/own-tour-publish, тот же SQL, что у кнопки «Опубликовать»).
   * Пусто — опубликовать можно.
   */
  blockers: string[];
  /** Что с проверкой правки: на проверке, возвращена, на витрине, черновик. */
  moderation: OwnTourModeration;
}

export interface OwnBooking {
  id: string;
  tour_id: string;
  tour_title: string;
  booking_date: string;
  participants: number;
  booking_status: string;
  tourist_name: string | null;
  tourist_phone: string | null;
  tourist_email: string | null;
  special_requests: string | null;
  created_at: string;
}

export interface OwnLead {
  id: string;
  created_at: string;
  status: string | null;
  name: string | null;
  phone: string | null;
  email: string | null;
  comment: string | null;
  desired_dates: string | null;
  group_size: number | null;
  /**
   * Что записала дверь заявки (#3211, «Завести бронь» из заявки): число людей
   * (`lib/leads/lead-people`), тур и дата заявки на тур. null — не записано;
   * форма брони тогда спрашивает сама, а не подставляет догадку.
   */
  people: number | null;
  tour_id: string | null;
  requested_date: string | null;
  /** Брони, заведённые из этой заявки, — только по турам гида. */
  bookings: Array<{ id: string; booking_date: string; booking_status: string }>;
}

/**
 * Туры гида: опубликованные и черновики, с числом открытых будущих дат и тем,
 * чего не хватает до сайта. Поля содержания — «витрина плюс правка на
 * проверке»: форма показывает то, что гид ввёл. Правки не прочитались —
 * исключение, а не «правок нет»: сохранение формы со значениями витрины
 * стёрло бы черновик (§4.0).
 */
export async function loadOwnTours(partnerId: string): Promise<OwnTour[]> {
  const { rows: liveRows } = await query<Omit<OwnTour, 'moderation'> & { photos: unknown; video_clips: unknown; photo_credits: unknown }>(
    `SELECT ot.id::text AS id, ot.title, ot.slug, COALESCE(ot.is_published, FALSE) AS is_published,
            COALESCE(ot.is_active, FALSE) AS is_active, ot.base_price::text AS base_price, ot.price_unit,
            ot.max_participants, ot.short_description, ot.description,
            ot.program, ot.included, ot.not_included, ot.what_to_bring, ot.safety_notes, ot.photos,
            ot.video_clips, p.name AS partner_name, p.gallery_credits AS photo_credits,
            ot.season_start::text AS season_start, ot.season_end::text AS season_end,
            (SELECT count(*)::int FROM tour_availability a
              WHERE a.operator_tour_id = ot.id AND a.date >= ${KAMCHATKA_TODAY_SQL}
                AND COALESCE(a.is_cancelled, FALSE) = FALSE AND a.deleted_at IS NULL
                AND a.available_slots > 0) AS open_dates,
            ${publicTourSql('ot')} AS on_storefront,
            ${publishBlockersSql()} AS blockers
       FROM operator_tours ot
       JOIN partners p ON p.id = ot.operator_id
      WHERE ot.operator_id = $1::uuid AND ot.deleted_at IS NULL
      ORDER BY COALESCE(ot.is_published, FALSE) DESC, ot.title`,
    [partnerId],
  );
  const ids = liveRows.map((r) => r.id);
  const edits = await loadOwnTourEdits(ids, new Map(liveRows.map((r) => [r.id, r as unknown as Record<string, unknown>])));
  if (edits === null) throw new Error('правки туров на проверке не прочитаны');
  const rows = liveRows.map((live) => {
    const edit = edits.get(live.id) ?? { pending: null, rejected: null };
    const patch = edit.pending?.patch ?? {};
    const moderation: OwnTourModeration = {
      state: tourModerationState({ published: live.is_published === true, pending: edit.pending !== null, rejected: edit.rejected !== null }),
      pending: edit.pending ? { changes: edit.pending.changes, wantsPublish: edit.pending.wantsPublish, since: edit.pending.since } : null,
      rejected: edit.rejected,
    };
    return {
      ...live,
      ...patch,
      // Цена в этом ответе — строкой, как из базы.
      base_price: 'base_price' in patch ? (patch.base_price === null ? null : String(patch.base_price)) : live.base_price,
      moderation,
    } as typeof live & { moderation: OwnTourModeration };
  });
  // Списки на проде бывают и jsonb, и text[] — pg отдаёт их массивами;
  // вид один — тот же, что у правки в чате (normalizeField).
  return rows.map((r) => ({
    ...r,
    program: normalizeField('program', r.program) as TourProgramStep[] | null,
    included: normalizeField('included', r.included) as string[] | null,
    not_included: normalizeField('not_included', r.not_included) as string[] | null,
    what_to_bring: normalizeField('what_to_bring', r.what_to_bring) as string[] | null,
    safety_notes: normalizeField('safety_notes', r.safety_notes) as string[] | null,
    photos: Array.isArray(r.photos) ? r.photos.filter((p): p is string => typeof p === 'string' && p.trim().length > 0) : [],
    video_clips: editorClips(r.video_clips),
    photo_credits: photoCreditsOf(r.photo_credits),
  }));
}

/**
 * Брони по турам гида: все предстоящие и прошедшие за 30 дней — чтобы
 * отметить «завершена» или «не пришёл». Неподтверждённая («new») — любой
 * давности: «Входящие» гида (lib/crm/inbox-sql) держат её до ответа и ведут
 * сюда, и здесь она обязана быть. Контакты туриста — ему, как продавцу
 * тура: тот же состав, что видит оператор в своём кабинете.
 */
export async function loadOwnBookings(partnerId: string): Promise<OwnBooking[]> {
  const { rows } = await query<OwnBooking>(
    `SELECT b.id::text AS id, t.id::text AS tour_id, t.title AS tour_title,
            b.booking_date::text AS booking_date, b.participants, b.booking_status,
            b.tourist_name, b.tourist_phone, b.tourist_email, b.special_requests,
            b.created_at::text AS created_at
       FROM operator_bookings b
       JOIN operator_tours t ON t.id = b.operator_tour_id
      WHERE t.operator_id = $1::uuid AND b.deleted_at IS NULL
        AND (b.booking_date >= CURRENT_DATE - 30 OR b.booking_status = 'new')
      ORDER BY (b.booking_status = 'new') DESC, b.booking_date ASC
      LIMIT 200`,
    [partnerId],
  );
  return rows;
}

/**
 * Заявки, адресованные гиду (форма на его странице, заявка агента на тур), —
 * тот же отбор, что у «Входящих» (lib/crm/inbox-sql, вид `lead`): своя проба
 * владельца (`is_self`) — не заявка. Ждущие ответа — первыми и любой
 * давности: ссылка «Входящих» ведёт сюда, и каждая ждущая обязана тут быть.
 * Ответ — `PATCH /api/guide/own/leads/[id]` (lib/leads/owner-lead-status).
 */
export async function loadOwnLeads(partnerId: string): Promise<OwnLead[]> {
  const { rows } = await query<OwnLead>(
    `SELECT l.id::text AS id, l.created_at::text AS created_at, l.status, l.name, l.phone, l.email,
            l.comment, l.desired_dates, l.group_size,
            ${leadPeopleSql('l')} AS people,
            CASE WHEN l.source_data->>'tour_id' ~ '^[0-9]{1,18}$' THEN l.source_data->>'tour_id' END AS tour_id,
            CASE WHEN l.source_data->>'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN l.source_data->>'date' END AS requested_date,
            COALESCE((
              SELECT json_agg(json_build_object('id', b.id::text, 'booking_date', b.booking_date::text, 'booking_status', b.booking_status)
                              ORDER BY b.created_at DESC)
                FROM operator_bookings b
                JOIN operator_tours bt ON bt.id = b.operator_tour_id
               WHERE b.lead_id = l.id AND b.deleted_at IS NULL AND bt.operator_id = $1::uuid
            ), '[]'::json) AS bookings
       FROM leads l
      WHERE l.operator_id = $1::uuid AND l.is_self = FALSE AND ${leadReleasedSql('l')}
      ORDER BY (l.status = ANY($2::text[])) DESC, l.created_at DESC
      LIMIT 100`,
    [partnerId, [...LEAD_WAITING_STATUSES]],
  );
  return rows;
}
