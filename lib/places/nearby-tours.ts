/**
 * Туры к местам рядом — для места, к которому своих туров на витрине нет
 * (слово владельца 27.12: «добавь туры на … страницы мест»).
 *
 * Тур не выдаётся за тур к этому месту: строка называет место, к которому он
 * идёт, и расстояние до него по прямой. Связь — та же записанная, что у блока
 * «Туры к этому месту» (`placeTourLinksSql`: главное место или точка пути),
 * шлюз витрины и пауза оператора — те же.
 *
 * Порядок: сначала ближе к месту, при равном расстоянии — правило 1в; он
 * назван под блоком (NEARBY_TOURS_ORDER_NOTE).
 *
 * Отказ базы — `failed` и причина в лог: «туров рядом нет» при сбое не
 * говорится (§4.0). Только сервер.
 */
import { pool } from '@/lib/db-pool';
import { logText } from '@/lib/log/log-text';
import { publicTourSql } from '@/lib/tours/public-visibility';
import { operatorShownInTourBlocksSql } from '@/lib/operators/site-pause';
import { nearestFreeDateSql } from '@/lib/tours/nearest-free-date';
import { anyDayOpenSql } from '@/lib/tours/schedule-kind';
import { keepsScheduleSql } from '@/lib/tours/schedule';
import { tourHeroImageSql } from '@/lib/tours/hero-image';
import { orderOffers } from '@/lib/tours/offer-order';
import { placeTourLinksSql, toPlaceTourOffer, type PlaceTourOffer } from '@/lib/places/place-tours';

/** Дальше этого «рядом» не говорится. */
export const NEARBY_TOURS_KM = 30;
export const NEARBY_TOURS_MAX = 3;

export const NEARBY_TOURS_ORDER_NOTE =
  'Порядок: сначала туры к ближайшим местам; при равном расстоянии — туры со свободными местами, затем в любой день сезона, остальные — по жребию дня. Место в списке не продаётся.';

export interface NearbyPlaceTour {
  offer: PlaceTourOffer;
  /** Место, к которому идёт тур (ближайшее из его мест). */
  placeName: string;
  /** Километры по прямой, округлённые. */
  km: number;
}

export type NearbyToursResult = { state: 'ok'; tours: NearbyPlaceTour[] } | { state: 'failed' };

/** $1 — широта, $2 — долгота, $3 — places.ark_id самого места (к нему туров нет). */
export const NEARBY_TOURS_SQL = `
  SELECT DISTINCT ON (ot.id)
         ot.id::text AS id, ot.slug, ot.title,
         ${tourHeroImageSql('ot')} AS image_url,
         ot.base_price, ot.price_unit,
         ot.duration_type, ot.multi_day_count, ot.duration_hours,
         ot.season_start::text AS season_start, ot.season_end::text AS season_end,
         p.id::text AS partner_id, p.name AS partner_name, p.slug AS partner_slug,
         p.is_public AS partner_public, p.is_verified AS partner_verified,
         ${nearestFreeDateSql('ot')} AS nearest_free_date, ${anyDayOpenSql('ot')} AS any_day_open,
         ${keepsScheduleSql('ot.id')} AS keeps_schedule,
         link.link_kind, np.name AS place_name, np.km::float AS km
    FROM (
      SELECT pl.id, pl.name,
             6371 * acos(LEAST(1.0,
               cos(radians($1::float)) * cos(radians(pl.lat::float)) * cos(radians(pl.lng::float) - radians($2::float))
               + sin(radians($1::float)) * sin(radians(pl.lat::float)))) AS km
        FROM places pl
       WHERE pl.ark_id::text IS DISTINCT FROM $3 AND pl.is_visible = TRUE AND pl.merged_into_id IS NULL
         -- Рамка — только отбор: 0,5° широты и 0,8° долготы шире ${NEARBY_TOURS_KM} км.
         AND pl.lat BETWEEN $1::float - 0.5 AND $1::float + 0.5
         AND pl.lng BETWEEN $2::float - 0.8 AND $2::float + 0.8
    ) np
    CROSS JOIN LATERAL ${placeTourLinksSql('np.id')} link
    JOIN operator_tours ot ON ot.id = link.tour_id
    JOIN partners p ON p.id = ot.operator_id
   WHERE np.km <= ${NEARBY_TOURS_KM}
     AND link.link_kind IN ('main_place', 'waypoint')
     AND ${publicTourSql('ot')}
     AND ${operatorShownInTourBlocksSql('p')}
   ORDER BY ot.id, np.km, np.id`;

export async function loadNearbyPlaceTours(place: { arkId: string; lat: number; lng: number }): Promise<NearbyToursResult> {
  try {
    const { rows } = await pool.query<Record<string, unknown>>(NEARBY_TOURS_SQL, [place.lat, place.lng, place.arkId]);
    const byId = new Map(rows.map((r) => [String(r.id), { placeName: String(r.place_name), km: Math.round(Number(r.km)) }]));
    // Правило 1в, затем расстояние устойчивой сортировкой: ничья остаётся за правилом.
    const tours = orderOffers(rows.map(toPlaceTourOffer))
      .map((offer) => ({ offer, ...byId.get(offer.id)! }))
      .sort((a, b) => a.km - b.km)
      .slice(0, NEARBY_TOURS_MAX);
    return { state: 'ok', tours };
  } catch (err) {
    const code = (err as { code?: unknown })?.code;
    console.error('[nearby-tours] туры к соседним местам не прочитаны', {
      arkId: logText(place.arkId, 80),
      sqlstate: typeof code === 'string' ? logText(code, 10) : null,
      message: logText(err instanceof Error ? err.message : err, 200),
    });
    return { state: 'failed' };
  }
}
