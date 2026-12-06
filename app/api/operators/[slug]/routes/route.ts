/**
 * GET /api/operators/[slug]/routes
 *
 * Маршруты оператора на платформе (через v_route_marketplace + agent_route_knowledge).
 */

import { NextRequest, NextResponse } from 'next/server';
import { pool } from '@/lib/db-pool';
import { routeMarketplaceSql } from '@/lib/routes/marketplace-view';
import { VEDAR_SEATS_TAG } from '@/lib/tours/seats-origin';

export const dynamic = 'force-dynamic';

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ slug: string }> },
) {
  const { slug } = await params;

  if (!slug || slug.length > 100) {
    return NextResponse.json({ error: 'Invalid slug' }, { status: 400 });
  }

  try {
    const result = await pool.query(
      `SELECT DISTINCT ON (ark.id)
        ark.id,
        ark.title,
        ark.category,
        ark.description,
        ark.lat,
        ark.lng,
        ark.payload->>'difficulty' AS difficulty,
        ark.payload->>'duration_days' AS duration_days,
        vm.tour_name,
        vm.tour_price_base,
        vm.price_old,
        vm.price_unit,
        vm.tour_duration_hours,
        vm.duration_type,
        vm.multi_day_count,
        vm.tour_image,
        vm.operator_hero_image,
        vm.next_departure_date,
        vm.next_departure_slots,
        -- Метка «число мест назвал Ведар» у той же строки календаря, что
        -- выбрало представление: (тур, дата) в календаре одна (UNIQUE), а
        -- deleted_at представление не отсекает — и здесь не отсекается.
        (ta_o.slots_origin IS NOT DISTINCT FROM 'platform_capacity') AS next_departure_vedar
      FROM ${routeMarketplaceSql('vm', { byLink: true })}
      JOIN agent_route_knowledge ark ON ark.id = vm.route_id
      LEFT JOIN tour_availability ta_o
             ON ta_o.operator_tour_id = vm.tour_id
            AND ta_o.date = vm.next_departure_date
      WHERE vm.operator_slug = $1
        AND ark.is_visible = TRUE
      ORDER BY ark.id, vm.marketplace_score DESC
      LIMIT 20`,
      [slug],
    );

    const routes = result.rows.map(r => ({
      id: r.id,
      title: r.title,
      category: r.category,
      description: (r.description ?? '').slice(0, 200),
      lat: r.lat ? Number(r.lat) : null,
      lng: r.lng ? Number(r.lng) : null,
      // Цена — тура оператора, та же, что на его карточке (§11): base_price.
      // Запаса к цене из записи маршрута нет (17.11): то число скачано со
      // статьи-источника. effective_price вьюхи не берётся (18.11): это
      // COALESCE(price_old, base_price), а price_old — зачёркнутая старая цена.
      priceFrom: r.tour_price_base ? Number(r.tour_price_base) : null,
      priceOld: r.price_old ? Number(r.price_old) : null,
      priceUnit: (r.price_unit as string | null) ?? null,
      difficulty: r.difficulty,
      durationDays: r.duration_days ? Number(r.duration_days) : null,
      durationHours: r.tour_duration_hours ? Number(r.tour_duration_hours) : null,
      durationType: (r.duration_type as string | null) ?? null,
      multiDayCount: r.multi_day_count ? Number(r.multi_day_count) : null,
      tourImage: (r.tour_image as string | null) ?? null,
      operatorHeroImage: (r.operator_hero_image as string | null) ?? null,
      tourName: r.tour_name,
      nextDeparture: r.next_departure_date,
      // Дату открыл Ведар, а не оператор (метка 1543): числа нет, есть слова
      // (lib/tours/seats-origin, пункт 0.8 плана броней).
      nextSlots: r.next_departure_vedar === true ? null
        : r.next_departure_slots ? Number(r.next_departure_slots) : null,
      ...(r.next_departure_vedar === true ? { nextSeatsNote: VEDAR_SEATS_TAG } : {}),
    }));

    return NextResponse.json({ success: true, data: routes });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'DB error';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
