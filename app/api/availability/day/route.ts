/**
 * GET /api/availability/day?date=YYYY-MM-DD[&activity=trekking]
 *
 * Публичный. Возвращает все туры с открытыми слотами на конкретную дату.
 * Используется в публичном календаре при клике на день.
 */

import { occupiedOnDaySql } from '@/lib/bookings/occupancy';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { pool } from '@/lib/db-pool';
import { firstOfferDay } from '@/lib/dates/first-offer-day';
import { publicTourSql } from '@/lib/tours/public-visibility';
import { logSwallowedFailure } from '@/lib/observability/swallowed';
import { badQueryParam, calendarDay, queryInput, queryText } from '@/lib/api/public-query';
import { activitySpellings, knownActivityLabel } from '@/lib/tours/labels';
import { publicRating } from '@/lib/reviews/public-rating';
import { offerOrderDay, orderOffersBy } from '@/lib/tours/offer-order';
import { vedarFormSeats, vedarSeatsWords } from '@/lib/tours/seats-origin';
import { loadVedarOpenDates } from '@/lib/tours/tour-slots';

export const dynamic = 'force-dynamic';

interface TourRow {
  tour_id: string;
  title: string;
  description: string | null;
  activity_type: string | null;
  location_name: string | null;
  base_price: string;
  price_override: string | null;
  price_unit: string | null;
  duration_hours: string | null;
  duration_type: string | null;
  max_participants: number;
  min_participants: number;
  group_size_unlimited: boolean | null;
  available_slots: number;
  booked_slots: number;
  free_slots: number;
  vedar_seats: boolean | null;
  weather_status: string;
  operator_id: string;
  operator_name: string;
  operator_verified: boolean | null;
  operator_slug: string | null;
  operator_public: boolean | null;
  operator_rating: string | null;
  operator_review_count: number | null;
  tags: string[] | null;
}

/**
 * Вход — проверяется ДО базы (ревью #2642, третий круг). Одной регулярки
 * мало: `2099-02-30` формой проходит, а база отвечает 22008, и человек читал
 * «временно не загружаются» про день, которого нет в календаре. Вид
 * активности — без символа NUL (22021).
 */
const DayQuery = z.object({
  date: calendarDay,
  activity: queryText.optional(),
});
const PARAM_TEXT: Record<keyof z.input<typeof DayQuery>, string> = {
  date: 'Дата (date) — день календаря в формате ГГГГ-ММ-ДД, например 2027-07-15',
  activity: 'Вид активности (activity) содержит недопустимый символ',
};

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const parsed = DayQuery.safeParse(queryInput(searchParams, ['date', 'activity'] as const));
  if (!parsed.success) {
    // Неверный вход — не отказ базы: 400 словами, база не спрашивалась.
    const bad = badQueryParam(parsed.error, PARAM_TEXT);
    return NextResponse.json(
      { success: false, error: bad?.error ?? PARAM_TEXT.date, param: bad?.param ?? null },
      { status: 400 },
    );
  }
  const { date } = parsed.data;
  const activity = parsed.data.activity ?? null;

  // Не показываем прошлое, а вечером — и сегодняшний день (по Камчатке).
  if (date < firstOfferDay()) {
    return NextResponse.json({ success: true, date, tours: [] });
  }

  const params: unknown[] = [date];
  let activityFilter = '';
  if (activity) {
    // Все написания вида: кнопка «Джип-сафари» находит и `jeep`, и `jeep_safari`.
    params.push(activitySpellings(activity));
    activityFilter = `AND t.activity_type = ANY($${params.length}::text[])`;
  }

  try {
    const { rows } = await pool.query<TourRow>(
      `SELECT
         t.id::text                                                           AS tour_id,
         t.title,
         t.description,
         t.activity_type,
         t.location_name,
         t.base_price::text,
         t.price_unit,
         ta.base_price_override::text                                        AS price_override,
         t.duration_hours::text,
         t.duration_type,
         t.max_participants,
         t.min_participants,
         t.group_size_unlimited,
         ta.available_slots,
         occ.taken                                                           AS booked_slots,
         GREATEST(0, ta.available_slots - occ.taken)                         AS free_slots,
         (ta.slots_origin IS NOT DISTINCT FROM 'platform_capacity')          AS vedar_seats,
         ta.weather_status,
         p.id::text                                                          AS operator_id,
         p.name                                                              AS operator_name,
         p.is_verified                                                       AS operator_verified,
         p.slug                                                              AS operator_slug,
         p.is_public                                                         AS operator_public,
         p.rating::text                                                      AS operator_rating,
         p.review_count                                                      AS operator_review_count,
         -- Теги — из operator_tour_tags (их пишет кабинет): колонки tags у
         -- operator_tours нет, и прежнее t.tags роняло роут на 42703 при любом
         -- запросе — панель дня в /calendar не открывалась (найдено pg-тестом
         -- шлюза, ревью #2642).
         ARRAY(SELECT tt.tag::text FROM operator_tour_tags tt WHERE tt.tour_id = t.id ORDER BY tt.tag) AS tags
       FROM tour_availability ta
       JOIN operator_tours t ON ta.operator_tour_id = t.id
       JOIN partners p       ON t.operator_id = p.id
       CROSS JOIN LATERAL (
         -- Занятость из реальных броней (как у гейткипера), а не из
         -- booked_slots: счётчик обновляется только при оплате
         ${occupiedOnDaySql({ booking: 'ob', day: 'ta.date', tourId: 'ta.operator_tour_id' })}
       ) occ
       WHERE ta.date = $1
         AND ta.is_cancelled = false
         AND ta.deleted_at IS NULL
         AND (ta.available_slots - occ.taken) > 0
         -- тур — шлюзом витрины (#2642): копия без deleted_at отдавала даты удалённого тура
         AND ${publicTourSql('t')}
         ${activityFilter}
       ORDER BY t.id`,
      params
    );

    // Форма заявки: в ней дату можно сменить, и строка о дате Ведара нужна
    // на любой такой дате тура, а не только на дне панели (ревью #4212).
    // Даты не прочитались — хотя бы этот день, если он с меткой.
    const vedarDates = await loadVedarOpenDates(rows.map(r => r.tour_id));
    const formSeatsOf = (r: TourRow) => vedarFormSeats([
      ...(vedarDates.state === 'ok' ? vedarDates.byId.get(String(r.tour_id)) ?? [] : []),
      ...(r.vedar_seats === true ? [date] : []),
    ]);

    // Дату открыл Ведар, а не оператор (метка 1543): чисел мест в ответе нет,
    // ни одного из трёх — по любым двум считается третье. Вместо них слова
    // сервера (lib/tours/seats-origin): пометка у тура и строка для формы.
    const tours = rows.map(r => ({
      tourId:         Number(r.tour_id),
      title:          r.title,
      description:    r.description?.slice(0, 200) ?? null,
      activityType:   r.activity_type,
      activityLabel:  knownActivityLabel(r.activity_type),
      locationName:   r.location_name,
      price:          r.price_override !== null ? Number(r.price_override) : Number(r.base_price),
      priceUnit:      r.price_unit,
      durationHours:  r.duration_hours !== null ? Number(r.duration_hours) : null,
      durationType:   r.duration_type,
      // Размер группы и числа мест остаются на сервере. Даты, открытые
      // Ведаром, по-прежнему без утверждения о наличии мест от оператора.
      availabilityLevel: r.vedar_seats === true || r.free_slots == null || r.available_slots == null
        ? null
        : Number(r.free_slots) <= 0 ? 'none'
        : Number(r.free_slots) / Number(r.available_slots) <= 0.25 ? 'low'
        : Number(r.free_slots) / Number(r.available_slots) <= 0.6 ? 'available'
        : 'many',
      vedarSeats:      vedarSeatsWords(r.vedar_seats),
      bookingVedarSeats: formSeatsOf(r),
      weatherStatus:   r.weather_status,
      operator: {
        id:       r.operator_id,
        name:     r.operator_name,
        verified: r.operator_verified ?? false,
        slug:     r.operator_slug,
        isPublic: r.operator_public,
        // Оценка — только с отзывами (§4.0): «★ 0.0» без единого отзыва стоял
        // у оператора в панели дня (сравнение 16.11).
        rating:   publicRating(r.operator_rating, r.operator_review_count),
        reviewCount: publicRating(r.operator_rating, r.operator_review_count) === null
          ? null : Number(r.operator_review_count),
      },
      tags: r.tags ?? [],
    }));

    // Порядок — правило 1в (lib/tours/offer-order): у всех туров дня есть места
    // на этот день, поэтому их различает жребий дня. До 16.11 стояла сортировка
    // по цене без подписи — общая витрина туров так упорядочиваться не может.
    // Признак «любой день сезона» (#3476) порядок здесь не меняет: у каждого
    // тура дня есть свободный выезд — первая ступень правила у всех.
    const ordered = orderOffersBy(tours, (t) => ({ id: t.tourId, nearestFreeDate: date, anyDayOpen: null }), { day: offerOrderDay() });
    return NextResponse.json({ success: true, date, tours: ordered });
  } catch (err) {
    // Текст исключения анониму не отдаётся: у PostgreSQL он называет таблицы,
    // колонки и statement timeout. В лог — имя проверки и SQLSTATE (§4.0).
    logSwallowedFailure('availability-day', 'туры дня', err);
    return NextResponse.json(
      { success: false, error: 'Туры на эту дату временно не загружаются, попробуйте позже' },
      { status: 500 },
    );
  }
}
