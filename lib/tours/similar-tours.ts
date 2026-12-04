/**
 * Похожие туры в карточке модерации (#3959, шаг 2 плана #3957, второй PR).
 *
 * Поиска дублей между турами не было: две компании с «Вулкан Мутновский» по
 * одной цене вставали рядом, а оператор мог загрузить один тур дважды через
 * CSV, и администратор этого не видел. Здесь — до трёх похожих туров к
 * каждой карточке очереди, свои и чужие, на сайте и черновики. Только показ:
 * решение за администратором.
 *
 * Похож — если совпало хоть что-то из «того же тура»: то же главное место,
 * тот же маршрут или близкое название (`similarity` из pg_trgm, не меньше
 * TITLE_SIMILARITY_MIN), — и цена в пределах 20% либо у одного из двух цена
 * не записана. Порядок — по числу совпавших признаков, затем по близости
 * названия.
 *
 * Запрос один на всю очередь (решение в #3957): карточки уходят массивами
 * параметров, к каждой — подзапрос с LIMIT 3. Не прочитался — карточки
 * говорят «не прочитано», очередь цела.
 */
import { pool } from '@/lib/db-pool';
import { publicTourSql } from '@/lib/tours/public-visibility';
import type { SimilarTour } from '@/lib/tours/similar-words';

export type { SimilarReason, SimilarTour } from '@/lib/tours/similar-words';

/** Близость названий по триграммам: «Вулкан Мутновский» и «Восхождение на вулкан Мутновский» — 0.56. */
export const TITLE_SIMILARITY_MIN = 0.5;
/** Цена в пределах доли от цены карточки. */
export const PRICE_NEAR_SHARE = 0.2;
export const SIMILAR_LIMIT = 3;

/** Что известно о туре карточки — его содержание, каким оно станет после одобрения. */
export interface SimilarProbe {
  editId: string;
  tourId: string;
  partnerId: string;
  title: string | null;
  price: number | null;
  mainPlaceId: string | null;
  routeId: string | null;
}

export const SIMILAR_TOURS_SQL = `SELECT q.edit_id, s.id::text AS id, s.title, s.base_price::float8 AS base_price,
       s.operator_id::text AS operator_id, p.name AS partner_name, s.on_site,
       s.same_place, s.same_route, s.close_title, s.near_price
  FROM unnest($1::text[], $2::bigint[], $3::text[], $4::numeric[], $5::text[], $6::uuid[])
         AS q(edit_id, tour_id, title, price, main_place_id, route_id)
  CROSS JOIN LATERAL (
    SELECT c.*, (c.same_place::int + c.same_route::int + c.close_title::int + c.near_price::int) AS score
      FROM (
        SELECT ot.id, ot.title, ot.base_price, ot.operator_id,
               ${publicTourSql('ot')} AS on_site,
               COALESCE(ot.main_place_id = q.main_place_id, FALSE) AS same_place,
               COALESCE(ot.route_id = q.route_id, FALSE) AS same_route,
               COALESCE(similarity(lower(ot.title), lower(q.title)), 0) AS title_sim,
               COALESCE(similarity(lower(ot.title), lower(q.title)) >= $7::real, FALSE) AS close_title,
               COALESCE(ot.base_price > 0 AND q.price > 0 AND abs(ot.base_price - q.price) <= $8::numeric * q.price, FALSE) AS near_price,
               NOT COALESCE(ot.base_price > 0 AND q.price > 0, FALSE) AS price_unknown
          FROM operator_tours ot
         WHERE ot.deleted_at IS NULL AND ot.id <> q.tour_id
      ) c
     WHERE (c.same_place OR c.same_route OR c.close_title) AND (c.near_price OR c.price_unknown)
     ORDER BY score DESC, c.title_sim DESC, c.id
     LIMIT ${SIMILAR_LIMIT}
  ) s
  LEFT JOIN partners p ON p.id = s.operator_id
 ORDER BY q.edit_id, s.score DESC, s.title_sim DESC, s.id`;

/** Параметры запроса — массивами, по месту на карточку. */
export function similarParams(probes: SimilarProbe[]): unknown[] {
  return [
    probes.map((p) => p.editId),
    probes.map((p) => p.tourId),
    probes.map((p) => p.title),
    probes.map((p) => p.price),
    probes.map((p) => p.mainPlaceId),
    probes.map((p) => p.routeId),
    TITLE_SIMILARITY_MIN,
    PRICE_NEAR_SHARE,
  ];
}

interface SimilarRow {
  edit_id: string;
  id: string;
  title: string;
  base_price: number | null;
  operator_id: string | null;
  partner_name: string | null;
  on_site: boolean;
  same_place: boolean;
  same_route: boolean;
  close_title: boolean;
  near_price: boolean;
}

function sqlState(err: unknown): string {
  return (err as { code?: string })?.code ?? 'нет';
}

/**
 * Похожие туры к каждой карточке. `null` — не прочитано (в лог — SQLSTATE);
 * пустой список у карточки — похожих нет.
 */
export async function loadSimilarTours(probes: SimilarProbe[]): Promise<Map<string, SimilarTour[]> | null> {
  const out = new Map<string, SimilarTour[]>(probes.map((p) => [p.editId, []]));
  if (probes.length === 0) return out;
  const owner = new Map(probes.map((p) => [p.editId, p.partnerId]));
  try {
    const { rows } = await pool.query<SimilarRow>(SIMILAR_TOURS_SQL, similarParams(probes));
    for (const r of rows) {
      const reasons = (['same_place', 'same_route', 'close_title', 'near_price'] as const).filter((k) => r[k] === true);
      out.get(r.edit_id)?.push({
        id: r.id,
        title: r.title,
        basePrice: r.base_price === null ? null : Number(r.base_price),
        partnerName: r.partner_name,
        sameOwner: r.operator_id !== null && r.operator_id === owner.get(r.edit_id),
        onSite: r.on_site === true,
        reasons,
      });
    }
    return out;
  } catch (err) {
    console.error('[similar-tours] похожие туры не прочитаны, SQLSTATE', sqlState(err));
    return null;
  }
}
