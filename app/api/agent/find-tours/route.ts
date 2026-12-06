/**
 * GET /api/agent/find-tours
 * Поиск свободных дат у операторов для агента.
 *
 * Параметры:
 *   date          — конкретная дата YYYY-MM-DD
 *   date_from     — начало диапазона (если date не задан)
 *   date_to       — конец диапазона
 *   activity_type — тип активности (boat_trip / trekking / fishing / ...)
 *   group_size    — минимальное количество свободных мест (default: 1)
 *
 * Auth: agent | admin
 *
 * Комиссии агента в выдаче НЕТ (до 26.09 здесь стояло `price × 0.10`):
 * ставку назначает владелец платформы, и число, выдуманное здесь, агент
 * принял бы за обещание (§4.0, §7). Цена отдаётся вместе с единицей
 * (`price_unit`) — «за группу» и «за человека» разные деньги.
 *
 * Порядок — правило 1в (слово владельца 29.10): дата выезда — фильтр запроса
 * и первый ключ (раньше — выше), внутри одной даты туры идут жребием дня, а
 * не «дешевле выше», как до 29.10. Потолок `limit` — после порядка.
 *
 * Дата, которую открыл Ведар, а не оператор (метка 1543, пункт 0.8 плана
 * броней): `available_spots` — null, вместо числа `seats_note`, и одно
 * объяснение на ответ в `meta.seats_note_explain` (lib/tours/seats-origin).
 * Отбор по `group_size` считает места как прежде: гейт брони тот же.
 */
import { occupiedOnDaySql } from '@/lib/bookings/occupancy';
import { publicTourSql } from '@/lib/tours/public-visibility';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { query } from '@/lib/database';
import { requireAgent } from '@/lib/auth/middleware';
import { orderOffersBy } from '@/lib/tours/offer-order';
import { anyDayOpenSql } from '@/lib/tours/schedule-kind';
import { VEDAR_SEATS_TAG, VEDAR_SEATS_TOURIST_NOTE } from '@/lib/tours/seats-origin';

export const dynamic = 'force-dynamic';

const QuerySchema = z.object({
  date:          z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  date_from:     z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  date_to:       z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  activity_type: z.string().max(50).optional(),
  group_size:    z.coerce.number().int().min(1).max(100).default(1),
  limit:         z.coerce.number().min(1).max(100).default(50),
});

export async function GET(req: NextRequest) {
  const auth = await requireAgent(req);
  if (auth instanceof NextResponse) return auth;

  const sp = new URL(req.url).searchParams;
  const parsed = QuerySchema.safeParse({
    date:          sp.get('date')          ?? undefined,
    date_from:     sp.get('date_from')     ?? undefined,
    date_to:       sp.get('date_to')       ?? undefined,
    activity_type: sp.get('activity_type') ?? undefined,
    group_size:    sp.get('group_size')    ?? undefined,
    limit:         sp.get('limit')         ?? undefined,
  });
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: 'Некорректные параметры' }, { status: 400 });
  }

  const { date, date_from, date_to, activity_type, group_size, limit } = parsed.data;

  // Определяем диапазон дат
  const dateStart = date ?? date_from ?? new Date().toISOString().split('T')[0];
  const dateEnd   = date ?? date_to   ?? dateStart;

  const params: unknown[] = [dateStart, dateEnd, group_size];
  let activityFilter = '';
  if (activity_type) {
    params.push(activity_type);
    activityFilter = `AND t.activity_type = $${params.length}`;
  }

  // Свободные места — из реальных броней, не из счётчика booked_slots:
  // счётчик видит только оплаченных (пишет payment-webhook), и агент
  // получал бы завышенную доступность → овербукинг. Статусы и кламп —
  // как у гейта бронирования (/api/tours/[id]/slots).
  const sql = `
    SELECT
      t.id                                                             AS tour_id,
      t.title,
      t.description,
      t.activity_type,
      t.duration_hours,
      t.max_participants,
      t.difficulty,
      t.season_start,
      t.season_end,
      p.id                                                             AS operator_id,
      COALESCE(p.company_name, p.name)                                 AS operator_name,
      p.contacts->>'phone'                                             AS operator_phone,
      a.date::text                                                     AS available_date,
      GREATEST(0, LEAST(a.available_slots, COALESCE(t.max_participants, a.available_slots)) - occ.taken) AS available_spots,
      (a.slots_origin IS NOT DISTINCT FROM 'platform_capacity')        AS vedar_seats,
      COALESCE(a.base_price_override, t.base_price)::numeric          AS price,
      t.price_unit,
      t.multi_day_count,
      ${anyDayOpenSql('t')}                                            AS any_day_open
    FROM operator_tours t
    JOIN partners p ON t.operator_id = p.id
    JOIN tour_availability a
      ON a.operator_tour_id = t.id
      AND a.date BETWEEN $1 AND $2
      AND a.deleted_at IS NULL
      AND a.is_cancelled = FALSE
    CROSS JOIN LATERAL (
      ${occupiedOnDaySql({ booking: 'ob', day: 'a.date', tourId: 'a.operator_tour_id' })}
    ) occ
    WHERE ${publicTourSql('t')}
      AND GREATEST(0, LEAST(a.available_slots, COALESCE(t.max_participants, a.available_slots)) - occ.taken) >= $3
      ${activityFilter}
  `;

  let rows;
  try {
    rows = await query(sql, params);
  } catch (err) {
    const sqlstate = (err as { code?: string }).code ?? 'нет SQLSTATE';
    console.error(`[agent/find-tours] поиск не выполнен, SQLSTATE ${sqlstate}:`,
      err instanceof Error ? err.message : err);
    return NextResponse.json(
      { success: false, error: 'Не удалось выполнить поиск. Попробуйте позже.' },
      { status: 500 },
    );
  }

  // Строка — пара «тур × дата»: ключ правила — эта дата.
  const data = orderOffersBy(rows.rows, (r) => ({
    id: String(r.tour_id),
    nearestFreeDate: typeof r.available_date === 'string' ? r.available_date : null,
    anyDayOpen: typeof r.any_day_open === 'boolean' ? r.any_day_open : null,
  })).slice(0, limit).map(({ vedar_seats, ...row }) => (vedar_seats === true
    ? { ...row, available_spots: null, seats_note: VEDAR_SEATS_TAG }
    : row));
  const anyVedar = data.some((r) => 'seats_note' in r);

  return NextResponse.json({
    success: true,
    data,
    meta: {
      date_start: dateStart,
      date_end:   dateEnd,
      group_size,
      total:      data.length,
      ...(anyVedar ? { seats_note_explain: VEDAR_SEATS_TOURIST_NOTE } : {}),
    },
  });
}
