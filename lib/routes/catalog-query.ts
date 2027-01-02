/**
 * lib/routes/catalog-query.ts — общий data-слой каталога мест/маршрутов.
 *
 * Единственный источник query-логики для двух потребителей:
 *   - GET /api/routes (клиентские фильтры/пагинация/карта);
 *   - RSC app/routes/page.tsx (SSR первого рендера — SEO, шаг 3 аудита 11.07).
 * Логика вынесена из app/api/routes/route.ts БЕЗ изменений поведения, чтобы
 * листинг и API не разъехались (общая функция вместо копипасты).
 *
 * queryCatalogCached — обёртка unstable_cache (revalidate 600с) для SSR:
 * боту и юзеру мгновенный HTML, БД не долбится на каждый хит. Поисковые
 * запросы (q) кэш обходят — неограниченное множество ключей загрязняло бы кэш.
 */

import { searchTerms } from '@/lib/search/query-words';
import { everyWordSql, normRu } from '@/lib/search/fuzzy';
import { unstable_cache } from '@/lib/cache/display-cache';
import { z } from 'zod';
import { query } from '@/lib/database';
import { routeDurationDays } from '@/lib/routes/route-days';
import { activityRouteCategories, activitySpellings } from '@/lib/tours/labels';
import { lineGradeForList, type PassportGrade } from '@/lib/routes/passport';
import { lineRankSql } from '@/lib/map/line-standard';
import { shownPhotoSql } from '@/lib/images/origin';
// Род картинки карточки — один источник на каталог, карточку и перепись
// (lib/routes/card-image.ts). Своё выражение здесь уже расходилось с тем,
// что перепись рассказывала владельцу про градиент.
import { cardImage } from '@/lib/routes/card-image';
import { placeOnLiveRouteSql } from '@/lib/places/on-route';
import { isoUtcSql } from '@/lib/db/timestamp-iso';
import { parkClosureMark } from '@/lib/safety/park-closure-mark';
import { loadPlaceTourCounts, placeHasToursSql } from '@/lib/places/place-tours';
import { allPlacesOrderSql, isAllPlacesFeed } from '@/lib/routes/places-all-order';
import { loadRouteCardTourPhotos, routeTourLinksSql, tourPhotoAllowedSql } from '@/lib/routes/tour-photos';
import { loadPlaceCardPhotos } from '@/lib/places/card-photos';
import { loadFeedAuthorSlugs } from '@/lib/media/author-feed';
import type { PhotoCredit } from '@/lib/media/author-credit';
import { stripFillerLead } from '@/lib/text/filler-lead';
import { arkUrlSlugSql } from '@/lib/routes/url-slug';
import { PLACE_TYPE_PARAM } from '@/lib/routes/place-type-param';
import { publicSourceUrl } from '@/lib/text/source-attribution';
import { routeHasToursSql, routeTourPriceFromSql, routeTourPriceLateralSql } from '@/lib/routes/route-tour-price-sql';
import { routeTourPriceOf, type RouteTourPrice } from '@/lib/routes/route-tour-price';
import { shownDifficultyCode, DIFFICULTY_FILTER_SPELLINGS, DIFFICULTY_SCALE } from '@/lib/routes/difficulty-scale';

/**
 * Сложность записи каталога одним выражением — для выборки и для фильтра
 * (22.11). Сначала колонка маршрута (её правят миграции: 1493 — Ключевская
 * «экстремальный»), затем payload. Скаляром, а не соединением: то же условие
 * стоит в запросе счёта, где маршрут не присоединён.
 */
export function routeDifficultySql(a: string): string {
  return `COALESCE((SELECT NULLIF(btrim(kd.difficulty), '') FROM kamchatka_routes kd
                     WHERE ${a}.kind = 'route' AND (kd.id = ${a}.id OR kd.ark_id = ${a}.id) LIMIT 1),
                   ${a}.payload->>'difficulty')`;
}

/**
 * Статья «Камчатского лексикона» в каталоге маршрутов (13.12, решение владельца
 * через Эскиза): запись `kl-*` лежит в kamchatka_routes как двойник статьи
 * (`/routes/kl-esso` отвечает 308 на `/articles/esso`, lib/routes/url-slug), и
 * в списке /routes на четвёртом–шестом местах стояли «Ключи», «Эссо», «Озеро
 * Ажабачье» — посёлки и озёра без километров и сложности. Это не маршрут.
 *
 * Статья-двойник, у которой НЕТ маршрутных цифр (ни длины, ни сложности),
 * в каталог маршрутов не входит. Двойник с записанными длиной или сложностью —
 * настоящий маршрут, он остаётся. Условие скалярное, без соединений: то же
 * стоит в запросе счёта, и «Найдено N» с постраничной выдачей не расходятся.
 * Включается параметром `exclude_articles=true` — публичный API и планировщик
 * по умолчанию читают каталог как раньше.
 *
 * Проверяется ТА ЖЕ строка, что стоит во VIEW: её id — COALESCE(ark_id, id),
 * она не слита и видима. Поиск «по обоим id» находил и чужую строку — слитый
 * или скрытый двойник `kl-*`, чей id совпал с ark_id живого маршрута, прятал
 * бы этот маршрут (Bugbot 13.12). Сложность — как на карточке
 * (routeDifficultySql): колонка, а если пуста — metadata.difficulty.
 */
export function excludeArticleTwinsSql(arkAlias: string): string {
  if (!/^[a-z_][a-z0-9_]*$/.test(arkAlias)) throw new Error(`excludeArticleTwinsSql: недопустимый псевдоним ${arkAlias}`);
  return `NOT (${arkAlias}.kind = 'route' AND EXISTS (
     SELECT 1 FROM kamchatka_routes kar
      WHERE COALESCE(kar.ark_id, kar.id) = ${arkAlias}.id
        AND kar.merged_into_id IS NULL
        AND kar.is_visible = TRUE
        AND kar.slug LIKE 'kl-%'
        AND COALESCE(kar.distance_km, 0) <= 0
        AND COALESCE(NULLIF(btrim(kar.difficulty), ''),
                     NULLIF(btrim(kar.metadata->>'difficulty'), '')) IS NULL))`;
}

/**
 * У маршрута есть снимок для обложки карточки — тем же отбором, что кладёт
 * кадр на карточку (cardImage + загрузчики), но в SQL, чтобы порядок выдачи
 * считал база, а не страница: свой снимок, снимок главной точки пути (`wp`),
 * адрес картинки в payload и снимок тура на этот маршрут (lib/routes/tour-photos).
 * Нужен в ORDER BY `recommended`: маршруты с кадром — на первую страницу.
 * Псевдонимы: `ark`, `ari` и `wp` — как в запросе каталога.
 */
export function routeHasPhotoSql(): string {
  const arrays = ['photos', 'images', 'gallery']
    .map((k) => `EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(ark.payload->'${k}') = 'array' THEN ark.payload->'${k}' ELSE '[]'::jsonb END) pe
                WHERE jsonb_typeof(pe) = 'string' AND (pe #>> '{}') ~ '^\\s*(https?://|/)')`);
  const singles = ['image', 'cover_image', 'hero_image', 'tour_image']
    .map((k) => `(ark.payload->>'${k}') ~ '^\\s*(https?://|/)'`);
  // COALESCE(…, FALSE): сравнение с отсутствующим ключом payload даёт NULL, и
  // `FALSE OR NULL` — NULL; тогда `NOT routeHasPhotoSql()` не срабатывал, и
  // маршрут без кадра не уходил в конец «Рекомендуемых» (Bugbot 13.12).
  return `COALESCE(((ari.route_id IS NOT NULL AND ${shownPhotoSql('ari.model')})
    OR wp.photo_id IS NOT NULL
    OR ${[...arrays, ...singles].join('\n    OR ')}
    OR EXISTS (
      SELECT 1
        FROM kamchatka_routes kph
        CROSS JOIN LATERAL ${routeTourLinksSql('kph.id')} l
        JOIN operator_tours ot ON ot.id = l.tour_id
        JOIN partners pa ON pa.id = ot.operator_id
        CROSS JOIN LATERAL unnest(ot.photos) AS x(url)
       WHERE (kph.id = ark.id OR kph.ark_id = ark.id)
         AND kph.merged_into_id IS NULL
         AND ${tourPhotoAllowedSql()})), FALSE)`;
}

/**
 * Ступень сложности маршрута числом для сортировки «по сложности»: 1 лёгкий …
 * 4 экстремальный; NULL — не записана. Те же написания, что у difficultyCode,
 * и та же оговорка, что на карточке: «лёгкий», опровергнутый цифрами записи
 * (длина или набор не меньше порога шкалы 21.08), — не записан (shownDifficultyCode).
 * Без записанной ступени — в конец при любом направлении.
 */
export function difficultyRankSql(a: string, kr: string): string {
  const d = `lower(btrim(replace(${routeDifficultySql(a)}, 'ё', 'е')))`;
  const easy = DIFFICULTY_SCALE[0];
  const isEasy = `(${d} = 'easy' OR ${d} LIKE 'лег%')`;
  return `CASE
      WHEN ${isEasy} AND (COALESCE(${kr}.distance_km, 0) >= ${easy.maxKm} OR COALESCE(${kr}.elevation_gain_m, 0) >= ${easy.maxGainM}) THEN NULL
      WHEN ${isEasy} THEN 1
      WHEN ${d} IN ('medium', 'moderate') OR ${d} LIKE 'сред%' THEN 2
      WHEN ${d} = 'hard' OR ${d} LIKE 'сложн%' THEN 3
      WHEN ${d} = 'extreme' OR ${d} LIKE 'экстрем%' THEN 4
    END`;
}

/** Длина маршрута для сортировки «по длине»: только записанная и положительная. */
export function routeLengthSql(kr: string): string {
  return `CASE WHEN ${kr}.distance_km > 0 THEN ${kr}.distance_km END`;
}

/**
 * «Лёгкий», опровергнутый числами самой записи маршрута (lib/routes/
 * difficulty-scale, contradictedEasy): длина от 10 км или набор от 400 м.
 * Тот же предикат, что скрывает бейдж «Лёгкий» на карточке, — но в SQL, чтобы
 * фильтр «Лёгкий» и счётчик «Для первого раза» не отличались от того, что
 * видно на плитках (Bugbot к #4321: 37–45 км попадали в выдачу «лёгких», а
 * бейджа у них не было). Скаляр без соединений: то же условие стоит в запросе
 * счёта. Пороги — из шкалы, не вторая копия чисел.
 */
export function routeContradictedEasySql(a: string): string {
  const easy = DIFFICULTY_SCALE[0];
  return `EXISTS (SELECT 1 FROM kamchatka_routes kce
                  WHERE ${a}.kind = 'route' AND (kce.id = ${a}.id OR kce.ark_id = ${a}.id)
                    AND (kce.distance_km >= ${Number(easy.maxKm)} OR kce.elevation_gain_m >= ${Number(easy.maxGainM)}))`;
}

/** Число из базы — только положительное: 0 и мусор у дистанции — «не записано», а не «0 км». */
function positiveOrNull(v: unknown): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Определение опасностей на основе данных точки/маршрута. */
function resolveHazards(row: Record<string, unknown>): string[] {
  const hazards: string[] = [];
  const payload = (typeof row.payload === 'object' && row.payload !== null ? row.payload : {}) as Record<string, unknown>;
  const desc = typeof row.description === 'string' ? row.description.toLowerCase() : '';

  if (row.volcano_status && row.volcano_status !== 'green' && row.volcano_status !== 'normal') {
    hazards.push('volcano_activity');
  }
  if (payload.has_bears || desc.includes('медвед')) {
    hazards.push('bears_active');
  }
  if (payload.difficulty === 'hard' || payload.difficulty === 'extreme') {
    hazards.push('high_difficulty');
  }
  if (payload.requires_permit || desc.includes('разрешен') || desc.includes('пропуск')) {
    hazards.push('permit_required');
  }
  if (payload.weather_unstable || desc.includes('погода изменчива')) {
    hazards.push('weather_risk');
  }

  return hazards;
}

/**
 * Поиск маршрута по виду места ПУТИ (22.10, карта планировщика).
 *
 * Шесть плиток мест анкеты планировщика («Вулканы», «Термальные», «Гейзеры»,
 * «Побережье», «Хребты», «Реки») искали точки по `activity_type` маршрута и
 * не находили ничего: вид места у маршрута не записан (во VIEW его
 * `location_type` всегда NULL, миграция 942), а `activity_type` есть только
 * у 38 маршрутов из 301 с координатами (замер 22.10 по /api/routes). Маршрут
 * на вулкан — это маршрут, чья точка ПУТИ — вулкан.
 *
 * Связь берётся только родов `waypoint` и `unknown` (CLAUDE.md §4.1,
 * lib/routes/link-kind): `nearby` — «рядом, загляните», о пути она не
 * говорит, и музей у Скал Три Брата не делает их «музейным маршрутом».
 * `unknown` — как везде на платформе: до разметки связь считалась путём,
 * и молчаливое «стало меньше» было бы сменой линейки, а не данных.
 *
 * Место — живое: видимое и не слитое (тот же предикат, что у снимка главной
 * точки пути ниже). Маршрут — сам по себе из VIEW (`ark.is_visible`, слитые
 * VIEW не отдаёт), строка `kamchatka_routes` ищется по обоим id, как у
 * `has_waypoints`: id VIEW у маршрута — COALESCE(ark_id, id).
 *
 * Строка маршрута, С КОТОРОЙ читаются связи, — тоже живая: видимая и не
 * слитая (как в placeOnLiveRouteSql). Поиск по обоим id находит и чужую
 * строку: слитый скрытый дубль, чей `ark_id` совпал с id живого маршрута,
 * отдавал бы ему свои путевые точки — живой маршрут на озеро становился
 * «вулканным» по вулкану дубля (ревью 22.10, шестой круг).
 *
 * Типы сравнения: `route_waypoints.route_id` и `kamchatka_routes.id` — uuid,
 * `route_waypoints.place_id` и `places.id` — text; сравниваются только
 * колонки одного типа. Параметр — `text[]` с явным приведением.
 */
// Правило входа — в модуле без зависимостей: его же читает документ OpenAPI.
export { PLACE_TYPE_PARAM };

export function routeThroughPlaceTypeSql(arkAlias: string, param: string): string {
  return `${arkAlias}.kind = 'route' AND EXISTS (
     SELECT 1
       FROM kamchatka_routes kpt
       JOIN route_waypoints rwpt ON rwpt.route_id = kpt.id
       JOIN places ppt ON ppt.id = rwpt.place_id
      WHERE (kpt.id = ${arkAlias}.id OR kpt.ark_id = ${arkAlias}.id)
        AND kpt.is_visible = TRUE
        AND kpt.merged_into_id IS NULL
        AND rwpt.link_kind IN ('waypoint', 'unknown')
        AND ppt.location_type = ANY(${param}::text[])
        AND ppt.is_visible IS NOT FALSE
        AND ppt.merged_into_id IS NULL)`;
}

export const CatalogQuerySchema = z.object({
  q:             z.string().max(200).optional(),
  kind:          z.enum(['place', 'route', 'tour']).optional(),
  category:      z.string().max(60).optional(),
  location_type: z.string().max(60).optional(),
  activity_type: z.string().max(60).optional(),
  page:          z.coerce.number().int().min(1).default(1),
  limit:         z.coerce.number().int().min(1).max(2000).default(24),
  hasCoords:     z.enum(['true', 'false']).optional(),
  // `navigable` — очерёдность для ВЫБОРА МАРШРУТА В ПОЛЕ: сначала род линии
  // (снятый трек → набросок → линия не проверена → линии нет), и лишь внутри
  // рода — полнота карточки. Заведена 19.09 по жалобе владельца, см.
  // LINE_RANK в lib/map/line-standard.ts.
  //
  // Цена маршрута — самая низкая цена его тура за человека (слово владельца
  // 18.11 «1», lib/routes/route-tour-price). До 17.11 сортировка и фильтр
  // брали payload.price_from — число со статьи-источника без тура за ним.
  // Маршрут без тура с ценой в сортировке по цене — в конце, фильтр по цене
  // его не пропускает. У места цены нет вовсе (§9).
  //
  // «По длине» и «По сложности» (13.12): цен на маршрутах нет, а длина и
  // ступень сложности на карточке есть. Маршрут без записанного значения — в
  // конце при любом направлении («не знаем» не «самый короткий», §4.0).
  sort:          z.enum(['title', 'recent', 'price_asc', 'price_desc', 'recommended', 'navigable', 'length_asc', 'length_desc', 'difficulty_asc', 'difficulty_desc', 'with_tours']).default('title'),
  // Только места или маршруты, к которым есть активные туры операторов (строго без Tripster).
  has_tours:     z.enum(['1', 'true']).optional(),
  // Без статей-двойников «Камчатского лексикона» без цифр маршрута
  // (excludeArticleTwinsSql): так /routes не показывает посёлки как маршруты.
  exclude_articles: z.enum(['true']).optional(),
  difficulty:    z.enum(['easy', 'medium', 'hard']).optional(),
  price_min:     z.coerce.number().min(0).optional(),
  price_max:     z.coerce.number().min(0).optional(),
  // Фильтр «Рядом»: точки в радиусе от якоря (позиция туриста или ПК)
  near_lat:      z.coerce.number().min(-90).max(90).optional(),
  near_lng:      z.coerce.number().min(-180).max(180).optional(),
  radius_km:     z.coerce.number().min(1).max(1000).optional(),
  // Только маршруты с реальными точками (route_waypoints) — планировщик
  // в поле не должен рекомендовать статьи-обзоры без единой точки
  has_waypoints: z.enum(['true']).optional(),
  // Маршруты, ПУТЬ которых проходит через место этого вида
  // (`places.location_type`; несколько — через запятую). Разбор и правило —
  // ниже, у PLACE_TYPE_PARAM и routeThroughPlaceTypeSql.
  place_type:    z.string().max(200).regex(PLACE_TYPE_PARAM, 'Вид места — латиница и «_», до 8 через запятую')
    .transform((s) => [...new Set(s.split(','))])
    .optional(),
});

export type CatalogFilters = z.infer<typeof CatalogQuerySchema>;

/**
 * Отбор, которого нет в публичной схеме запроса (`CatalogQuerySchema`): его
 * не задать параметром адреса каталога, только вызовом из кода.
 *
 * `placeIds` — только эти места, по `places.id`, и в том же порядке, в каком
 * они названы. Сравнение не с id VIEW: у места он равен `places.ark_id`, а
 * миграции и карточки места знают его по `places.id`. Видимость и слитость —
 * те же, что у всего каталога: скрытое или слитое место не вернётся.
 * Первый потребитель — ленты «Исследовать» на главной (lib/home/explore-pinned).
 */
export interface CatalogInternal {
  placeIds?: readonly string[];
}

export interface CatalogItem {
  imageUrl?: string;
  /**
   * Подпись автора обложки, когда обложка — снимок тура по этому маршруту
   * (21.11, lib/routes/tour-photos): имя и ссылка на страницу партнёра или
   * фотоленту. Нет — обложка своя, точки пути или её нет.
   */
  photoCredit?: PhotoCredit | null;
  /** alt обложки-снимка тура — место, к которому идёт тур. */
  photoAlt?: string | null;
  id: string;
  /** Ключ дедупликации (route_dedupe_key), НЕ адрес — адрес в urlSlug. */
  slug: string;
  /** ЧПУ карточки (lib/routes/url-slug); null — ссылка по id. */
  urlSlug: string | null;
  kind: 'place' | 'route' | 'tour';
  category: string;
  locationType: string | null;
  activityType: string | null;
  title: string;
  description: string;
  lat: number | null;
  lng: number | null;
  sourceUrl: string | null;
  sourceName: string | null;
  /**
   * Цена маршрута — самая низкая цена его тура за человека и число таких
   * туров (lib/routes/route-tour-price). null — тура с такой ценой нет или
   * это место.
   */
  tourPrice: RouteTourPrice | null;
  /**
   * Сколько туров витрины идут к месту — тем же отбором, что блок «Туры к
   * этому месту» на его странице (lib/places/place-tours). 0 — туров нет;
   * null — не место или число не прочиталось (плитка тогда молчит о турах).
   */
  placeTours: number | null;
  /** Число активных туров операторов (строго без Tripster) к месту или маршруту. */
  tourCount?: number | null;
  /** Минимальная цена активного тура оператора (₽) без округления; null — цены нет. */
  minTourPrice?: number | null;
  season: string | null;
  difficulty: string | null;
  durationDays: number | null;
  /**
   * Цифры маршрута для карточки каталога (22.11) — из kamchatka_routes, как
   * на карточке маршрута. null — не записано: карточка цифру не выдумывает.
   */
  distanceKm: number | null;
  distanceNote: string | null;
  elevationGainM: number | null;
  durationHours: number | null;
  bestMonths: number[] | null;
  /**
   * Линия/полигон из payload — только ФОРМА (type + coordinates). Стиль
   * (color/weight) из данных не пробрасывается: вид линии назначает стандарт
   * §12 (lib/map/line-standard) на экране — данные не выбирают, каким
   * выглядеть импортированному пути.
   */
  geometry: { type: string; coordinates: [number, number][] } | null;
  volcanoStatus: string | null;
  /** Есть РЕАЛЬНОЕ фото (wikimedia) в хранилище изображений. AI-генерации
      больше не показываются — вместо них честный градиент по типу места. */
  hasRealImage: boolean;
  hazards: string[];
  /** Живой статус точки из location_real_time_status; null — данных нет */
  isOpen: boolean | null;
  /**
   * Маршруты парка, где стоит место, закрыты — словами пометки (#4807);
   * null — закрытия не знаем, а не «парк открыт». У маршрута всегда null:
   * о его дне говорит оценка на карточке маршрута.
   */
  parkClosure: string | null;
  /**
   * Род навигационных данных маршрута для бейджа в списке выбора
   * (Трек / Набросок / Линия не проверена / Точки). Считается по реальной
   * geometry из kamchatka_routes, не по payload. null — не маршрут.
   */
  lineGrade: PassportGrade | null;
  /**
   * Через место идёт живой маршрут (lib/places/on-route) — по нему /map
   * открывается «местами с маршрутом». null — не место.
   */
  onRoute: boolean | null;
  /**
   * Номер места в слое карты (`places.id`): слой собран по нему, а `id` выдачи
   * у места — `places.ark_id`. null — не место.
   */
  placeId: string | null;
  /**
   * Зона записи как она стоит в базе (kamchatka_routes.zone / places.zone):
   * одна из четырёх зон планировщика или метка района вне них
   * (`krai_koryak`, `kuril_north`…); null — не записана. Добавлено 22.10 для
   * карты планировщика: без поля точки красились зоной, угаданной по
   * расстоянию, а движок подбирает дни по этой, записанной.
   */
  zone: string | null;
  /** Текст «Как добраться» из places.access_info (для фасетов /places). */
  accessInfo?: string | null;
}

export interface CatalogResult {
  items: CatalogItem[];
  meta: { total: number; page: number; limit: number; pages: number; withToursCount: number };
}

/**
 * Геометрия из payload — только форма, без стиля.
 *
 * В payload скрейпов встречались color/weight прямо в объекте геометрии, и
 * карта рисовала их как есть — импортированная линия сама назначала себе вид
 * снятого трека, в обход §12. Форму пропускаем, стиль назначает экран через
 * lib/map/line-standard.
 */
function stripGeometryStyle(v: unknown): CatalogItem['geometry'] {
  if (!v || typeof v !== 'object') return null;
  const g = v as { type?: unknown; coordinates?: unknown };
  if (typeof g.type !== 'string' || !Array.isArray(g.coordinates)) return null;
  return { type: g.type, coordinates: g.coordinates as [number, number][] };
}

export async function queryCatalog(filters: CatalogFilters, internal: CatalogInternal = {}): Promise<CatalogResult> {
  const { q, kind, category, location_type, activity_type, page, limit, hasCoords, sort, difficulty, price_min, price_max, near_lat, near_lng, radius_km, has_waypoints, place_type, exclude_articles, has_tours } = filters;
  const offset = (page - 1) * limit;

  const conditions: string[] = ['ark.is_visible = TRUE'];
  const params: unknown[] = [];
  let idx = 1;

  // Порядок названных мест — номер места в списке; null — отбора по местам нет.
  let pinnedOrder: string | null = null;
  if (internal.placeIds) {
    // `ark.kind = 'place'`: id VIEW у маршрута может совпасть с ark_id места
    // (сцена «place-twin» в catalog-place-type.pg.test.ts), а маршрут —
    // не место. Типы: places.id — text, places.ark_id и id VIEW — uuid.
    conditions.push(`ark.kind = 'place' AND EXISTS (
       SELECT 1 FROM places ppid
        WHERE ppid.ark_id = ark.id AND ppid.id = ANY($${idx}::text[]))`);
    pinnedOrder = `(SELECT MIN(array_position($${idx}::text[], ppo.id))
                      FROM places ppo WHERE ppo.ark_id = ark.id) ASC, ark.title ASC`;
    params.push([...internal.placeIds]);
    idx++;
  }

  if (q) {
    // Строка целиком — в названии или описании, как раньше; плюс нечётко по
    // словам в названии (lib/search/fuzzy, 21.11): «дигерен» находит
    // «Дыгерен-Оленгендэ». Нечёткая ветка требует ВСЕ слова запроса.
    const terms = searchTerms(q);
    const norms = terms.map(normRu);
    const fuzzy = everyWordSql('ark.title', terms, idx + 2, "ark.location_type = 'volcano'");
    conditions.push(`(ark.title ILIKE $${idx} OR ark.description ILIKE $${idx + 1}${norms.length ? ` OR (${fuzzy})` : ''})`);
    params.push(`%${q}%`, `%${q}%`, ...norms);
    idx += 2 + norms.length;
  }
  if (kind) {
    conditions.push(`ark.kind = $${idx}`);
    params.push(kind);
    idx++;
  }
  if (category) {
    conditions.push(`ark.category = $${idx}`);
    params.push(category);
    idx++;
  }
  if (location_type) {
    conditions.push(`ark.location_type = $${idx}`);
    params.push(location_type);
    idx++;
  }
  if (activity_type) {
    // Занятие не записано — маршрут ищется по категории, как подписана его плитка.
    conditions.push(`(ark.activity_type = ANY($${idx}::text[])
      OR (ark.kind = 'route' AND NULLIF(btrim(ark.activity_type), '') IS NULL
          AND ark.category = ANY($${idx + 1}::text[])))`);
    params.push(activitySpellings(activity_type), activityRouteCategories(activity_type));
    idx += 2;
  }
  if (hasCoords === 'true') {
    conditions.push(`ark.lat IS NOT NULL AND ark.lng IS NOT NULL`);
  }
  if (exclude_articles === 'true') {
    conditions.push(excludeArticleTwinsSql('ark'));
  }
  if (difficulty) {
    // Та же сложность, что на карточке: колонка маршрута, затем payload (22.11).
    conditions.push(`lower(${routeDifficultySql('ark')}) = ANY($${idx}::text[])`);
    params.push(DIFFICULTY_FILTER_SPELLINGS[difficulty]);
    idx++;
    // «Лёгкий», опровергнутый числами записи, карточка не показывает — значит,
    // и в выдачу «Лёгкий» / «Для первого раза» он не идёт.
    if (difficulty === 'easy') {
      conditions.push(`NOT ${routeContradictedEasySql('ark')}`);
    }
  }
  // Фильтр по цене — по цене туров маршрута (lib/routes/route-tour-price).
  // Скалярным выражением: то же условие стоит в запросе счёта, где соединений
  // нет. Маршрут без тура с ценой за человека и место дают NULL — фильтр их
  // не пропускает: «не знаем» не «до 5 000 ₽».
  if (price_min != null) {
    conditions.push(`${routeTourPriceFromSql('ark')} >= $${idx}`);
    params.push(price_min);
    idx++;
  }
  if (price_max != null) {
    conditions.push(`${routeTourPriceFromSql('ark')} <= $${idx}`);
    params.push(price_max);
    idx++;
  }
  if (has_waypoints === 'true') {
    // Точек должно быть НЕ МЕНЬШЕ ДВУХ и они должны быть компактными.
    //
    // Две — потому что путь начинается и заканчивается: одна точка задаёт
    // место, а не маршрут. Проверка 16.08 нашла в выдаче «Восхождение на
    // Авачинский вулкан» с единственной точкой, подписанное «14 км · Средний»:
    // экран честно печатал «Вулкан Авачинский → Вулкан Авачинский», то есть
    // предлагал идти из точки в неё же. Прежнее EXISTS пропускало такую
    // запись — «есть хоть одна точка» и «есть маршрут» это разные факты.
    //
    // Компактность (bbox ≤ ~55 км) отсекает мега-сборники: «35 мест по всему
    // краю» имеют waypoints, но их синтетическая геометрия — паутина прямых
    // через весь Петропавловск (полевой скрин 20.07), это не проходимый трек.
    //
    // Считаем ТОЛЬКО точки с координатами: точка без lat/lng на карте не
    // существует, и пара, где одна половина безкоординатная, — та же одна.
    //
    // route_waypoints.route_id живёт на kamchatka_routes.id, а id VIEW для
    // маршрутов — COALESCE(ark_id, id): точки ищутся через строку маршрута
    // по обоим id, иначе маршрут с заполненным ark_id невидим для навигации.
    conditions.push(
      `(SELECT COUNT(*) >= 2
              AND (MAX(p.lat) - MIN(p.lat)) <= 0.5
              AND (MAX(p.lng) - MIN(p.lng)) <= 0.8
          FROM kamchatka_routes kw2
          JOIN route_waypoints rwx2 ON rwx2.route_id = kw2.id
          JOIN places p ON p.id = rwx2.place_id
          WHERE (kw2.id = ark.id OR kw2.ark_id = ark.id)
            AND p.lat IS NOT NULL AND p.lng IS NOT NULL)`,
    );
  }
  if (place_type && place_type.length > 0) {
    conditions.push(routeThroughPlaceTypeSql('ark', `$${idx}`));
    params.push(place_type);
    idx++;
  }
  if (near_lat != null && near_lng != null && radius_km != null) {
    // Гаверсинус в SQL; least(1.0, ...) страхует acos от погрешности округления
    conditions.push(
      `ark.lat IS NOT NULL AND ark.lng IS NOT NULL AND 6371 * acos(least(1.0,
         cos(radians($${idx})) * cos(radians(ark.lat)) * cos(radians(ark.lng) - radians($${idx + 1}))
         + sin(radians($${idx})) * sin(radians(ark.lat)))) <= $${idx + 2}`,
    );
    params.push(near_lat, near_lng, radius_km);
    idx += 3;
  }

  const hasToursExpr =
    kind === 'place' ? placeHasToursSql('ark.id') :
    kind === 'route' ? routeHasToursSql('ark') :
    `((ark.kind = 'place' AND ${placeHasToursSql('ark.id')}) OR (ark.kind = 'route' AND ${routeHasToursSql('ark')}))`;
  const hasToursActive = has_tours === '1' || has_tours === 'true';
  if (hasToursActive) {
    conditions.push(hasToursExpr);
  }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

  /**
   * ВСЕ колонки в ORDER BY квалифицированы через ark — включая те, что
   * годами работали без префикса.
   *
   * 16.08, SQLSTATE 42702: `column reference "description" is ambiguous`.
   * Каталог отдавал 503, планировщик открывался пустым. Рядом стояло голое
   * `title ASC` и не падало — разница в правиле разрешения имён: голое имя
   * в ORDER BY Postgres ищет сначала среди ВЫХОДНЫХ колонок SELECT, а имя
   * ВНУТРИ выражения (`length(COALESCE(description, ''))`) резолвит по
   * таблицам FROM. Там `description` есть и у `ark`, и у присоединённой
   * `kamchatka_routes krl` — отсюда неоднозначность.
   *
   * Тонкость в том, что падает не «ветка маршрутов», а сортировка
   * `recommended`: только она содержит выражения с голыми именами. Место с
   * сортировкой по умолчанию (`title ASC`) работало, и это маскировало
   * поломку — диагностика, спрашивавшая только `kind=place`, отвечала
   * «здоров».
   *
   * Это третий случай подряд (`is_visible` — проба 84, теперь `description`),
   * и каждый раз ломалось при добавлении JOIN, а не при правке сортировки.
   * Поэтому префикс ставится везде, а не только там, где сейчас больно:
   * следующий JOIN не должен ронять каталог.
   */
  // Полнота карточки: тот же счёт, что в `recommended`. Вынесен, потому что
  // `navigable` использует его как ВТОРОЙ ключ — после рода линии.
  // Скачанная цена (payload.price_from) в полноту не входит (17.11): числа нет
  // на карточке, и ставить выше запись за то, что её статья-источник назвала
  // цену, — порядок по чужому тексту, а не по данным карточки.
  const cardRichness = `(
      CASE WHEN ark.payload->>'difficulty'    IS NOT NULL THEN 1 ELSE 0 END +
      CASE WHEN ark.payload->>'duration_days' IS NOT NULL THEN 1 ELSE 0 END +
      CASE WHEN ark.payload->>'best_months'   IS NOT NULL THEN 1 ELSE 0 END
    ) DESC`;

  // Вес типа места: значимый тип выше. Один на `recommended` и на порядок
  // «Все места» (lib/routes/places-all-order), чтобы веса не разошлись.
  const TYPE_TIER_SQL = `CASE ark.location_type
      WHEN 'volcano'    THEN 6 WHEN 'geyser'  THEN 6
      WHEN 'hot_spring' THEN 5 WHEN 'lake'    THEN 5
      WHEN 'waterfall'  THEN 4 WHEN 'bay'     THEN 4
      WHEN 'mountain'   THEN 3 WHEN 'river'   THEN 3
      WHEN 'viewpoint'  THEN 2
      ELSE 1
    END`;
  // «Все места» без фильтров: чередование видов и места с турами вперёд
  // (13.12). Подзапрос про туры считается один раз на место — LATERAL, а не
  // три копии в ORDER BY.
  const allPlacesFeed = isAllPlacesFeed(filters, pinnedOrder !== null);
  const toursJoin = allPlacesFeed
    ? `LEFT JOIN LATERAL (SELECT ${placeHasToursSql('ark.id')} AS has_tours) ht ON TRUE`
    : '';

  // Цена — только кнопка туриста с подписью (правило 1в): в `recommended` и
  // `navigable` она не входит. Цены нет — в конце при любом направлении.
  const orderBy =
    pinnedOrder !== null   ? pinnedOrder :
    allPlacesFeed          ? allPlacesOrderSql({
      noPhoto: `(CASE WHEN ark.kind = 'place'
                      AND NOT (ari.route_id IS NOT NULL AND ${shownPhotoSql('ari.model')})
                 THEN 1 ELSE 0 END)`,
      hasTours: 'ht.has_tours',
      typeTier: TYPE_TIER_SQL,
    }) :
    sort === 'recent'      ? 'ark.created_at DESC' :
    sort === 'price_asc'   ? 'tp.price_from ASC NULLS LAST, ark.title ASC' :
    sort === 'price_desc'  ? 'tp.price_from DESC NULLS LAST, ark.title ASC' :
    // Порядок «по длине» и «по сложности» (13.12): значение не записано — в
    // конец при любом направлении; равные — по названию и id, чтобы страницы
    // не теряли и не повторяли записи.
    sort === 'length_asc'  ? `${routeLengthSql('krl')} ASC NULLS LAST, ark.title ASC, ark.id ASC` :
    sort === 'length_desc' ? `${routeLengthSql('krl')} DESC NULLS LAST, ark.title ASC, ark.id ASC` :
    sort === 'difficulty_asc'  ? `${difficultyRankSql('ark', 'krl')} ASC NULLS LAST, ark.title ASC, ark.id ASC` :
    sort === 'difficulty_desc' ? `${difficultyRankSql('ark', 'krl')} DESC NULLS LAST, ark.title ASC, ark.id ASC` :
    sort === 'with_tours'      ? `(CASE WHEN ${hasToursExpr} THEN 1 ELSE 0 END) DESC, has_real_image DESC, ${cardRichness}, ${TYPE_TIER_SQL} DESC, ark.title ASC, ark.id ASC` :
    sort === 'recommended' ? `
    -- МЕСТО БЕЗ СНИМКА — В САМЫЙ КОНЕЦ (решение владельца 20.09).
    --
    -- Вместе со снятием подстановки кадром оператора: раньше у 226 мест из
    -- 378 карточка показывала чужой кадр, и «без фото» на витрине не
    -- существовало как состояния. Теперь оно видно, и владелец решил, что
    -- такие места идут последними.
    --
    -- До сегодня это ВЫХОДИЛО САМО, но случайно: ключ has_real_image стоял
    -- вторым, после суммы полноты карточки, а сумма у мест всегда 0, потому
    -- что VIEW отдаёт им пустой payload (миграция 942). То есть порядок
    -- держался на свойстве ЧУЖИХ данных, а не на правиле. Здесь он назван
    -- правилом и от payload больше не зависит.
    --
    -- Условие повторяет предикат показа через тот же shownPhotoSql, а не
    -- ссылается на колонку has_real_image: имя выходной колонки SELECT
    -- Postgres понимает только голым, внутри выражения оно не видно (тот же
    -- разбор, что в комментарии о квалификации колонок выше).
    --
    -- Маршрутов и туров ключ не касается: у них ark.kind другой, выражение
    -- всегда 0, и прежний порядок сохраняется.
    --
    -- МАРШРУТ БЕЗ КАДРА — ТОЖЕ В КОНЕЦ (13.12, слово владельца через Эскиза):
    -- на первой странице /routes 18 карточек из 24 были пустыми синими
    -- коробками. Кадр у маршрута — любой из тех, что кладёт на карточку
    -- каталог (routeHasPhotoSql): свой, точки пути, из payload, снимок тура.
    -- Внутри групп — прежний порядок, а ключом в конце стоит id: без него
    -- записи с одним названием могли переходить между страницами.
    CASE WHEN (ark.kind = 'place'
               AND NOT (ari.route_id IS NOT NULL AND ${shownPhotoSql('ari.model')}))
           OR (ark.kind = 'route' AND NOT ${routeHasPhotoSql()})
         THEN 1 ELSE 0 END ASC,
    (CASE WHEN ark.kind = 'route' AND COALESCE(tp.all_tours, 0) > 0 THEN 1 ELSE 0 END) DESC,
    (
      CASE WHEN ark.payload->>'difficulty'    IS NOT NULL THEN 1 ELSE 0 END +
      CASE WHEN ark.payload->>'duration_days' IS NOT NULL THEN 1 ELSE 0 END +
      CASE WHEN ark.payload->>'best_months'   IS NOT NULL THEN 1 ELSE 0 END
    ) DESC,
    -- Качество карточки: у туров/маршрутов порядок задаёт сумма выше (у них есть
    -- цена/сложность), а у мест она всегда 0 — поэтому места ранжируются дальше
    -- по «презентабельности»: есть фото -> значимый тип -> богатое описание.
    -- Так первый экран /places перестаёт быть алфавитным («300-летняя берёза»).
    -- has_real_image — вычисленная колонка SELECT, своей таблицы у неё нет.
    has_real_image DESC,
    ${TYPE_TIER_SQL} DESC,
    length(COALESCE(ark.description, '')) DESC,
    ark.title ASC,
    ark.id ASC` :
    // Выбор маршрута В ПОЛЕ. Первый ключ — род линии, и только он отвечает на
    // вопрос, который человек на тропе задаёт на самом деле: можно ли по ней
    // идти. Полнота карточки осталась вторым ключом — внутри одного рода
    // маршрут с ценой, сложностью и сроками полезнее безымянного.
    //
    // Порядок родов собирается ИЗ реестров §12 (lineRankSql), а не
    // переписывается здесь: второй список источников разошёлся бы с первым.
    sort === 'navigable' ? `${lineRankSql('krl.geometry')} ASC,
    ${cardRichness},
    has_real_image DESC,
    length(COALESCE(ark.description, '')) DESC,
    ark.title ASC` :
    'ark.title ASC';

  const [dataResult, countResult] = await Promise.all([
    query(
      `SELECT
         ark.id,
         ark.route_dedupe_key,
         -- Адрес карточки (lib/routes/url-slug): во VIEW ЧПУ нет, ссылки по
         -- UUID уходили редиректом 308 (аудит 01.10: 477 адресов).
         ${arkUrlSlugSql('ark')} AS url_slug,
         ark.kind,
         ark.category,
         ark.location_type,
         ark.activity_type,
         ark.zone,
         ark.title,
         ark.description,
         ark.lat,
         ark.lng,
         ark.source_url,
         ark.source_name,
         ark.payload,
         -- Цена маршрута — из его туров (lib/routes/route-tour-price).
         tp.price_from                  AS tour_price_from,
         tp.tours                       AS priced_tours,
         tp.all_tours                   AS route_tour_count,
         COALESCE(ark.payload->'season', to_jsonb(krl.season)) AS season,
         ${routeDifficultySql('ark')} AS difficulty,
         ark.payload->'duration_days'   AS duration_days,
         ark.payload->'best_months'     AS best_months,
         ark.payload->'geometry'        AS geometry,
         ark.payload->>'volcano_status' AS volcano_status,
         ark.created_at,
         -- Только реальные фото (wikimedia / ручная загрузка): AI-генерации в выдачу
         -- не идут — вместо них честный градиент (решение владельца 2026-07-17)
         (ari.route_id IS NOT NULL AND ${shownPhotoSql('ari.model')}) AS has_real_image,
         -- Живой статус места (открыто/закрыто) — свойство точки, не тура
         lrs.is_open,
         -- Пересчёт сводок — для пометки «маршруты парка закрыты» (#4807)
         lrs.recommender_status         AS rt_status,
         lrs.status_reason              AS rt_reason,
         lrs.active_alerts              AS rt_alerts,
         ${isoUtcSql('lrs.updated_at')} AS rt_updated_at,
         -- Род навигационных данных маршрута: РЕАЛЬНАЯ geometry из
         -- kamchatka_routes (payload->'geometry' — метаданные, не линия).
         -- Строка маршрута ищется по обоим id: id VIEW = COALESCE(ark_id, id).
         (krl.geometry IS NOT NULL)  AS has_line,
         krl.geometry->>'source'     AS geometry_source,
         krl.distance_km             AS route_distance_km,
         krl.distance_note           AS route_distance_note,
         krl.elevation_gain_m        AS route_elevation_gain_m,
         krl.duration_hours          AS route_duration_hours,
         krl.duration_days           AS route_duration_days,
         (krl.id IS NOT NULL AND EXISTS (
            SELECT 1 FROM route_waypoints rww WHERE rww.route_id = krl.id
         )) AS has_route_waypoints,
         wp.photo_id AS waypoint_photo_id,
         -- id VIEW у места — places.ark_id; правило связи берёт places.id.
         CASE WHEN ark.kind = 'place' THEN EXISTS (
           SELECT 1 FROM places pp
            WHERE pp.ark_id = ark.id AND ${placeOnLiveRouteSql('pp.id')}
         ) END AS on_route,
         CASE WHEN ark.kind = 'place' THEN (
           SELECT p_lay.id::text FROM places p_lay WHERE p_lay.ark_id = ark.id
         ) END AS place_id,
         CASE WHEN ark.kind = 'place' THEN (
           SELECT NULLIF(btrim(p_acc.access_info), '')
             FROM places p_acc
            WHERE p_acc.ark_id = ark.id
              AND p_acc.merged_into_id IS NULL
            ORDER BY p_acc.updated_at DESC NULLS LAST
            LIMIT 1
         ) END AS access_info
       FROM agent_route_knowledge ark
       LEFT JOIN ai_route_images ari ON ari.route_id = ark.id
       LEFT JOIN location_real_time_status lrs ON lrs.agent_route_id = ark.id
       LEFT JOIN kamchatka_routes krl
         ON ark.kind = 'route' AND (krl.id = ark.id OR krl.ark_id = ark.id)
       -- Снимок главной ТОЧКИ ПУТИ маршрута (card-image.ts, решение 26.09):
       -- только link_kind = 'waypoint' — место «рядом» не про этот путь;
       -- главная — чьё имя ближе к названию маршрута, при равенстве дальняя
       -- по ходу (у радиального маршрута это цель, а не парковка).
       LEFT JOIN LATERAL (
         SELECT p.ark_id::text AS photo_id
           FROM route_waypoints rw
           JOIN places p ON p.id = rw.place_id
          WHERE krl.id IS NOT NULL
            AND rw.route_id = krl.id
            AND rw.link_kind = 'waypoint'
            AND p.ark_id IS NOT NULL
            AND p.is_visible IS NOT FALSE
            AND p.merged_into_id IS NULL
            AND EXISTS (SELECT 1 FROM ai_route_images wpi
                         WHERE wpi.route_id = p.ark_id AND ${shownPhotoSql('wpi.model')})
          ORDER BY similarity(ark.title, p.name) DESC, rw.position DESC
          LIMIT 1
       ) wp ON TRUE
       ${routeTourPriceLateralSql('ark', 'tp')}
       ${toursJoin}
       ${where}
       ORDER BY ${orderBy}
       LIMIT $${idx} OFFSET $${idx + 1}`,
      [...params, limit, offset]
    ),
    query(
      hasToursActive
        ? `SELECT COUNT(*)::int AS total, COUNT(*)::int AS with_tours FROM agent_route_knowledge ark ${where}`
        : `SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE ${hasToursExpr})::int AS with_tours FROM agent_route_knowledge ark ${where}`,
      params
    ),
  ]);

  const total = Number(countResult.rows[0]?.total ?? 0);
  const withToursCount = Number(countResult.rows[0]?.with_tours ?? (hasToursActive ? total : 0));

  const items: CatalogItem[] = dataResult.rows.map(r => {
    const payload = (r.payload as Record<string, unknown>) ?? {};
    const hasRealImage = Boolean(r.has_real_image);
    const imageUrl = cardImage({
      hasShownPhoto: hasRealImage,
      id: r.id as string,
      payload,
      category: r.category as string,
      // Род обязателен: у МЕСТА подстановки кадром оператора больше нет
      // (решение владельца 20.09, разбор в card-image.ts). Без него функция
      // считает запись местом и не подставляет — но маршрут тогда терял бы
      // свою картинку молча.
      kind: (r.kind as 'place' | 'route' | 'tour' | null) ?? 'place',
      waypointPhotoId: (r.waypoint_photo_id as string | null) ?? null,
    }).url;

    return {
      ...(imageUrl ? { imageUrl } : {}),
      id:           r.id as string,
      slug:         r.route_dedupe_key as string,
      urlSlug:      (r.url_slug as string | null) ?? null,
      kind:         ((r.kind as 'place' | 'route' | 'tour' | null) ?? 'place'),
      category:     r.category as string,
      locationType: (r.location_type as string | null) ?? null,
      activityType: (r.activity_type as string | null) ?? null,
      title:        r.title as string,
      description:  stripFillerLead(r.description as string | null),
      lat:          r.lat != null ? parseFloat(r.lat as string) : null,
      lng:          r.lng != null ? parseFloat(r.lng as string) : null,
      sourceUrl:    publicSourceUrl(r.source_url as string | null, r.source_name as string | null),
      sourceName:   (r.source_name as string | null) ?? null,
      tourPrice:    routeTourPriceOf(r.tour_price_from, r.priced_tours),
      placeTours:   null,
      tourCount:    ((r.kind as string | null) ?? 'place') === 'route'
        ? (r.route_tour_count != null ? Number(r.route_tour_count) : 0)
        : null,
      // Плашка «от N ₽» единицы не называет — цена только за человека (25.12).
      minTourPrice: routeTourPriceOf(r.tour_price_from, r.priced_tours)?.priceFrom ?? null,
      season:      (r.season as string | null) ?? null,
      // «Лёгкий» при 37–45 км из импорта паспортов — не показываем (12.12).
      difficulty:   shownDifficultyCode(r.difficulty, positiveOrNull(r.route_distance_km), positiveOrNull(r.route_elevation_gain_m)),
      durationDays: routeDurationDays(r.duration_days, r.route_duration_days, r.route_duration_hours),
      distanceKm:     positiveOrNull(r.route_distance_km),
      distanceNote:   (r.route_distance_note as string | null) ?? null,
      elevationGainM: positiveOrNull(r.route_elevation_gain_m),
      durationHours:  positiveOrNull(r.route_duration_hours),
      bestMonths:   (r.best_months as number[] | null) ?? null,
      // Стиль (color/weight) из payload намеренно НЕ пробрасывается: вид линии
      // назначает стандарт §12 (lib/map/line-standard) на экране, а не данные.
      // Пробрасывать стиль из скрейпнутого payload — значит дать импорту
      // нарисовать себя снятым треком.
      geometry:      stripGeometryStyle(r.geometry),
      volcanoStatus: (r.volcano_status as string | null) ?? null,
      hasRealImage,
      hazards:      resolveHazards(r),
      isOpen:       (r.is_open as boolean | null) ?? null,
      parkClosure:  ((r.kind as string | null) ?? 'place') === 'place'
        ? parkClosureMark({
            isOpen: null,
            status: (r.rt_status as string | null) ?? null,
            updatedAt: (r.rt_updated_at as string | null) ?? null,
            reason: (r.rt_reason as string | null) ?? null,
            activeAlerts: (r.rt_alerts as string[] | null) ?? null,
          })
        : null,
      lineGrade:    ((r.kind as string | null) ?? 'place') === 'route'
        ? lineGradeForList(
            Boolean(r.has_line),
            (r.geometry_source as string | null) ?? null,
            Boolean(r.has_route_waypoints),
          )
        : null,
      onRoute: r.on_route == null ? null : Boolean(r.on_route),
      placeId: (r.place_id as string | null) ?? null,
      zone:    typeof r.zone === 'string' && r.zone.trim() !== '' ? r.zone.trim() : null,
      accessInfo: typeof r.access_info === 'string' && r.access_info.trim() !== '' ? r.access_info.trim() : null,
    };
  });

  // Маршрут без своего кадра и без кадра точки пути — обложка из снимка тура
  // по этому пути с подписью автора (21.11). Отдельным запросом: сбой не
  // роняет каталог, карточка остаётся без фото, причина в логе загрузчика.
  const bareRoutes = items.filter((it) => it.kind === 'route' && !it.imageUrl).map((it) => it.id);
  if (bareRoutes.length > 0) {
    const shots = await loadRouteCardTourPhotos(bareRoutes, { feedSlugs: await loadFeedAuthorSlugs() });
    if (shots.state === 'ok') {
      for (const it of items) {
        const shot = it.kind === 'route' && !it.imageUrl ? shots.photos.get(it.id) : undefined;
        if (!shot) continue;
        it.imageUrl = shot.url;
        it.photoCredit = shot.credit;
        it.photoAlt = shot.placeName ?? it.title;
      }
    }
  }

  // Место без главного кадра — обложка из своей галереи, в том числе кадр
  // партнёра, подобранный вручную (1436, 1655). Из тура сама не ставится
  // (31.12, lib/places/card-photos). Сбой — без фото.
  const barePlaces = items.filter((it) => it.kind === 'place' && !it.imageUrl).map((it) => it.id);
  if (barePlaces.length > 0) {
    const shots = await loadPlaceCardPhotos(barePlaces, { feedSlugs: await loadFeedAuthorSlugs() });
    for (const it of items) {
      const shot = it.kind === 'place' && !it.imageUrl ? shots.get(it.id) : undefined;
      if (!shot) continue;
      it.imageUrl = shot.url;
      it.photoCredit = shot.credit.name ? shot.credit : null;
      it.photoAlt = it.title;
    }
  }

  // Туры к местам страницы — отдельным запросом (слово владельца 20.11):
  // сбой счёта не роняет каталог, а только оставляет плитки без строки о
  // турах (null, причина в логе загрузчика).
  const placeIds = items.filter((it) => it.kind === 'place').map((it) => it.id);
  if (placeIds.length > 0) {
    const counts = await loadPlaceTourCounts(placeIds);
    for (const it of items) {
      if (it.kind !== 'place') continue;
      it.placeTours = counts.state === 'ok' ? (counts.counts.get(it.id) ?? 0) : null;
      it.tourCount = it.placeTours;
      it.minTourPrice = counts.state === 'ok' ? (counts.minPrices.get(it.id) ?? null) : null;
    }
  }

  return {
    items,
    meta: { total, page, limit, pages: Math.ceil(total / limit), withToursCount },
  };
}

/**
 * Кэшированный путь для SSR-листинга. Поисковые запросы (q) идут мимо кэша:
 * произвольные строки создавали бы неограниченное множество ключей.
 */
export async function queryCatalogForPage(filters: CatalogFilters): Promise<CatalogResult> {
  if (filters.q) return queryCatalog(filters);
  return unstable_cache(
    () => queryCatalog(filters),
    ['catalog-query-v2', JSON.stringify(filters)],
    { revalidate: 600 },
  )();
}
