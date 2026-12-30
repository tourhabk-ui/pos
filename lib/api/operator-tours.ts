/**
 * Operator Tours Service
 * Business logic for tour management
 */

import { TOUR_DESCRIPTION_MAX } from '@/lib/tours/text-limits';
import { z } from 'zod';
import { PHOTO_ADDRESS_TEXT, openablePhotoAddress, photoAddressHasForeignScheme } from '@/lib/tours/photo-address';
import { SCHEDULE_KINDS } from '@/lib/tours/schedule-kind';
import { query, transaction } from '@/lib/database';
import { assertLiveMainPlace, assertLiveRoute } from '@/lib/tours/main-place';
import { assertTourQuota } from '@/lib/operators/cabinet-quotas';
import { getColumnTypes, valueForColumn } from '@/lib/db/column-types';
import { publicTourSql } from '@/lib/tours/public-visibility';
import { openTourDates, type OpenDatesResult } from '@/lib/tours/availability-open';
import {
  TourProgramEditSchema, TourSafetyNotesEditSchema, TourClipsEditSchema, PhotoCreditEditSchema,
} from '@/lib/guides/own-tour-edit';

// ============================================================================
// SCHEMAS
// ============================================================================

/**
 * Поля тура БЕЗ умолчаний — общая основа создания и правки.
 *
 * До 25.09 UpdateTourSchema строилась как CreateTourSchema.partial(), а Zod 4
 * применяет `.default()` и внутри `.partial()`: любой PATCH, где поля не было,
 * записывал умолчание. Кнопка «скрыть тур» или правка мест переключали тур
 * «за человека» на «за тур» (группа из восьми платила бы цену одного) и
 * сбрасывали погодные пороги. Умолчания живут только в CreateTourSchema.
 */
/**
 * Виды места и активности, которые принимает СОЗДАНИЕ тура и СМЕНА вида в
 * правке. Туры, заведённые миграциями, несут и другие значения (jeep_safari,
 * snowmobile, sightseeing, coast, sea, city, cultural, horseback…): правка
 * такого тура не обязана их менять — сохранённое значение проходит как было
 * (`kindChangeRejected`), а новое выбирается только из этих списков.
 */
export const CREATE_LOCATION_TYPES = ['volcano', 'hot_spring', 'bay', 'lake', 'mountain', 'river', 'geyser', 'other'] as const;
export const CREATE_ACTIVITY_TYPES = ['trekking', 'thermal', 'boat_trip', 'rafting', 'fishing', 'bears', 'helicopter', 'jeep', 'other'] as const;

/**
 * Значение вида в правке: любое слово схемы (сохранённое у тура может быть
 * из миграции), но перемену роут сверяет со списками создания.
 */
const KIND_VALUE = z.string().regex(/^[a-z_]{2,40}$/, 'Недопустимое значение вида');

/**
 * Адрес снимка НОВОГО тура: только снимок — путь раздачи картинок сайта
 * (загруженное здесь) или `https://` (lib/tours/photo-address). Путь вроде
 * `/api/admin/…` снимком не является: браузер проверяющего запросил бы его
 * сам, со своей кукой (перепроверка 23.11).
 */
const NewPhotoAddress = z.string().max(500).refine((u) => openablePhotoAddress(u) !== null, PHOTO_ADDRESS_TEXT);

/**
 * Адрес снимка в ПРАВКЕ тура. Форма шлёт снимки целиком, и среди них могут
 * быть старые записи тура, которые новому правилу не отвечают: схема пускает
 * их, если нет чужой схемы (`javascript:`, `data:` …), а роут правки
 * (`PATCH /api/hub/operator/tours/[id]`) требует настоящего снимка от каждого
 * адреса, которого у тура ещё нет.
 */
const PhotoAddress = z.string().max(500).refine((u) => !photoAddressHasForeignScheme(u), PHOTO_ADDRESS_TEXT);

const TourFieldsSchema = z.object({
  title: z.string().min(5).max(255),
  description: z.string().max(TOUR_DESCRIPTION_MAX).nullable().optional(),
  short_description: z.string().max(500).nullable().optional(),
  location_type: z.enum(CREATE_LOCATION_TYPES),
  activity_type: z.enum(CREATE_ACTIVITY_TYPES),
  location_name: z.string().min(3).max(255),
  // Координаты необязательны (§4.0): форма и импорт до 25.09 подставляли
  // 53.0/158.7 — «Петропавловск» у тура в Долине гейзеров. Нет — значит NULL.
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
  base_price: z.number().positive(),
  price_old: z.number().positive().optional(),
  price_unit: z.enum(['per_tour', 'per_person', 'per_day_per_person']),
  max_participants: z.number().positive(),
  min_participants: z.number().positive().optional(),
  duration_hours: z.number().positive().optional(),
  duration_type: z.enum(['day', 'multi_day']).optional(),
  multi_day_count: z.number().positive().optional(),
  season_start: z.string().date().optional(),
  season_end: z.string().date().optional(),
  difficulty: z.enum(['easy', 'medium', 'hard', 'expert']).optional(),
  included: z.array(z.string().max(200)).max(30).optional(),
  not_included: z.array(z.string().max(200)).max(30).optional(),
  what_to_bring: z.array(z.string().max(200)).max(30).optional(),
  photos: z.array(NewPhotoAddress).max(20).optional(),
  tour_image: NewPhotoAddress.optional(),
  agent_route_id: z.string().uuid().optional(),
  /** Маршрут тура (kamchatka_routes.id) — по нему карточка тура находит трек и точки. */
  route_id: z.string().uuid().optional(),
  weather_dependent: z.boolean(),
  min_visibility_m: z.number().positive(),
  max_wind_kmh: z.number().positive(),
  max_precipitation_mm: z.number().nonnegative(),
  tags: z.array(z.string().max(100)).max(20).optional(),
});

export const CreateTourSchema = TourFieldsSchema.extend({
  // Умолчание — как у колонки (миграция 056): «за человека». Прежнее
  // 'per_tour' расходилось с базой, и тур без явной единицы продавался
  // группе по цене одного.
  price_unit: z.enum(['per_tour', 'per_person', 'per_day_per_person']).default('per_person'),
  weather_dependent: z.boolean().default(true),
  min_visibility_m: z.number().positive().default(1000),
  max_wind_kmh: z.number().positive().default(30),
  max_precipitation_mm: z.number().nonnegative().default(2),
  /**
   * Главное место тура (places.id) — выбрано в кабинете при создании; пишется
   * с источником `operator`. Что место живое, проверяет createTour в той же
   * транзакции, что запись тура. Импорт CSV поле не шлёт: оно необязательно.
   */
  main_place_id: z.string().trim().min(1).max(64).nullable().optional(),
});

// Частичная правка: без умолчаний (см. TourFieldsSchema) + поля, которые
// форма редактора отправляет и PATCH разрешает. До 25.09 их не было в схеме,
// и Zod их молча выбрасывал: «Изменения сохранены» — а условия отмены,
// подвоз и публикация не менялись никогда.
export const UpdateTourSchema = TourFieldsSchema.partial().extend({
  // Вид — словом схемы, а не перечнем создания: тур из миграции с
  // jeep_safari отвечал 400 на любую правку, и вместе с полем терялся выбор
  // главного места. Перемену вида роут сверяет со списками создания.
  location_type:     KIND_VALUE.optional(),
  activity_type:     KIND_VALUE.optional(),
  description:       z.string().max(TOUR_DESCRIPTION_MAX).nullable().optional(),
  short_description: z.string().max(500).nullable().optional(),
  price_old:         z.number().positive().nullable().optional(),
  min_participants:  z.number().positive().nullable().optional(),
  duration_hours:    z.number().positive().nullable().optional(),
  duration_type:     z.enum(['day', 'multi_day']).nullable().optional(),
  multi_day_count:   z.number().positive().nullable().optional(),
  season_start:      z.string().date().nullable().optional(),
  season_end:        z.string().date().nullable().optional(),
  difficulty:          z.enum(['easy', 'medium', 'hard', 'expert']).nullable().optional(),
  // Снимки правки: нижняя граница здесь, настоящая проверка — в роуте (см. PhotoAddress).
  photos:              z.array(PhotoAddress).max(20).optional(),
  tour_image:          PhotoAddress.nullable().optional(),
  agent_route_id:      z.string().uuid().nullable().optional(),
  // Маршрут тура (#4678): правка идёт через проверку, как главное место; null — снять.
  route_id:            z.string().uuid().nullable().optional(),
  latitude:            z.number().min(-90).max(90).nullable().optional(),
  longitude:           z.number().min(-180).max(180).nullable().optional(),
  available_slots:     z.number().int().min(0).nullable().optional(),
  next_available_date: z.string().date().nullable().optional(),
  is_active:           z.boolean().optional(),
  is_published:        z.boolean().optional(),
  seasonal_only:       z.boolean().optional(),
  cancellation_policy: z.string().trim().max(2000).nullable().optional(),
  pickup_type:         z.enum(['hotel_pickup', 'meeting_point', 'self_drive']).nullable().optional(),
  pickup_details:      z.string().trim().max(1000).nullable().optional(),
  // Прежнее поле точки сбора (до 932). Форма владельца его не шлёт; пишет
  // ручной крон tour-pickup — дверью правки, через очередь проверки.
  meeting_point:       z.string().trim().max(500).nullable().optional(),
  // Примечание к цене (690): пишет импорт с сайта оператора — тоже дверью.
  price_note:          z.string().trim().max(500).nullable().optional(),
  // Как тур выезжает (#3476, миграция 1457): только в даты календаря, в любой
  // день сезона или не указано (NULL — «даты по запросу», как до 16.11).
  schedule_kind:       z.enum(SCHEDULE_KINDS).nullable().optional(),
  /** Закрепить наверху страницы оператора (1267): true — закрепить, false — снять. */
  pinned:              z.boolean().optional(),
  /**
   * Главное место тура (1286, аудит 15.10 TOUR-PLACE): places.id, выбранный
   * в кабинете из справочника; null — снять связь. Свободного текста нет:
   * что это живое место, проверяет роут запросом к places.
   */
  main_place_id:       z.string().trim().min(1).max(100).nullable().optional(),
  /**
   * Программа дня, правила безопасности, клипы и подпись снимков (08.11) —
   * те же поля и пределы, что у формы гида (lib/guides/own-tour-edit). До
   * этого дня оператор правил их только миграцией или чатом: Zod молча
   * выбрасывал поля, и карточка тура (§11, блоки 6 и 9) у оператора без
   * программы оставалась без неё. null — снять.
   */
  program:             TourProgramEditSchema.optional(),
  safety_notes:        TourSafetyNotesEditSchema.optional(),
  video_clips:         TourClipsEditSchema.optional(),
  /** Не колонка тура: роут пишет её в карту авторов партнёра (gallery_credits). */
  photo_credit:        PhotoCreditEditSchema.optional(),
});

/**
 * Перемена вида в правке тура: новое значение обязано быть из списка
 * создания; сохранённое у тура (в том числе из миграции) проходит как было.
 * Возвращает текст отказа или null.
 */
export function kindChangeRejected(
  input: { location_type?: string; activity_type?: string },
  stored: { location_type?: unknown; activity_type?: unknown },
): string | null {
  const loc = input.location_type;
  if (loc !== undefined && loc !== stored.location_type
      && !(CREATE_LOCATION_TYPES as readonly string[]).includes(loc)) {
    return `Тип места «${loc}» не из списка — выберите тип из списка формы`;
  }
  const act = input.activity_type;
  if (act !== undefined && act !== stored.activity_type
      && !(CREATE_ACTIVITY_TYPES as readonly string[]).includes(act)) {
    return `Вид активности «${act}» не из списка — выберите вид из списка формы`;
  }
  return null;
}

export const AddAvailabilitySchema = z.object({
  dates: z.array(
    z.object({
      date: z.string().date(),
      // Целое от 1 до 500, как у массового открытия: дробное место в
      // integer-колонку не ляжет, и запись упала бы на всей пачке.
      available_slots: z.number().int().min(1).max(500),
      price_override: z.number().positive().optional(),
    })
  ).min(1).max(365),
});

/**
 * Постраничность списка.
 *
 * `searchParams.get()` отдаёт `null`, когда параметра нет, а `.default()`
 * срабатывает только на `undefined`. `z.coerce.number()` при этом превращает
 * `null` в НОЛЬ — и запрос без `?limit=` падал на `.min(1)`, отвечая 500
 * (27.09, список броней оператора). Тот же «Number(null) = 0», что стоил
 * платформе нулевой комиссии в разборе денежного пути 11.09.
 *
 * `preprocess` приводит отсутствие к `undefined` ДО приведения типа — тогда
 * умолчание работает, а мусорная строка по-прежнему отвергается.
 */
const absentAsUndefined = (v: unknown) => (v === null || v === '' ? undefined : v);

export const PaginationSchema = z.object({
  limit: z.preprocess(absentAsUndefined, z.coerce.number().min(1).max(100).default(20)),
  offset: z.preprocess(absentAsUndefined, z.coerce.number().min(0).default(0)),
});

// ============================================================================
// QUERIES
// ============================================================================

export async function getToursByOperator(
  operatorId: string,
  pagination: { limit: number; offset: number } = { limit: 20, offset: 0 }
) {
  const result = await query(
    `SELECT
      t.id, t.title, t.description, t.short_description,
      t.location_type, t.activity_type, t.location_name,
      t.base_price, t.price_old, t.price_unit,
      t.max_participants, t.min_participants, t.is_active, t.is_published,
      -- Видит ли тур турист — ответ того же шлюза, что у каталога, а не
      -- копия условия: бейдж кабинета судит по нему (#2642).
      ${publicTourSql('t')} AS on_storefront,
      t.duration_hours, t.duration_type, t.multi_day_count,
      t.difficulty, t.included, t.not_included, t.what_to_bring,
      t.photos, t.tour_image, t.agent_route_id, t.route_id,
      t.rating, t.review_count,
      t.available_slots, t.next_available_date,
      t.weather_dependent, t.season_start, t.season_end,
      COUNT(b.id) as total_bookings,
      COALESCE(SUM(CASE WHEN b.payment_status = 'paid' THEN b.final_price ELSE 0 END), 0) as total_revenue,
      t.created_at, t.updated_at,
      COALESCE(
        (SELECT json_agg(tag ORDER BY tag) FROM operator_tour_tags WHERE tour_id = t.id),
        '[]'::json
      ) as tags
    FROM operator_tours t
    LEFT JOIN operator_bookings b ON t.id = b.operator_tour_id AND b.deleted_at IS NULL
    WHERE t.operator_id = $1 AND t.deleted_at IS NULL
    GROUP BY t.id
    ORDER BY t.created_at DESC
    LIMIT $2 OFFSET $3`,
    [operatorId, pagination.limit, pagination.offset]
  );

  const countResult = await query(
    `SELECT COUNT(*) AS count, COUNT(*) FILTER (WHERE route_id IS NULL) AS no_route
       FROM operator_tours WHERE operator_id = $1 AND deleted_at IS NULL`,
    [operatorId]
  );

  return {
    rows: result.rows,
    total: parseInt(String(countResult.rows[0]?.count ?? '0'), 10),
    // Туров без маршрута — по всем турам, а не по странице списка (#4678).
    noRoute: parseInt(String(countResult.rows[0]?.no_route ?? '0'), 10),
    limit: pagination.limit,
    offset: pagination.offset,
  };
}

export async function getTourById(tourId: bigint) {
  // Имя главного места (1286) — чтобы форма правки показала выбранное
  // словами, а не голым id; NULL — связи нет или место удалено.
  // Видит ли тур турист — ответ шлюза каталога, а не копия условия: по нему
  // форма решает, вести ли «Как видит турист» на карточку (08.11). Подписи
  // снимков — карта партнёра-владельца, как у формы гида.
  const result = await query(
    `SELECT t.*,
      COALESCE(
        (SELECT json_agg(tag ORDER BY tag) FROM operator_tour_tags WHERE tour_id = t.id),
        '[]'::json
      ) as tags,
      (SELECT pl.name FROM places pl WHERE pl.id = t.main_place_id) AS main_place_name,
      ${publicTourSql('t')} AS on_storefront,
      (SELECT p.gallery_credits FROM partners p WHERE p.id = t.operator_id) AS photo_credits
    FROM operator_tours t
    WHERE t.id = $1 AND t.deleted_at IS NULL LIMIT 1`,
    [tourId]
  );

  return result.rows[0] || null;
}

export async function createTour(
  operatorId: string,
  userId: string,
  input: z.infer<typeof CreateTourSchema>
) {
  // Тип колонок состава спрашиваем у схемы: на проде они год были jsonb там,
  // где репозиторий объявлял TEXT[], и запись «вслепую» ломалась в ту или
  // другую сторону — либо ошибкой типа, либо одной строкой вместо списка.
  const columnTypes = await getColumnTypes('operator_tours');
  const arrayField = (value: string[] | undefined, column: string) =>
    valueForColumn(value ?? [], column, columnTypes);

  const mainPlace = input.main_place_id ?? null;
  type Exec = (sql: string, params: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
  const insert = async (exec: Exec) => {
    const tourResult = await exec(
      `INSERT INTO operator_tours (
        operator_id, title, description, short_description,
        location_type, activity_type, location_name, latitude, longitude,
        base_price, price_old, price_unit,
        max_participants, min_participants,
        duration_hours, duration_type, multi_day_count,
        season_start, season_end, difficulty,
        included, not_included, what_to_bring,
        photos, tour_image, agent_route_id,
        weather_dependent, min_visibility_m, max_wind_kmh, max_precipitation_mm,
        created_by, route_id, main_place_id, main_place_source
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31,$32,
                $33::text, CASE WHEN $33::text IS NULL THEN NULL ELSE 'operator' END)
      RETURNING id, title, base_price, location_type, created_at`,
      [
        operatorId,
        input.title,
        input.description || null,
        input.short_description || null,
        input.location_type,
        input.activity_type,
        input.location_name,
        input.latitude ?? null,
        input.longitude ?? null,
        input.base_price,
        input.price_old || null,
        input.price_unit,
        input.max_participants,
        input.min_participants || 1,
        input.duration_hours || null,
        input.duration_type || null,
        input.multi_day_count || null,
        input.season_start || null,
        input.season_end || null,
        input.difficulty || null,
        arrayField(input.included, 'included'),
        arrayField(input.not_included, 'not_included'),
        arrayField(input.what_to_bring, 'what_to_bring'),
        arrayField(input.photos, 'photos'),
        input.tour_image || null,
        input.agent_route_id || null,
        input.weather_dependent,
        input.min_visibility_m,
        input.max_wind_kmh,
        input.max_precipitation_mm,
        userId,
        input.route_id || null,
        mainPlace,
      ]
    );

    const tour = tourResult.rows[0];

    // Insert tags if provided
    if (input.tags && input.tags.length > 0) {
      for (const tag of input.tags) {
        await exec(
          `INSERT INTO operator_tour_tags (tour_id, tag) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
          [tour.id, tag.trim().toLowerCase()]
        );
      }
    }

    return tour;
  };

  // Предел туров до одобрения профиля (#3961) и главное место — проверки и
  // запись тура в ОДНОЙ транзакции: исчерпан предел (TourQuotaReached) или
  // место скрыто либо слито (lib/tours/main-place) — тур не создаётся.
  return transaction(async (client) => {
    await assertTourQuota(client, operatorId);
    if (mainPlace !== null) await assertLiveMainPlace(client, mainPlace);
    // Маршрут — тем же правилом: при одобрении он уже равен записанному и второй раз не проверяется.
    if (input.route_id) await assertLiveRoute(client, input.route_id);
    return insert((sql, params) => client.query(sql, params));
  });
}

/**
 * Даты тура из кабинета (`POST /api/hub/operator/tours/[id]/availability`) —
 * общей функцией записи дат (lib/tours/availability-open.ts, 22.10): владение
 * и блокировка тура — в одной транзакции с записью, открытая дата получает
 * новые места, закрытая открывается снова, а ниже числа уже записанных места
 * не опускаются (такая дата — `refused_booked` в ответе).
 *
 * Скрытому туру (`is_active = false`) даты пишутся, как и до 22.10: оператор
 * на межсезонье скрывает тур и готовит даты следующего сезона в его карточке.
 * Туристы их не видят, пока тур скрыт, — роут говорит это словами.
 *
 * mayPrice — может ли вошедший ставить цену (владелец или менеджер с правом
 * can_edit_prices). Без права повторное открытие даты цену не трогает: до
 * 13.10 upsert писал base_price_override = NULL, и менеджер без права цен
 * молча сбрасывал цену даты на базовую.
 *
 * Одним выражением, а не запросом на дату (аудит 15.10, 1.15, P3-14). Повтор
 * даты во входе — берётся последний.
 */
export async function addAvailability(
  tourId: bigint,
  dates: Array<{ date: string; available_slots: number; price_override?: number }>,
  mayPrice: boolean,
  operatorId: string,
): Promise<OpenDatesResult> {
  return openTourDates({
    operatorId,
    tourId: tourId.toString(),
    rows: dates.map((slot) => ({ date: slot.date, slots: slot.available_slots, price: slot.price_override || null })),
    mayPrice,
    inactiveTour: 'write',
    companyDoor: 'cabinet',
    skipExisting: false,
    closedDates: 'reopen',
  });
}

export async function getAvailability(tourId: bigint, fromDate: string, toDate: string) {
  const result = await query(
    `SELECT
      a.id, a.date::text AS date, a.available_slots, a.booked_slots,
      -- Число мест на дате назвал Ведар, а не оператор (метка 1543): кабинет
      -- показывает число с пометкой (lib/tours/seats-origin, пункт 0.8).
      (a.slots_origin IS NOT DISTINCT FROM 'platform_capacity') AS vedar_seats,
      a.base_price_override, a.weather_status, a.is_cancelled,
      a.cancellation_reason, a.weather_check_time,
      COALESCE(
        (SELECT json_agg(json_build_object('tour_id', alt.alternative_tour_id, 'priority', alt.priority) ORDER BY alt.priority)
         FROM tour_availability_alternatives alt WHERE alt.availability_id = a.id),
        '[]'::json
      ) as alternatives
    FROM tour_availability a
    WHERE a.operator_tour_id = $1
      AND a.date BETWEEN $2 AND $3
      AND a.deleted_at IS NULL
      -- Отменённая дата туристу не видна (/api/tours/[id]/slots) — оператору
      -- она не показывается открытой.
      AND a.is_cancelled IS NOT TRUE
    ORDER BY a.date ASC`,
    [tourId, fromDate, toDate]
  );

  return result.rows;
}

export async function softDeleteTour(tourId: bigint, operatorId: string | null | undefined): Promise<boolean> {
  const result = operatorId
    ? await query(
        `UPDATE operator_tours SET deleted_at = NOW()
         WHERE id = $1 AND operator_id = $2 AND deleted_at IS NULL
         RETURNING id`,
        [tourId, operatorId]
      )
    : await query(
        `UPDATE operator_tours SET deleted_at = NOW()
         WHERE id = $1 AND deleted_at IS NULL
         RETURNING id`,
        [tourId]
      );
  return (result.rows.length ?? 0) > 0;
}
