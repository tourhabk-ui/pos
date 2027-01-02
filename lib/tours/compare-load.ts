/**
 * Факты для сравнения туров — одни на инструмент compare_tours и на страницу
 * /catalog/compare (#5021): свой запрос у страницы разошёлся бы с ответом
 * Кузьмича об этих же турах.
 *
 * Факты читаются одним запросом со шлюзом витрины, итог за людей считает
 * groupTotalOn (тот же расчёт, что у get_tour_availability с people и у самой
 * брони), дату на группу — nearestSlotFor (тот же движок, что гейт брони).
 * Ничего не пишет.
 */

import { pool } from '@/lib/db-pool';
import { publicTourSql } from '@/lib/tours/public-visibility';
import { nearestFreeDateSql } from '@/lib/tours/nearest-free-date';
import { keepsScheduleSql } from '@/lib/tours/schedule';
import { requestWindow } from '@/lib/tours/request-window';
import { tourHeroImageSql } from '@/lib/tours/hero-image';
import type { CompareRow, CompareTourFacts, GroupPrice, GroupSlot } from '@/lib/tours/compare-render';
import { groupTotalOn, nearestSlotFor, type ResolvedTour } from '@/lib/kuzmich/tour-availability-tool';

/** Запрос фактов: те же поля, что у карточки и get_tour_details, и шлюз витрины. */
const FACTS_SQL = `SELECT ot.id, ot.title, ot.slug, ot.base_price::float8 AS base_price, ot.price_unit,
       ot.duration_type, ot.multi_day_count, ot.duration_hours::float8 AS duration_hours,
       ot.difficulty, ot.season_start::text AS season_start, ot.season_end::text AS season_end,
       ot.max_participants, ot.group_size_unlimited, ot.program, ot.included, ot.not_included,
       ot.cancellation_policy, ot.cancellation_free_days, ot.cancellation_late_refund_percent,
       ot.pickup_type, ot.pickup_details, ot.meeting_point, ot.operator_id::text AS operator_id,
       p.name AS operator_name, p.is_verified AS operator_verified, p.slug AS operator_slug, p.is_public AS operator_public,
       NULLIF(btrim(p.legal_info->>'companyName'), '') AS operator_legal_name,
       NULLIF(btrim(p.legal_info->>'inn'), '') AS operator_inn,
       NULLIF(btrim(p.legal_info->>'ogrn'), '') AS operator_ogrn,
       ${nearestFreeDateSql('ot')} AS nearest_free_date,
       ${keepsScheduleSql('ot.id')} AS keeps_schedule
  FROM operator_tours ot
  LEFT JOIN partners p ON p.id = ot.operator_id
 WHERE ot.id = ANY($1::bigint[]) AND ${publicTourSql('ot')}`;

/** Факты туров по номерам; отказ базы — исключение со строкой в логе (§4.0). */
export async function loadCompareFacts(ids: readonly number[]): Promise<Map<number, CompareTourFacts>> {
  try {
    const { rows } = await pool.query<CompareTourFacts>(FACTS_SQL, [ids]);
    return new Map(rows.map((r) => [Number(r.id), { ...r, id: Number(r.id) }]));
  } catch (err) {
    const code = (err as { code?: unknown })?.code;
    console.error('[compare-tours] факты туров не прочитаны:', typeof code === 'string' ? code : '', err instanceof Error ? err.message : String(err));
    throw err;
  }
}

function asResolved(f: CompareTourFacts): ResolvedTour {
  return {
    id: f.id, title: f.title, operator_id: f.operator_id, slug: f.slug,
    base_price: f.base_price, price_unit: f.price_unit,
    multi_day_count: f.multi_day_count, duration_hours: f.duration_hours, duration_type: f.duration_type,
    season_start: f.season_start, season_end: f.season_end,
  };
}

/**
 * Итог за группу и дата на неё. Дата называется в ответе: сумма от неё
 * зависит (заполненность, сезонные правила). Тур с расписанием — первая дата,
 * где мест хватит на всех; без расписания — первая дата окна заявки (как
 * первая строка get_tour_availability с people).
 */
async function groupExtras(f: CompareTourFacts, people: number, today: string, wantPrice: boolean, wantSlot: boolean): Promise<Pick<CompareRow, 'groupPrice' | 'groupSlot'>> {
  const slot: GroupSlot | undefined = f.keeps_schedule === true && (wantPrice || wantSlot)
    ? await nearestSlotFor(f.id, people, today)
    : undefined;
  if (!wantPrice) return { groupSlot: slot };
  let groupPrice: GroupPrice;
  if (f.base_price == null) groupPrice = { kind: 'no_price' };
  else if (f.keeps_schedule === null) groupPrice = { kind: 'schedule_unknown' };
  else if (f.keeps_schedule === true) {
    if (slot?.state === 'found') {
      groupPrice = { kind: 'on', date: slot.date, basis: 'slot', total: await groupTotalOn(asResolved(f), slot.date, people), vedar: slot.vedar === true };
    } else groupPrice = slot?.state === 'none' ? { kind: 'no_date' } : { kind: 'dates_failed' };
  } else {
    const w = requestWindow(f, today);
    const date = w.kind === 'season' ? w.from : today;
    groupPrice = { kind: 'on', date, basis: 'request', total: await groupTotalOn(asResolved(f), date, people) };
  }
  return { groupPrice, groupSlot: slot };
}

/** Строки сравнения в порядке туров; число людей не названо — только факты. */
export async function compareRowsOf(
  facts: readonly CompareTourFacts[],
  opts: { people: number | null; today: string; price: boolean; slot: boolean },
): Promise<CompareRow[]> {
  const { people, today, price, slot } = opts;
  return Promise.all(facts.map(async (f) => (
    people === null ? { facts: f } : { facts: f, ...(await groupExtras(f, people, today, price, slot)) }
  )));
}

/** Первый снимок тура; снимка нет — в ответе его нет. */
export async function loadComparePhotos(ids: readonly number[]): Promise<Map<number, string>> {
  const { rows } = await pool.query<{ id: string; photo: string | null }>(
    `SELECT ot.id::text AS id, ${tourHeroImageSql('ot')} AS photo
       FROM operator_tours ot
      WHERE ot.id = ANY($1::bigint[]) AND ${publicTourSql('ot')}`,
    [ids],
  );
  return new Map(rows.flatMap((r) => (r.photo ? [[Number(r.id), r.photo] as const] : [])));
}
