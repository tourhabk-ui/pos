/**
 * Данные карточки места: место + безопасность + реалтайм + рядом.
 *
 * Жило целиком внутри GET /api/places/[id]. Вынесено 29.09 (аудит SEO, Н1):
 * карточка собиралась только в браузере fetch'ем к /api/, а /api/ закрыт в
 * robots.txt — поисковик видел «Нет подключения» и ни одного H1 у 379 мест.
 * Теперь те же данные отдаёт и роут, и серверная страница (initialData),
 * источник один.
 *
 * Реалтайм, вулканный статус и туры со свободными датами читаются на каждый
 * запрос. Рядом, отзывы, маршруты через место и запасные снимки туров —
 * статичные дополнения, кэш 10 минут (см. loadPlaceStaticExtras).
 */

import { cacheDateText, cacheStaticExtras } from '@/lib/cache/static-extras';
import { query } from '@/lib/database';
import { chronicleForPlace } from '@/lib/chronicle/articles';
import { PLACE_ROUTES_SQL, toPlaceRouteRow, type PlaceRouteLineFields, type PlaceRouteRow } from '@/lib/places/place-routes';
import { loadPlaceRouteText } from '@/lib/places/route-text';
import { NEARBY_PLACES_SQL } from '@/lib/places/nearby';
import { pool } from '@/lib/db-pool';
import { describeDescriptionSource } from '@/lib/text/description-source';
import { shownPhotoSql } from '@/lib/images/origin';
import { isOwnImageUrl, ownImageUrls } from '@/lib/images/own-image-url';
import { asProfileSource, crowdsOnScale, honestSafetyFields } from '@/lib/safety/profile-source';
import { decodeAlertLines, decodeAlertTextOpt } from '@/lib/safety/alert-text';
import { parkClosureMark } from '@/lib/safety/park-closure-mark';
import { isoUtcSql } from '@/lib/db/timestamp-iso';
import { asCoordSource } from '@/lib/places/coord-source';
import { descriptionWrittenByModel, type LastDescriptionWrite } from '@/lib/places/description-by-model';
import { isOutsideKraiSources } from '@/lib/safety/kuril-north';
import { publicReviewerName } from '@/lib/reviews/public-name';
import { loadPlaceHistory } from '@/lib/history/public';
import { loadPlaceTours, type PlaceTourOffer } from '@/lib/places/place-tours';
import { offerOrderDay } from '@/lib/tours/offer-order';
import { descriptionVoice } from '@/lib/places/description-voice';
import { galleryShownSql } from '@/lib/places/gallery-shown';
import { loadPlaceTourPhotos } from '@/lib/places/tour-photos';
import { loadFeedAuthorSlugs } from '@/lib/media/author-feed';
import { attributionWithFeed, rightsWithFeed } from '@/lib/places/photo-feed-links';
import type { RouteTourPhoto } from '@/lib/routes/tour-photos';
import { operatorPagePath } from '@/lib/operators/page-link';
import type { PlacePhotoAttribution, PlacePhotoRights, PlaceTour } from '@/components/places/types';
import { textMaterials } from '@/lib/text/text-materials';
import type { LastRouteTextWrite } from '@/lib/routes/description-source';
import { publicSourceUrl, stripSourceAttribution } from '@/lib/text/source-attribution';
import { placeReviewVisibleSql } from '@/lib/reviews/place-review-gate';


/** Срок кэша статичных дополнений карточки места, секунды. */
export const PLACE_STATIC_EXTRAS_REVALIDATE_SECONDS = 600;

const REVIEWS_SQL = `
      SELECT rv.id, rv.rating, rv.comment, rv.created_at, rv.author_name, rv.is_verified
       FROM reviews rv
       WHERE rv.place_id = $1
         AND ${placeReviewVisibleSql('rv')}
       ORDER BY rv.created_at DESC
       LIMIT 10`;

const REVIEWS_SUMMARY_SQL = `
      SELECT count(*)::int AS total, round(avg(rv.rating)::numeric, 1)::float8 AS avg,
             count(*) FILTER (WHERE rv.is_verified IS NOT TRUE)::int AS unverified
         FROM reviews rv
        WHERE rv.place_id = $1
          AND ${placeReviewVisibleSql('rv')}`;

/**
 * Рядом, отзывы, маршруты и запасные снимки — без реалтайма, без вулканного
 * статуса и без свободных дат туров. Отказ БД бросает, чтобы unstable_cache
 * не запомнил ошибку как значение (как в lib/stats/platform-counts).
 */
export async function loadPlaceStaticExtrasUncached(
  placePk: string,
  arkId: string,
  lat: number,
  lng: number,
  hasOwnPhoto: boolean,
) {
  const [nearbyResult, reviewsResult, reviewsSummaryResult, routesResult] = await Promise.all([
    query(NEARBY_PLACES_SQL, [lat, lng, arkId]),
    query(REVIEWS_SQL, [arkId]),
    query(REVIEWS_SUMMARY_SQL, [arkId]),
    query(PLACE_ROUTES_SQL, [placePk]),
  ]);
  const feedSlugList = [...await loadFeedAuthorSlugs()];
  const tourShots = hasOwnPhoto ? [] : await loadPlaceTourPhotos(placePk, { feedSlugs: feedSlugList });
  const summaryRow = reviewsSummaryResult.rows[0] as { total?: unknown; avg?: unknown; unverified?: unknown } | undefined;
  // В кэш — только JSON-безопасное: rows, массив слагов, уже сокращённые
  // имена авторов. Set для ленты собирается снаружи, после кэша.
  return {
    nearby: nearbyResult.rows,
    reviews: reviewsResult.rows.map((rv) => ({
      id: rv.id,
      rating: rv.rating,
      comment: rv.comment,
      authorName: publicReviewerName(rv.author_name as string | null),
      createdAt: cacheDateText(rv.created_at),
      isVerified: rv.is_verified === true,
    })),
    reviewsSummary: {
      total: Number(summaryRow?.total ?? reviewsResult.rows.length),
      avg: summaryRow?.avg != null ? Number(summaryRow.avg) : null,
      // Сколько видимых отзывов без отметки «Проверен» среди ВСЕХ, а не только
      // десяти показанных: средняя оценка считается по всем (Bugbot #4099).
      unverified: summaryRow?.unverified != null ? Number(summaryRow.unverified) : null,
    },
    routes: routesResult.rows,
    feedSlugList,
    tourShots,
  };
}

export function loadPlaceStaticExtras(
  placePk: string,
  arkId: string,
  lat: number,
  lng: number,
  hasOwnPhoto: boolean,
) {
  return cacheStaticExtras(
    loadPlaceStaticExtrasUncached,
    ['place-static-extras-v4'],
    PLACE_STATIC_EXTRAS_REVALIDATE_SECONDS,
  )(placePk, arkId, lat, lng, hasOwnPhoto);
}

export interface PlaceDetailResult {
  status: number;
  body: { success: boolean; error?: string; data?: Record<string, unknown> };
}

/**
 * @param opts.countView — прибавить просмотр. Роут (его зовёт браузер
 *   человека) — да; серверный рендер страницы — нет: её открывают и боты.
 */
export async function loadPlaceDetail(id: string, opts: { countView: boolean }): Promise<PlaceDetailResult> {

  if (!id || id.length < 10) {
    return { status: 400, body: { success: false, error: 'Некорректный ID' } };
  }

  try {
    // Main query: place + safety + realtime in one round-trip
    const result = await query(
      `SELECT
         p.id AS place_pk,
         p.ark_id,
         p.slug AS place_slug,
         p.name,
         p.description,
         -- Описание-дневник, снятое с карточки (миграция 1247): текст лежит в
         -- архивной колонке, наружу идёт только признак, чтобы сказать словами.
         (p.description_withdrawn IS NOT NULL) AS description_withdrawn,
         p.essence,
         p.category,
         p.location_type,
         p.lat,
         p.lng,
         p.zone,
         p.district,
         p.photo_url,
         p.images,
         p.best_season,
         p.seasonal_notes,
         p.access_info,
         p.source_url,
         p.source_name,
         p.updated_at,
         p.kuzmich_review,
         p.eco_zone,
         p.eco_permit_required,
         p.eco_rules,
         p.eco_permit_url,
         -- Природоохранный лимит с источником (1017) — единственный «лимит
         -- посещения», который карточка вправе назвать. capacity_per_day
         -- профиля — заглушка DEFAULT 50 и шаблон 070, а не норма (15.10).
         -- Откуда координата (lib/places/coord-source): угаданная по названию
         -- и снятая на месте лежали неотличимо, и карточка вела к обеим одной
         -- кнопкой (15.10).
         p.coord_source,
         p.visitor_limit_per_day,
         p.visitor_limit_source,
         p.indigenous_info,
         sp.difficulty_level,
         sp.profile_source,
         sp.altitude_m,
         sp.altitude_diff_m,
         sp.distance_km,
         sp.terrain_type,
         sp.nearest_medical_km,
         sp.emergency_access,
         sp.phone_ranger_mches,
         sp.sat_communicator_required,
         sp.rules_required,
         sp.weather_threshold,
         sp.hazard_types,
         sp.capacity_per_day,
         sp.optimal_group_size,
         sp.open_from_date,
         sp.open_to_date,
         sp.required_gear,
         sp.connectivity,
         sp.registration_required,
         sp.medical_info,
         rs.is_open,
         rs.current_crowds,
         rs.current_weather,
         rs.active_alerts,
         rs.alert_severity,
         rs.alert_message,
         rs.tourists_today,
         rs.tourists_hour,
         -- Вердикт пересчёта сводок — тот же, что печатает Кузьмич в чате
         -- (lib/safety/place-day-status.ts, 15.10).
         rs.recommender_status,
         -- Причина цвета от пересчёта (1461): park_season — тропы парка
         -- закрыты на межсезонье (#3487).
         rs.status_reason,
         -- Колонка без пояса, NOW() пишет в неё стенное время пояса сессии
         -- (+03 на проде): без перевода «пересчитано» уезжало на три часа, и
         -- свежесть судить было бы не по чему.
         ${isoUtcSql('rs.updated_at')} AS realtime_updated_at,
         -- Вулкан, к которому место привязано поимённо (1029): его шкалы
         -- поднимают статус места, и сказать это надо словами — иначе жёлтый
         -- у водопада читается как сбой (то же у Кузьмича в чате).
         (SELECT string_agg(v.name, ', ' ORDER BY v.name)
            FROM place_volcano_links l
            JOIN places v ON v.id::text = l.volcano_place_id
           WHERE l.place_id = p.id::text) AS linked_volcanoes,
         vs.aviation_color_code AS volcano_acc,
         vs.ash_height_m         AS volcano_ash_height_m,
         vs.summary              AS volcano_summary,
         vs.source_url           AS volcano_source_url,
         vs.observed_at          AS volcano_observed_at,
         -- Только реальные фото (wikimedia / ручная загрузка): AI-генерации не
         -- показываются, вместо них честный градиент (решение владельца 2026-07-17)
         (SELECT count(*)::int FROM ai_route_images ai
          WHERE ai.route_id = p.ark_id AND ${shownPhotoSql('ai.model')}) AS photo_count,
         -- Галерея места: вторая и последующие фотографии (миграция 968).
         -- Лежат отдельной таблицей, потому что у ai_route_images уникальный
         -- индекс по route_id, снять который нельзя — ON CONFLICT (route_id)
         -- стоит в десяти уже применённых миграциях.
         --
         -- Метка версии та же, что у героя, и по той же причине: раздача
         -- отдаёт immutable на год, а адрес состоит из ark_id и позиции. Без
         -- неё замена второго снимка была бы не видна.
         (SELECT COALESCE(json_agg(
                   '/api/images/place-gallery/' || g.ark_id || '/' || g.position
                   || '?v=' || EXTRACT(EPOCH FROM g.created_at)::bigint
                   ORDER BY g.position
                 ), '[]'::json)
            FROM place_gallery_photos g
           -- Спрятанный кадр (hidden_reason, 1263) и снимок партнёра без
           -- согласия на карточки мест (1431) не показываются: galleryShownSql.
           WHERE g.ark_id = p.ark_id AND ${galleryShownSql('g')}) AS gallery_urls,
         -- Автор каждого кадра галереи, тем же порядком, что gallery_urls:
         -- подпись под фото называет автора ТОГО кадра, что на экране (04.10).
         -- У снимка партнёра (1431) автор — имя партнёра из его карточки, а
         -- не строка, записанная при загрузке (владелец 12.11: «и ссылка на
         -- партнёра — так будет честнее»).
         (SELECT COALESCE(json_agg(COALESCE(NULLIF(btrim(pa.name), ''), NULLIF(btrim(g.author), '')) ORDER BY g.position), '[]'::json)
            FROM place_gallery_photos g
            LEFT JOIN partners pa ON pa.id = g.partner_id
           WHERE g.ark_id = p.ark_id AND ${galleryShownSql('g')}) AS gallery_authors,
         -- Лицензия и страница файла каждого кадра галереи, тем же порядком
         -- (15.10): снимку Commons в галерее одного имени автора мало.
         (SELECT COALESCE(json_agg(json_build_object(
                   'license', NULLIF(btrim(g.license), ''),
                   'license_url', NULLIF(btrim(g.license_url), ''),
                   'source_url', NULLIF(btrim(g.source_url), ''),
                   'partner_slug', pa.slug,
                   'partner_public', pa.is_public
                 ) ORDER BY g.position), '[]'::json)
            FROM place_gallery_photos g
            LEFT JOIN partners pa ON pa.id = g.partner_id
           WHERE g.ark_id = p.ark_id AND ${galleryShownSql('g')}) AS gallery_rights,
         ai.model      AS photo_model,
         ai.author     AS photo_author,
         ai.license    AS photo_license,
         ai.license_url AS photo_license_url,
         ai.source_url  AS photo_source_url,
         -- Метка версии снимка. Раздача /api/images/route/[routeId] отдаёт
         -- картинку с max-age=31536000, immutable, а адрес состоял из
         -- одного ark_id — то есть при ЗАМЕНЕ главного фото браузер целый год
         -- показывал бы прежнее и даже не переспросил (в этом смысл
         -- immutable). Замена героя перестала быть видна ровно в тот день,
         -- когда её сделали возможной (14.09).
         --
         -- Токен в адресе — не отключение кэша, а исполнение его контракта:
         -- содержимое сменилось — сменился адрес.
         EXTRACT(EPOCH FROM ai.created_at)::bigint AS photo_version,
         -- Атрибуция ТЕКСТА описания (#1830, шаг 4). Не путать с
         -- p.source_url/p.source_name: те про происхождение ЗАПИСИ места, а
         -- это про происхождение конкретного абзаца, который человек читает.
         --
         -- Условие равенства текстов — не перестраховка. Черновик остаётся
         -- 'approved' навсегда, а описание потом может переписать кто угодно:
         -- Editor, миграция, человек в админке. Подпись «по данным
         -- Смитсоновского института» под ЧУЖИМ текстом — ложное утверждение
         -- об источнике, и хуже отсутствия подписи. Совпало — подписываем,
         -- разошлось — подписи нет, и это происходит само.
         gvp.source_ref AS description_source_ref,
         -- Кто записал описание последним (журнал 911): писатель-модель с той
         -- же длиной текста — подпись «написала модель» (description-by-model).
         (SELECT json_build_object('by', dp.written_by, 'chars', dp.chars, 'facts', dp.facts_given)
            FROM description_provenance dp
           WHERE dp.entity_id = p.ark_id
           ORDER BY dp.written_at DESC, dp.id DESC
           LIMIT 1) AS description_last_write,
         char_length(p.description) AS description_chars
       FROM places p
       LEFT JOIN place_description_drafts gvp
              ON gvp.place_id = p.id
             AND gvp.source = 'gvp'
             AND gvp.status = 'approved'
             AND gvp.translated_text = p.description
       LEFT JOIN location_safety_profile sp ON sp.agent_route_id = p.ark_id
       LEFT JOIN location_real_time_status rs ON rs.agent_route_id = p.ark_id
       LEFT JOIN volcano_status vs ON vs.place_ark_id = p.ark_id
       LEFT JOIN ai_route_images ai ON ai.route_id = p.ark_id
       WHERE (p.ark_id::text = $1 OR p.id = $1)
         AND p.is_visible = true
         -- Слитое место — не самостоятельное место. Человека уводит 301 на
         -- странице (app/places/[id]/page.tsx), а API отвечает «не найдено»:
         -- отдавать карточку дубля значило бы держать двойника живым.
         AND p.merged_into_id IS NULL`,
      [id]
    );

    if (!result.rows[0]) {
      return { status: 404, body: { success: false, error: 'Место не найдено' } };
    }

    // Increment view count (fire-and-forget)
    if (opts.countView) {
      pool.query('UPDATE places SET view_count = view_count + 1 WHERE ark_id::text = $1 OR id::text = $1', [id]).catch(() => {});
    }

    const r = result.rows[0];

    // Туры со свободными датами — на каждый запрос, параллельно со
    // статичными дополнениями (те в кэше на 10 минут). Загрузчик туров сам
    // ловит отказ и отвечает «не смог» (§4.0): сбой не роняет карточку в 500.
    const hasOwnText = Boolean(stripSourceAttribution(r.description as string | null) || String(r.essence ?? '').trim());
    const [toursResult, history, extras, routeText] = await Promise.all([
      loadPlaceTours(String(r.place_pk)),
      loadPlaceHistory(String(r.place_pk)),
      loadPlaceStaticExtras(
        String(r.place_pk),
        String(r.ark_id),
        Number(r.lat),
        Number(r.lng),
        !hasNoOwnPhoto(r),
      ),
      hasOwnText
        ? null
        : loadPlaceRouteText(String(r.place_pk), { name: String(r.name), locationType: (r.location_type as string | null) ?? null }),
    ]);
    const { nearby, reviews, reviewsSummary, routes, tourShots, feedSlugList } = extras;
    const feedSlugs = new Set(feedSlugList);

    // Шаблон 070/0645 выдумал опасности, лимит, сложность и рельеф по
    // location_type. Доказанный шаблон не произносится как факт — правило одно
    // на платформу (lib/safety/profile-source.ts).
    const profileSource = asProfileSource(r.profile_source);
    const templated = honestSafetyFields(
      {
        hazardTypes: Array.isArray(r.hazard_types) ? (r.hazard_types as string[]) : [],
        capacityPerDay: r.capacity_per_day != null ? Number(r.capacity_per_day) : null,
        optimalGroupSize: r.optimal_group_size != null ? Number(r.optimal_group_size) : null,
        difficultyLevel: r.difficulty_level != null ? Number(r.difficulty_level) : null,
        terrainType: (r.terrain_type as string | null) ?? null,
      },
      profileSource,
    );
    const hazardTypes = templated.hazardTypes;
    const requiredGear = Array.isArray(r.required_gear) ? (r.required_gear as string[]) : [];

    // Своего фото у места нет ни одного — снимки туров уже в extras
    // (21.11, lib/places/tour-photos): подпись автора со ссылкой на партнёра.
    const photoCredits = { ...photoCreditsOf(r), ...tourPhotoCreditsOf(tourShots) };

    return { status: 200, body: {
      success: true,
      data: {
        id: r.ark_id as string,
        // Короткий адрес карточки (/places/<slug>): ссылка в PDF плана не
        // рвётся UUID-ом посреди строки (PDF владельца 23.11). Нет — null.
        slug: (r.place_slug as string | null) ?? null,
        name: r.name as string,
        description: (() => {
          const cleaned = stripSourceAttribution(r.description as string | null);
          return cleaned || null;
        })(),
        // Подпись под описанием: есть, только пока живой текст совпадает с
        // одобренным переводом (условие JOIN выше). Разошлись — null.
        descriptionSource: describeDescriptionSource(r.description_source_ref as string | null),
        descriptionByModel: descriptionWrittenByModel(
          (r.description_last_write as LastDescriptionWrite | null) ?? null,
          r.description_chars != null ? Number(r.description_chars) : null,
        ),
        // Чьи материалы под текстом — из журнала; у перевода ГВП подпись своя, выше.
        descriptionMaterials: r.description_source_ref ? [] : textMaterials(
          (r.description_last_write as LastRouteTextWrite | null) ?? null,
          r.description_chars != null ? Number(r.description_chars) : null,
        ),
        // Описание было, но снято как путевая заметка и ждёт переписи по
        // источникам (14.10, «2 да»). Переписали — признак гаснет сам.
        descriptionWithdrawn: r.description_withdrawn === true && !stripSourceAttribution(r.description as string | null),
        // Голос впечатления без источника (15.10, §0): Кузьмич и MCP отдают
        // такой текст с пометкой «впечатление, не наблюдение» с 26.09, а
        // карточка печатала его справкой. Источник записан — подробности из
        // него, пометка не нужна.
        descriptionImpression:
          !describeDescriptionSource(r.description_source_ref as string | null)
          && descriptionVoice(stripSourceAttribution(r.description as string | null)).voice === 'impression',
        // Своего текста нет, а маршрут его имени описан по источнику — текст маршрута.
        routeText,
        essence: r.essence as string | null,
        category: r.category as string | null,
        locationType: r.location_type as string | null,
        lat: parseFloat(r.lat as string),
        lng: parseFloat(r.lng as string),
        zone: r.zone as string | null,
        district: r.district as string | null,
        /**
         * СВОЙ СНИМОК ВПЕРЕДИ ЧУЖОЙ ССЫЛКИ (19.09).
         *
         * Порядок был обратный: сначала `places.photo_url`, потом
         * `places.images[0]`, и только потом наш собственный снимок. Оба
         * первых поля собраны ИМПОРТОМ с посторонних сайтов, то есть это
         * ссылки, которые живут ровно столько, сколько захочет их владелец.
         *
         * Пока чужая ссылка отвечает, она заслоняет наше фото; как только
         * перестаёт — герой пустеет, хотя снимок у нас есть. Ровно это
         * владелец и увидел на Вилючинском: двумя часами раньше в
         * `ai_route_images` легли два его собственных кадра (миграция 979), а
         * карточка показала пустоту, потому что выбирала не их.
         *
         * Соседний блок `images` этим же файлом объявляет обратное правило
         * словами: «Свои важнее чужих намеренно... здесь фотографии, у которых
         * мы знаем автора и права». Герой ему противоречил — одно правило,
         * записанное дважды, разошлось (тот же урок, что с шириной карточки
         * и стандартом линии).
         *
         * С 14.10 чужие ссылки не показываются и запасом (слово владельца:
         * «Только используй наши фотографии»): из этих полей берётся только
         * наш адрес (lib/images/own-image-url). Своего нет — герой рисует
         * заглушку по типу места, как и велит §9.
         */
        photoUrl: (() => {
          if (Number(r.photo_count) > 0) {
            const v = r.photo_version ? `?v=${String(r.photo_version)}` : '';
            return `/api/images/route/${r.ark_id}${v}`;
          }
          // Героя не показываем, а галерея есть — первым кадром она (15.10).
          // Без этой строки при ОДНОМ кадре галереи PlaceHero брал адрес героя
          // по photoCount (тот считает и галерею), получал 404 и рисовал
          // заглушку: так стало бы у мест, где спрятан снимок партнёра без
          // согласия (1263), а свой кадр в галерее остался.
          const firstGallery = ((r.gallery_urls as unknown[] | null) ?? []).find((u): u is string => typeof u === 'string');
          if (firstGallery) return firstGallery;
          if (isOwnImageUrl(r.photo_url)) return r.photo_url;
          return ownImageUrls(r.images)[0] ?? tourShots[0]?.url ?? null;
        })(),
        // Галерея героя. PlaceHero включает свайп при images.length > 1;
        // до 14.09 кормить его было нечем, кроме legacy-списка ССЫЛОК в
        // places.images — наши собственные снимки лежали байтами и по одному
        // на место. Теперь: есть свои снимки галереи — показываем их, герой
        // первым кадром. Нет — прежний legacy-список, как было.
        //
        // Свои важнее чужих намеренно: places.images собирался импортом с
        // посторонних сайтов, а здесь фотографии, у которых мы знаем автора
        // и права.
        images: (() => {
          const gallery = (r.gallery_urls as unknown[] | null) ?? [];
          const v = r.photo_version ? `?v=${String(r.photo_version)}` : '';
          const hero = Number(r.photo_count) > 0
            ? [`/api/images/route/${r.ark_id}${v}`]
            : [];
          if (Array.isArray(gallery) && gallery.length > 0) {
            return [...hero, ...gallery];
          }
          // Своей галереи нет — из прежнего списка только наши адреса, и наш
          // герой первым. До 14.10 список отдавался сырым: две чужие ссылки в
          // нём вытесняли наш снимок (PlaceHero при двух кадрах и больше
          // берёт только этот список).
          if (tourShots.length > 0) return tourShots.map((t) => t.url);
          return [...hero, ...ownImageUrls(r.images)];
        })(),
        // Сколько снимков у места ВСЕГО — герой плюс галерея. Раньше число
        // означало «есть ли настоящее фото» и дальше единицы не росло;
        // счётчик «3/7» в PlaceHero по нему судить не мог.
        photoCount: Number(r.photo_count) + ((r.gallery_urls as unknown[] | null)?.length ?? 0) + tourShots.length,
        // Атрибуция фото — обязательна для CC-BY/CC-BY-SA (model=wikimedia).
        // Подпись идёт за ДАННЫМИ, а не за именем модели. Прежде условие
        // требовало `photo_model === 'wikimedia'`, и снимок ручной загрузки
        // не подписывался НИКОГДА — даже когда автор и лицензия у него
        // записаны. Для фото, взятого у правообладателя (владелец 14.09:
        // «возьму фотки у вулканологов»), это прямое нарушение условий:
        // лицензия почти всегда требует видимого указания автора.
        photoAttribution: attributionWithFeed(photoAttributionOf(r), feedSlugs),
        photoCredits,
        photoRights: rightsWithFeed(photoCredits, { ...photoRightsOf(r), ...tourPhotoRightsOf(tourShots) }, feedSlugs),
        bestSeason: r.best_season as string | null,
        seasonalNotes: r.seasonal_notes as Record<string, string> | null,
        accessInfo: r.access_info as string | null,
        sourceUrl: publicSourceUrl(r.source_url as string | null, r.source_name as string | null),
        sourceName: r.source_name as string | null,
        updatedAt: r.updated_at as string | null,
        kuzmichReview: (r.kuzmich_review as string | null) ?? null,
        // Связь статьи с местом — по places.id или по ark_id: в каталоге оба
        // встречаются как «id места», а карточка знает ark_id.
        chronicle: [...new Map(
          [...chronicleForPlace(String(r.place_pk)), ...chronicleForPlace(String(r.ark_id))]
            .map((a) => [a.slug, {
              slug: a.slug,
              title: a.title,
              // Статья об ООПТ с парком, и место в ней первое — главный объект.
              ooptMain: (a.parkSlugs?.length ?? 0) > 0
                && (a.placeIds[0] === String(r.place_pk) || a.placeIds[0] === String(r.ark_id)),
            }]),
        ).values()],

        coordSource: asCoordSource(r.coord_source as string | null),

        eco: r.eco_zone ? {
          zone: r.eco_zone as string,
          // NULL — «не записано», не «не нужно» (§4.0, миграция 1256).
          permitRequired: typeof r.eco_permit_required === 'boolean' ? r.eco_permit_required : null,
          rules: (r.eco_rules as string | null) ?? null,
          permitUrl: (r.eco_permit_url as string | null) ?? null,
        } : null,

        indigenous: (() => {
          const raw = r.indigenous_info as Record<string, unknown> | null;
          if (!raw) return null;
          const peoples = Array.isArray(raw.peoples) ? (raw.peoples as string[]) : [];
          if (peoples.length === 0 && !raw.local_name && !raw.sacred) return null;
          return {
            peoples,
            localName: (raw.local_name as string | null) ?? null,
            sacred: Boolean(raw.sacred),
            traditionalUse: (raw.traditional_use as string | null) ?? null,
            respectNotes: (raw.respect_notes as string | null) ?? null,
          };
        })(),

        safety: {
          source: profileSource,
          difficultyLevel: templated.difficultyLevel,
          altitudeM: r.altitude_m != null ? Number(r.altitude_m) : null,
          altitudeDiffM: r.altitude_diff_m != null ? Number(r.altitude_diff_m) : null,
          distanceKm: r.distance_km != null ? Number(r.distance_km) : null,
          terrainType: templated.terrainType,
          nearestMedicalKm: r.nearest_medical_km != null ? Number(r.nearest_medical_km) : null,
          emergencyAccess: r.emergency_access as string | null,
          phoneRangerMches: r.phone_ranger_mches as string | null,
          satCommunicatorRequired: r.sat_communicator_required as boolean | null,
          rulesRequired: r.rules_required as string | null,
          weatherThreshold: r.weather_threshold as Record<string, unknown> | null,
          hazardTypes,
          // Лимит — только природоохранный, с источником (places, 1017). Прежде
          // здесь стоял capacity_per_day профиля: DEFAULT 50 у всех мест, у
          // которых никто ничего не выставлял, и шаблон 070 у остальных, — и
          // карточка печатала его «Лимит посещения: 50 человек в сутки» (15.10).
          capacityPerDay: r.visitor_limit_per_day != null ? Number(r.visitor_limit_per_day) : null,
          capacityPerDaySource: r.visitor_limit_per_day != null ? ((r.visitor_limit_source as string | null) ?? null) : null,
          optimalGroupSize: templated.optimalGroupSize,
          openFromDate: r.open_from_date as string | null,
          openToDate: r.open_to_date as string | null,
          requiredGear,
          connectivity: r.connectivity as Record<string, unknown> | null,
          registrationRequired: r.registration_required as boolean ?? false,
          medicalInfo: r.medical_info as string | null,
        },

        volcanoStatus: (r.location_type === 'volcano' && r.volcano_acc && r.volcano_acc !== 'unassigned') ? {
          colorCode: r.volcano_acc as string,
          ashHeightM: r.volcano_ash_height_m != null ? Number(r.volcano_ash_height_m) : null,
          summary: (r.volcano_summary as string | null) ?? null,
          sourceUrl: (r.volcano_source_url as string | null) ?? null,
          observedAt: r.volcano_observed_at as string | null,
        } : null,

        realtime: r.is_open !== null || r.alert_severity !== null ? {
          isOpen: r.is_open as boolean | null,
          currentCrowds: crowdsOnScale(r.current_crowds),
          currentWeather: r.current_weather as Record<string, unknown> | null,
          activeAlerts: r.active_alerts == null ? null : decodeAlertLines(r.active_alerts as string[]),
          alertSeverity: r.alert_severity != null ? Number(r.alert_severity) : null,
          alertMessage: decodeAlertTextOpt(r.alert_message as string | null),
          touristsToday: r.tourists_today != null ? Number(r.tourists_today) : null,
          touristsHour: r.tourists_hour != null ? Number(r.tourists_hour) : null,
          status: (r.recommender_status as string | null) ?? null,
          reason: (r.status_reason as string | null) ?? null,
          linkedVolcanoes: (r.linked_volcanoes as string | null) ?? null,
          updatedAt: r.realtime_updated_at as string | null,
          outsideKraiSources: isOutsideKraiSources(r.zone as string | null),
          // Та же пометка, что у карты и списка мест (#4807): шторке карты.
          parkClosure: parkClosureMark({
            isOpen: null,
            status: (r.recommender_status as string | null) ?? null,
            updatedAt: r.realtime_updated_at as string | null,
            reason: (r.status_reason as string | null) ?? null,
            activeAlerts: r.active_alerts as string[] | null,
          }),
        } : null,

        routes: routes.map(raw => {
          // Сырые поля линии — только судье подъезда; наружу не уходят (#3487).
          const rt = toPlaceRouteRow(raw as unknown as PlaceRouteRow & PlaceRouteLineFields);
          return {
            id: rt.id,
            slug: (rt.slug as string | null) ?? null,
            title: rt.title,
            activityType: rt.activity_type ?? null,
            difficulty: rt.difficulty ?? null,
            distanceKm: rt.distance_km != null ? Number(rt.distance_km) : null,
            // Длина линии, в которую влит подъезд, — не длина маршрута: экран
            // говорит «вместе с подъездом», а не «длина» (#3487).
            distanceWithApproachKm: rt.distance_with_approach_km ?? null,
            durationHours: rt.duration_hours != null ? Number(rt.duration_hours) : null,
            // Род связи — до экрана (03.10): без него «рядом, в 15 км от центра
            // маршрута» печаталось как «через место проходят 3 маршрута».
            linkKind: (rt.link_kind as 'waypoint' | 'nearby' | 'unknown' | null) ?? null,
          };
        }),

        tours: toursResult.state === 'ok' ? toursResult.offers.map(toPlaceTour) : [],
        // Три исхода чтения туров (§4.0): «туров нет» и «не загрузились» —
        // разные слова на карточке. День правила — тот же, по которому
        // загрузчик расставил туры: группировка на экране берёт его же.
        toursState: toursResult.state,
        history,
        toursDay: toursResult.state === 'failed' ? offerOrderDay() : toursResult.day,

        reviewsSummary,
        reviews,

        nearby: nearby.map(n => ({
          id: n.id as string,
          slug: (n.slug as string | null) ?? null,
          name: n.name as string,
          locationType: n.location_type as string | null,
          lat: parseFloat(n.lat as string),
          lng: parseFloat(n.lng as string),
          distanceKm: Number(n.distance_km),
          // Только наш снимок соседа; чужая ссылка импорта — не запас (14.10).
          thumbUrl: (n.thumb_url as string | null) ?? (isOwnImageUrl(n.photo_url) ? n.photo_url : null),
        })),
      },
    } };
  } catch (err: unknown) {
    // Наружу — нейтральный текст, в лог — SQLSTATE и форма запроса. Турист не
    // чинит нашу базу, а текст ошибки PostgreSQL на экране карточки места
    // ничего ему не говорит и раскрывает устройство схемы (то же правило, что
    // у публичного каталога: tests/unit/catalog-error-honesty.test.ts).
    const e = err as { code?: string; message?: string };
    console.error('[places/api] карточка места не собралась', {
      placeRef: id,
      sqlstate: e?.code,
      message: e?.message,
    });
    return { status: 500, body: { success: false, error: 'Не удалось загрузить место. Мы записали отказ.' } };
  }
}

/** Предложение загрузчика → строка карточки места (одна форма для роута и страницы). */
export function toPlaceTour(t: PlaceTourOffer): PlaceTour {
  return {
    id: t.id,
    slug: t.slug,
    title: t.title,
    basePrice: t.basePrice,
    priceUnit: t.priceUnit,
    durationType: t.durationType,
    multiDayCount: t.multiDayCount,
    durationHours: t.durationHours,
    seasonStart: t.seasonStart,
    seasonEnd: t.seasonEnd,
    nearestFreeDate: t.nearestFreeDate,
    anyDayOpen: t.anyDayOpen,
    keepsSchedule: t.keepsSchedule,
    partnerId: t.partnerId,
    operatorName: t.partnerName,
    operatorSlug: t.partnerSlug,
    operatorPublic: t.partnerPublic,
    partnerVerified: t.partnerVerified,
    imageUrl: t.imageUrl ?? null,
    photoCredit: t.photoCredit ?? null,
    linkKind: t.linkKind,
  };
}

/**
 * Подпись «Фото:» героя — автор, лицензия, источник. Не знаем ни автора, ни
 * лицензии — подписи нет (§4.0).
 *
 * Герой не показывается (photo_count = 0: род не из показываемых) — подписи
 * нет тоже. Строка героя читается без фильтра рода, и до 15.10 это было
 * безвредно: у скрытых родов автор пуст. Снимок партнёра без согласия (1263)
 * спрятан С автором — без этой проверки под заглушкой или под чужим кадром
 * стояло бы «Фото: Местечко Камчатка», имя автора снимка, которого на экране нет.
 */
export function photoAttributionOf(r: Record<string, unknown>): PlacePhotoAttribution | null {
  if (!(Number(r.photo_count) > 0)) return null;
  const author = typeof r.photo_author === 'string' && r.photo_author.trim() ? r.photo_author.trim() : null;
  const license = typeof r.photo_license === 'string' && r.photo_license ? r.photo_license : null;
  if (!author && !license) return null;
  return {
    author,
    license,
    licenseUrl: (r.photo_license_url as string | null) ?? null,
    sourceUrl: (r.photo_source_url as string | null) ?? null,
  };
}

/**
 * Автор КАЖДОГО кадра — по адресу, которым кадр отдаётся в images (04.10).
 *
 * Владелец: «если фото Ильи — то и подпись его, если моя — владелец
 * платформы». Подпись одна на героя и галерею называла автора героя под
 * любым кадром. Адрес без автора — null: под таким кадром подписи нет, чужое
 * имя ему не приписывается.
 */
export function photoCreditsOf(r: Record<string, unknown>): Record<string, string | null> {
  const credits: Record<string, string | null> = {};
  const v = r.photo_version ? `?v=${String(r.photo_version)}` : '';
  if (Number(r.photo_count) > 0) {
    credits[`/api/images/route/${String(r.ark_id)}${v}`] =
      typeof r.photo_author === 'string' && r.photo_author.trim() ? r.photo_author.trim() : null;
  }
  const urls = Array.isArray(r.gallery_urls) ? r.gallery_urls : [];
  const authors = Array.isArray(r.gallery_authors) ? r.gallery_authors : [];
  urls.forEach((u, i) => {
    if (typeof u !== 'string') return;
    const a = authors[i];
    credits[u] = typeof a === 'string' && a.trim() ? a.trim() : null;
  });
  return credits;
}

/**
 * Лицензия и страница файла КАЖДОГО кадра галереи — по адресу, которым кадр
 * отдаётся в images (15.10). Только у кадров, где записано хоть что-то: кадр
 * владельца или партнёра лицензии не несёт, и выдумывать её нельзя (§4.0).
 */
export function photoRightsOf(r: Record<string, unknown>): Record<string, PlacePhotoRights> {
  const rights: Record<string, PlacePhotoRights> = {};
  const urls = Array.isArray(r.gallery_urls) ? r.gallery_urls : [];
  const rows = Array.isArray(r.gallery_rights) ? r.gallery_rights : [];
  const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
  urls.forEach((u, i) => {
    if (typeof u !== 'string') return;
    const g = rows[i] as Record<string, unknown> | null | undefined;
    if (!g || typeof g !== 'object') return;
    // Снимок партнёра (1431): имя в подписи ведёт на его страницу на Ведаре
    // (владелец 12.11). Страницы нет — ссылка на источник, как у остальных.
    const partnerPage = typeof g.partner_slug === 'string'
      ? operatorPagePath({ slug: g.partner_slug, is_public: g.partner_public === true })
      : null;
    const one: PlacePhotoRights = {
      license: str(g.license),
      licenseUrl: str(g.license_url),
      sourceUrl: partnerPage ?? str(g.source_url),
    };
    if (one.license || one.licenseUrl || one.sourceUrl) rights[u] = one;
  });
  return rights;
}

/**
 * У места нет ни одного своего кадра: ни показываемого главного, ни кадра
 * галереи, ни своего адреса в прежних полях. Только тогда — снимки туров.
 */
export function hasNoOwnPhoto(r: Record<string, unknown>): boolean {
  const gallery = Array.isArray(r.gallery_urls) ? r.gallery_urls : [];
  return !(Number(r.photo_count) > 0)
    && gallery.length === 0
    && !isOwnImageUrl(r.photo_url)
    && ownImageUrls(r.images).length === 0;
}

/** Автор снимка тура по адресу кадра — подпись «Фото: <автор>». */
export function tourPhotoCreditsOf(shots: readonly RouteTourPhoto[]): Record<string, string | null> {
  return Object.fromEntries(shots.map((t) => [t.url, t.credit.name]));
}

/** Ссылка подписи снимка тура: страница партнёра или фотолента автора; лицензии нет. */
export function tourPhotoRightsOf(shots: readonly RouteTourPhoto[]): Record<string, PlacePhotoRights> {
  return Object.fromEntries(shots.map((t) => [t.url, { license: null, licenseUrl: null, sourceUrl: t.credit.href }]));
}
