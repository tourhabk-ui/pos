/**
 * Туры к местам рядом — для места, к которому своих туров на витрине нет
 * (слово владельца 27.12: «добавь туры на … страницы мест»).
 *
 * Тур не выдаётся за тур к этому месту: строка называет место, к которому он
 * идёт, и расстояние до него по прямой. Связь — та же записанная, что у блока
 * «Туры к этому месту» (`placeTourLinksSql`: главное место или точка пути),
 * шлюз витрины и пауза оператора — те же.
 *
 * Порядок — ступени правила 1в: свободные места по ближайшему выезду, затем в
 * любой день сезона, затем остальные (слово владельца 28.12 «ближайшие даты
 * первыми», #4738). До этого первым ключом было расстояние, и зимой вверху
 * стояли летние туры. Расстояние решает при равенстве, за ним — жребий дня; порядок
 * назван под блоком (NEARBY_TOURS_ORDER_NOTE).
 *
 * Два уточнения (слово владельца 28.12, #4738). До бухты или залива километров
 * нет: в базе одна точка посреди воды, и над самым берегом выходило «9 км».
 * Многодневный тур не идёт «к месту рядом», если оно лишь остановка его
 * программы; главное место тура — другое дело.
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
import { offerTier, orderOffers } from '@/lib/tours/offer-order';
import { placeTourLinksSql, toPlaceTourOffer, type PlaceTourOffer } from '@/lib/places/place-tours';

/** Дальше этого «рядом» не говорится. */
export const NEARBY_TOURS_KM = 30;
export const NEARBY_TOURS_MAX = 3;

export const NEARBY_TOURS_ORDER_NOTE =
  'Порядок: сначала туры со свободными местами — по ближайшему выезду; затем туры в любой день сезона, затем остальные. При равенстве выше тур к более близкому месту, дальше — жребий дня. Место в списке не продаётся.';

export interface NearbyPlaceTour {
  offer: PlaceTourOffer;
  /** Место, к которому идёт тур (ближайшее из его мест). */
  placeName: string;
  /** Километры по прямой, округлённые; null — место занимает акваторию, мерить не до чего. */
  km: number | null;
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
         link.link_kind, np.name AS place_name, np.km::float AS km, np.is_water AS place_is_water
    FROM (
      SELECT pl.id, pl.name, COALESCE(pl.location_type = 'bay', FALSE) AS is_water,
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
     AND (link.link_kind = 'main_place' OR (link.link_kind = 'waypoint'
          AND COALESCE(ot.duration_type, '') <> 'multi_day' AND COALESCE(ot.multi_day_count, 1) <= 1
          -- Дни бывают записаны только часами: больше суток — больше дня (tourDurationDays).
          AND COALESCE(ot.duration_hours, 0) <= 24))
     AND ${publicTourSql('ot')}
     AND ${operatorShownInTourBlocksSql('p')}
   ORDER BY ot.id, np.km, np.id`;

/** Ступень и дата — как в правиле 1в, при равенстве — ближе к месту; ничья остаётся за жребием правила. */
function compareNearby(a: NearbyPlaceTour, b: NearbyPlaceTour): number {
  const tier = offerTier(a.offer) - offerTier(b.offer);
  if (tier !== 0) return tier;
  const [da, db] = [a.offer.nearestFreeDate ?? '', b.offer.nearestFreeDate ?? ''];
  if (da !== db) return da < db ? -1 : 1;
  // Расстояние не названо — после тех, у кого оно есть: «ближе» о нём не сказать.
  return (a.km ?? Infinity) === (b.km ?? Infinity) ? 0 : (a.km ?? Infinity) - (b.km ?? Infinity);
}

export async function loadNearbyPlaceTours(place: { arkId: string; lat: number; lng: number }): Promise<NearbyToursResult> {
  try {
    const { rows } = await pool.query<Record<string, unknown>>(NEARBY_TOURS_SQL, [place.lat, place.lng, place.arkId]);
    const byId = new Map(rows.map((r) => [String(r.id), { placeName: String(r.place_name), km: r.place_is_water === true ? null : Math.round(Number(r.km)) }]));
    const tours = orderOffers(rows.map(toPlaceTourOffer))
      .map((offer) => ({ offer, ...byId.get(offer.id)! }))
      .sort(compareNearby)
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
