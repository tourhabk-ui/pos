/**
 * Загрузчик «Похожих туров» для карточки тура: туры витрины одним запросом,
 * отбор — чистой функцией `pickRelatedTours` (lib/tours/related-pick).
 *
 * Шлюз — `publicTourSql`: в блок идут только туры, которые турист видит в
 * каталоге (опубликован, активен, не удалён, не тестовый партнёр, оператор
 * не на паузе). Туров на витрине десятки, поэтому читаются все, а правило
 * сравнения (в том числе синонимы видов) живёт в одном месте — в TypeScript.
 *
 * Цена и размер группы не читаются вовсе. Отказ базы — `null` и строка в лог
 * (§4.0): блока нет, карточка тура цела.
 */
import { pool } from '@/lib/db-pool';
import { publicTourSql } from '@/lib/tours/public-visibility';
import { tourPath } from '@/lib/tours/tour-url';
import { activityLabel } from '@/lib/tours/labels';
import { cardDuration } from '@/lib/tours/card-facts';
import { hasAvailabilitySql } from '@/lib/search/tour-search';
import { pickRelatedTours, type RelatedCandidate, type RelatedProbe } from '@/lib/tours/related-pick';

export interface RelatedTourItem {
  id: string;
  href: string;
  title: string;
  /** «оператор · вид · длительность» — только записанное, без цены. */
  meta: string;
}

/** Первая буква строчной: «Восхождение на вулкан» → «восхождение на вулкан» (вид во второй строке, макет Эскиза). */
function lowerFirst(s: string): string {
  if (s.length < 2) return s.toLowerCase();
  return s[1] === s[1].toLowerCase() ? s[0].toLowerCase() + s.slice(1) : s;
}

/** Строка под названием: оператор · вид · длительность; пустые части пропускаются. */
export function relatedMeta(c: RelatedCandidate): string {
  const parts = [
    norm(c.operatorName),
    c.activityType ? lowerFirst(activityLabel(c.activityType)) : '',
    lowerFirst(cardDuration({ duration_type: c.durationType ?? null, multi_day_count: c.multiDayCount ?? null, duration_hours: c.durationHours ?? null }) ?? ''),
  ];
  return parts.filter(Boolean).join(' · ');
}

function norm(v: string | null | undefined): string {
  return (v ?? '').trim();
}

export function toRelatedItems(list: readonly RelatedCandidate[]): RelatedTourItem[] {
  return list.map((c) => ({ id: c.id, href: tourPath({ id: c.id, slug: c.slug }), title: c.title, meta: relatedMeta(c) }));
}

export async function loadRelatedTours(probe: RelatedProbe): Promise<RelatedTourItem[] | null> {
  try {
    const { rows } = await pool.query<{
      id: string; slug: string | null; title: string; partner_id: string | null; operator_name: string | null;
      activity_type: string | null; main_place_id: string | null; route_id: string | null;
      season_start: string | null; season_end: string | null;
      duration_type: string | null; multi_day_count: number | null; duration_hours: string | null;
      has_availability: boolean;
    }>(
      `SELECT ot.id::text AS id, ot.slug, ot.title, p.id::text AS partner_id, p.name AS operator_name,
              ot.activity_type, ot.main_place_id::text AS main_place_id, ot.route_id::text AS route_id,
              ot.season_start::text AS season_start, ot.season_end::text AS season_end,
              ot.duration_type, ot.multi_day_count, ot.duration_hours::text AS duration_hours,
              ${hasAvailabilitySql()} AS has_availability
         FROM operator_tours ot
         JOIN partners p ON ot.operator_id = p.id
        WHERE ${publicTourSql('ot')}
          AND ot.id::text <> $1::text`,
      [String(probe.id)],
    );
    const candidates: RelatedCandidate[] = rows.map((r) => ({
      id: r.id, slug: r.slug, title: r.title, partnerId: r.partner_id, operatorName: r.operator_name,
      activityType: r.activity_type, mainPlaceId: r.main_place_id, routeId: r.route_id,
      seasonStart: r.season_start, seasonEnd: r.season_end,
      durationType: r.duration_type, multiDayCount: r.multi_day_count == null ? null : Number(r.multi_day_count),
      durationHours: r.duration_hours,
      hasAvailability: r.has_availability,
    }));
    return toRelatedItems(pickRelatedTours(probe, candidates));
  } catch (e) {
    const code = (e as { code?: unknown } | null)?.code;
    console.error('[related-tours] похожие туры не прочитаны', typeof code === 'string' ? code : '', e instanceof Error ? e.message : String(e));
    return null;
  }
}
