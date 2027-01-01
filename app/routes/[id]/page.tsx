import type { Metadata } from 'next';
import { LANDING_CANONICAL } from '@/lib/landings/landings';
import { LandingCrossLink } from '@/components/landings/LandingCrossLink';
import { cache } from 'react';
import { notFound, permanentRedirect } from 'next/navigation';
import { routeDurationDays } from '@/lib/routes/route-days';
import RouteDetailClient, { type RouteDetail } from './_RouteDetailClient';
import { loadRouteDetail, logQueryFailure } from '@/lib/routes/route-detail';
import { publicRouteDetail } from '@/lib/routes/public-route-detail';
import { relatedRoutesFor, type RelatedRoute } from '@/lib/routes/related';
import { MAP_PACK_BASE_URL_ENV } from '@/lib/map/pack-source';
import { CATEGORY_PAGES } from '@/lib/routes/category-meta';
import CategoryPage from '@/components/routes/CategoryPage';
import { query } from '@/lib/database';
import { stripFillerLead } from '@/lib/text/filler-lead';
import { isUuid } from '@/lib/text/slugify';
import { resolveToId, resolveMergedRoute } from '@/lib/routes/resolve-route-ref';
import { routeClosure } from '@/lib/routes/closures';
import { closureWithNow } from '@/lib/safety/access-now-load';
import { shownElevationGainM } from '@/lib/routes/elevation-gain-display';
import { JsonLd } from '@/components/seo/JsonLd';
import { webPageModifiedJsonLd } from '@/lib/seo/record-modified';
import { routeAggregateOffer } from '@/lib/seo/route-offers';
import { stripTags } from '@/lib/html/text';
import { routeDescription } from '@/lib/seo/place-meta';
import { routeSearchMeta } from '@/lib/seo/route-search-meta';
import { routeSplitTitle } from '@/lib/seo/title-split-1112';
import { ogPhotoSrc } from '@/lib/images/variant';
import { defaultOgImages } from '@/lib/seo/og-image';
import { shownPhotoSql } from '@/lib/images/origin';
import { brandedTitle, fitTitleRequired, ROUTE_TITLE_TAILS } from '@/lib/seo/title-fit';
import { routeTitleFactsTail, ROUTE_NOINDEX } from '@/lib/seo/h1-templates';
import { payloadText, payloadStrings } from '@/lib/routes/payload-text';
import { difficultyIfNotContradicted } from '@/lib/routes/difficulty-scale';
import { publicSourceUrl, stripSourceAttribution } from '@/lib/text/source-attribution';

// ISR: реvalidate každый час для свежести контента в Google
export const revalidate = 3600;

interface Props {
  params: Promise<{ id: string }>;
}


/**
 * Slug видимого места-тёзки маршрута, если оно есть. Отказ БД — null с
 * записью в лог: не смогли проверить — показываем маршрут, как раньше.
 */
async function findPlaceTwin(slug: string): Promise<string | null> {
  try {
    const r = await query(`SELECT slug FROM places WHERE slug = $1 AND is_visible = TRUE LIMIT 1`, [slug]);
    return (r.rows[0]?.slug as string | undefined) ?? null;
  } catch (error) {
    const e = error as Error & { code?: string };
    console.error('[routes/[id]] проверка двойника места упала', { slug, sqlstate: e?.code, message: e?.message });
    return null;
  }
}

/**
 * Статья-двойник маршрута «kl-*». «Камчатский лексикон» лежит в двух
 * таблицах: `articles` (slug `zima`) и `kamchatka_routes` (slug `kl-zima`,
 * тот же текст, но заголовок «— маршрут на Камчатке» и разметка
 * TouristTrip). 26 пар соперничали в выдаче, и статья выдавалась за маршрут
 * (аудит 02.10). Отвечаем 308 на статью, когда она видима. Отказ БД — null с
 * записью в лог: не смогли проверить — показываем маршрут, как раньше.
 */
async function findArticleTwin(slug: string): Promise<string | null> {
  if (!slug.startsWith('kl-')) return null;
  const articleSlug = slug.slice(3);
  if (!articleSlug) return null;
  try {
    const r = await query(`SELECT slug FROM articles WHERE slug = $1 AND is_visible = TRUE LIMIT 1`, [articleSlug]);
    return (r.rows[0]?.slug as string | undefined) ?? null;
  } catch (error) {
    const e = error as Error & { code?: string };
    console.error('[routes/[id]] проверка статьи-двойника упала', { slug, sqlstate: e?.code, message: e?.message });
    return null;
  }
}

interface RouteWaypointRow { name: string; slug: string | null; lat: number | null; lng: number | null; position: number }

/** Точки маршрута по порядку (route_waypoints → places). Ошибка БД → []. */
async function getRouteWaypoints(viewId: string): Promise<RouteWaypointRow[]> {
  try {
    const r = await query(
      // Скрытое место остаётся точкой пути, но ссылка на него отвечала бы 404
      // (аудит 02.10: два маршрута вели на скрытую «Самые высокие вулканы…»);
      // без slug список покажет имя текстом.
      `SELECT p.name, CASE WHEN p.is_visible IS NOT FALSE THEN p.slug END AS slug, p.lat, p.lng, rw.position
         FROM route_waypoints rw
         JOIN kamchatka_routes kr ON kr.id = rw.route_id
         JOIN places p ON p.id = rw.place_id
        WHERE COALESCE(kr.ark_id, kr.id)::text = $1
          -- «Рядом» — не точка пути (CLAUDE.md §4.1, миграция 874): ни в
          -- itinerary, ни в списке точек маршрута ему не место.
          AND COALESCE(rw.link_kind, 'unknown') <> 'nearby'
        ORDER BY rw.position ASC
        LIMIT 30`,
      [viewId],
    );
    return r.rows as unknown as RouteWaypointRow[];
  } catch {
    return [];
  }
}

/**
 * `cache()` — не мемоизация ради скорости, а обязательное дедуплицирование.
 *
 * `generateMetadata()` и сама страница ниже зовут `getRoute(id)` НЕЗАВИСИМО —
 * это два раздельных похода в БД за один и тот же рендер, и `query()` не
 * `fetch()`, автоматической де-дупликации Next.js на него нет. Живой пример
 * 30.08 (владелец, «Озеро Карымское»): у обеих ссылок Кузьмича на этот
 * маршрут `<title>`/og-теги в head называли место верно, а тело страницы
 * упорно показывало «Маршрут не найден» — то есть один из двух одинаковых
 * запросов в рамках ОДНОГО рендера отвечал иначе второго. Без общего лога
 * ошибки причина (гонка за соединением пула, таймаут именно второго
 * похода — не установлено достоверно) осталась неизвестной; `cache()`
 * убирает саму возможность разойтись, оставляя один запрос на рендер вместо
 * двух гоняющихся.
 */
async function getRouteRaw(idOrSlug: string) {
  const resolved = await resolveToId(idOrSlug);
  if (!resolved) return null;
  const realId = resolved.id;
  try {
    const result = await query(
      `SELECT k.id, k.category, k.title, k.description, k.lat, k.lng, k.source_url, k.source_name, k.payload,
              k.location_type, k.activity_type,
              -- Есть ли настоящий снимок (не нарисованный моделью) — для
              -- превью ссылки; правило показа то же, что у карточки места.
              EXISTS (SELECT 1 FROM ai_route_images ai
                       WHERE ai.route_id = k.id
                         AND ${shownPhotoSql('ai.model')}) AS has_real_photo,
              -- Факты маршрута для сниппета (lib/seo/place-meta): во VIEW их
              -- нет (payload — это metadata), берём из мастер-таблицы.
              kr.zone AS kr_zone, kr.distance_km, kr.distance_note, kr.duration_hours, kr.duration_days AS kr_duration_days,
              kr.elevation_gain_m, kr.difficulty AS kr_difficulty, kr.season AS kr_season,
              kr.mchs_registration_required, kr.park_name AS kr_park_name, kr.elevation_max_m,
              -- Последняя правка записи маршрута — для dateModified и видимой
              -- даты (аудит 20.11); та же колонка, что lastmod в sitemap.
              kr.updated_at AS kr_updated_at
       FROM agent_route_knowledge k
       LEFT JOIN kamchatka_routes kr ON COALESCE(kr.ark_id, kr.id) = k.id
       WHERE k.id = $1 AND k.is_visible = TRUE`,
      [realId]
    );
    if (!result.rows[0]) return null;
    const r = result.rows[0];
    // slug — из мастер-таблиц (во VIEW его нет). Пришли по slug — знаем сразу.
    let slug: string | null = isUuid(idOrSlug) ? null : idOrSlug;
    if (slug === null) {
      try {
        // realId — это id из VIEW: ark_id для мест, COALESCE(ark_id,id) для маршрутов.
        const s = await query(
          `SELECT slug FROM places WHERE ark_id::text = $1
           UNION ALL SELECT slug FROM kamchatka_routes WHERE COALESCE(ark_id, id)::text = $1
           LIMIT 1`,
          [realId]
        );
        slug = (s.rows[0]?.slug as string | null) ?? null;
      } catch { /* slug необязателен */ }
    }
    const payload = (r.payload as Record<string, unknown>) ?? {};
    return {
      id: r.id as string,
      category: r.category as string,
      title: r.title as string,
      // Заглушка «Это X в Камчатском крае. Место, которое стоит посмотреть.»
      // в начале скачанных описаний — не текст (аудит 01.10, lib/text/filler-lead).
      description: stripFillerLead(stripSourceAttribution((r.description as string | null) ?? '')),
      lat: r.lat != null ? parseFloat(r.lat as string) : null,
      lng: r.lng != null ? parseFloat(r.lng as string) : null,
      sourceUrl: publicSourceUrl(r.source_url as string | null, r.source_name as string | null),
      durationDays: routeDurationDays(payload.duration_days, r.kr_duration_days, r.duration_hours),
      // Тип проверяется, а не обещается: у двух маршрутов season — массив, и
      // каст `as string` ронял generateMetadata (500 боту, перепись 13.10).
      season: payloadText(payload.season) ?? payloadText(r.kr_season),
      // «Лёгкий» при 37–45 км из импорта паспортов в сниппет и разметку не
      // идёт (lib/routes/difficulty-scale, contradictedEasy, 12.12).
      difficulty: difficultyIfNotContradicted(
        payloadText(payload.difficulty) ?? payloadText(r.kr_difficulty),
        r.distance_km != null ? Number(r.distance_km) : null,
        r.elevation_gain_m != null ? Number(r.elevation_gain_m) : null,
      ),
      zone: (r.kr_zone as string | null) ?? null,
      distanceKm: r.distance_km != null ? Number(r.distance_km) : null,
      distanceNote: (r.distance_note as string | null) ?? null,
      durationHours: r.duration_hours != null ? Number(r.duration_hours) : null,
      elevationGainM: r.elevation_gain_m != null ? Number(r.elevation_gain_m) : null,
      mchsRequired: r.mchs_registration_required === true,
      recordUpdatedAt: (r.kr_updated_at as string | Date | null) ?? null,
      parkName: (r.kr_park_name as string | null) ?? null,
      elevationMaxM: r.elevation_max_m != null ? Number(r.elevation_max_m) : null,
      bestMonths: payloadStrings(payload.best_months),
      // Не строка в og:image — тот же 500: Next склеивает адрес path.join'ом.
      photos: payloadStrings(payload.photos),
      hasRealPhoto: r.has_real_photo === true,
      locationType: (r.location_type as string | null) ?? null,
      activityType: (r.activity_type as string | null) ?? null,
      slug,
      kind: resolved.kind,
    };
  } catch (error) {
    // Отказ БД молчал полностью — «не смог проверить» и «не нашёл» были
    // неотличимы снаружи (§4.0). Ровно это скрывало причину живого разъезда
    // 30.08: meta нашла маршрут, тело страницы — нет, и лог не сказал почему.
    const e = error as Error & { code?: string; detail?: string };
    console.error('[routes/[id]] getRoute упал', {
      idOrSlug, sqlstate: e?.code, message: e?.message, detail: e?.detail,
    });
    return null;
  }
}

/** Один запрос на рендер, не два — см. комментарий у getRouteRaw(). */
const getRoute = cache(getRouteRaw);

/**
 * Сегмент пути приходит percent-encoded: кириллический slug без декодирования
 * не совпадёт ни с одной строкой и даст «Маршрут не найден» (#1780). На проде
 * slug транслитерированы, поэтому пока не стреляло. Битая последовательность
 * (`%E0` без пары) — оставляем как есть: decodeURIComponent бросает.
 */
function decodeSlug(raw: string): string {
  try { return decodeURIComponent(raw); } catch { return raw; }
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;

  // Category page metadata
  const catMeta = CATEGORY_PAGES[id];
  if (catMeta) {
    return {
      title: catMeta.title,
      description: catMeta.description,
      keywords: catMeta.keywords,
      alternates: { canonical: `https://vedarai.ru/routes/${id}` },
      openGraph: {
        images: defaultOgImages(),
        title: catMeta.title,
        description: catMeta.description,
        url: `https://vedarai.ru/routes/${id}`,
        siteName: 'Ведар',
        locale: 'ru_RU',
        type: 'website',
      },
    };
  }

  // Individual route metadata — id может быть UUID или slug
  const route = await getRoute(decodeSlug(id));
  if (!route) return { title: 'Маршрут не найден', robots: { index: false, follow: false } };
  // Канонический URL — всегда по slug (если он есть), даже если пришли по UUID
  const canonicalId = route.slug ?? id;

  // Точечный сниппет под запрос Search Console сильнее автохвоста.
  const search = routeSearchMeta(route.slug) ?? routeSearchMeta(canonicalId) ?? routeSearchMeta(id);
  // Хвост обязателен: маршрут к источнику часто носит имя самого места, и без
  // хвоста заголовки страницы маршрута и места совпадали (аудит 01.10).
  // С 21.11 первым пробуется хвост с фактами записи (Сыщик: «{name}: маршрут
  // 14 км, набор…»); не влез или фактов нет — прежние хвосты.
  const factsTail = routeTitleFactsTail({ ...route, elevationGainM: shownElevationGainM(route.elevationGainM) });
  // Разводка Ключевской и Вачкажца (владелец «добро» 11.12.2026): только
  // <title>; длина и набор Вачкажца — из записи маршрута.
  const split = routeSplitTitle(route.slug ?? canonicalId, { distanceKm: route.distanceKm, elevationGainM: shownElevationGainM(route.elevationGainM) });
  const title = split ?? search?.title ?? fitTitleRequired(route.title, factsTail ? [factsTail, ...ROUTE_TITLE_TAILS] : ROUTE_TITLE_TAILS);
  // Сниппет: сначала факты (км, набор, время, сложность, сезон, МЧС), потом
  // описание — пока помещается (lib/seo/place-meta, срез 02.10). Для места,
  // открытого по адресу маршрута, фактов маршрута нет — остаётся описание.
  const desc = search?.description ?? (routeDescription({
    title: route.title,
    zone: route.zone,
    distanceKm: route.distanceKm,
    distanceNote: route.distanceNote,
    durationHours: route.durationHours,
    durationDays: route.durationDays,
    elevationGainM: shownElevationGainM(route.elevationGainM),
    difficulty: route.difficulty,
    season: route.season,
    mchsRequired: route.mchsRequired,
    description: route.description,
    parkName: route.parkName,
    elevationMaxM: route.elevationMaxM,
  }) || `Туристический маршрут на Камчатке: ${route.title}. Категория: ${route.category}.`);

  // SEO keywords: города + типы активностей + регион
  const baseKeywords = [
    route.title,
    `${route.title} Камчатка`,
    route.category,
    `${route.category} Камчатка`,
    route.activityType,
    route.locationType,
  ];
  
  // Добавляем релевантные поисковые фразы по категориям
  const categoryKeywords = {
    'вулканы': ['вулканы Камчатки', 'восхождение на вулкан', 'активные вулканы'],
    'медведи': ['медведи Камчатки', 'сафари на медведей', 'наблюдение медведей'],
    'рыбалка': ['рыбалка Камчатка', 'форель Камчатки', 'рыба лосось'],
    'горячие источники': ['горячие источники', 'термальные источники', 'вулканические источники'],
    'вертолёты': ['вертолётные туры', 'полёты на вертолёте', 'авиатуры'],
    'море': ['морские туры', 'круизы', 'рыболовные туры'],
  };
  
  const additionalKeywords = categoryKeywords[route.category as keyof typeof categoryKeywords] ?? [];
  
  const keywords = [
    ...baseKeywords,
    ...additionalKeywords,
    'Камчатка',
    'туры Камчатки',
    'туристические маршруты',
    'путешествия',
  ].filter(Boolean) as string[];

  // Превью: фото маршрута → его настоящий снимок из хранилища → картинка
  // сайта. Без последней ссылка раскрывалась голым текстом: openGraph
  // страницы заменяет картинку layout целиком (аудит 01.10, 397 маршрутов).
  const images = route.photos?.length
    ? route.photos.slice(0, 1).map(url => ({ url: ogPhotoSrc(url), alt: route.title }))
    : route.hasRealPhoto
      ? [{ url: ogPhotoSrc(`/api/images/route/${route.id}`), alt: route.title }]
      : defaultOgImages();

  return {
    title: brandedTitle(title),
    description: desc,
    keywords,
    // Каннибализация (Сыщик, 20.11): маршрут, чью тему ведёт посадочная,
    // объявляет канонической её (lib/landings, LANDING_CANONICAL).
    alternates: { canonical: `https://vedarai.ru${LANDING_CANONICAL[`/routes/${canonicalId}`] ?? `/routes/${canonicalId}`}` },
    // Описание не подтверждается источниками (lib/seo/h1-templates, ROUTE_NOINDEX).
    ...(ROUTE_NOINDEX.has(canonicalId) ? { robots: { index: false, follow: true } } : {}),
    openGraph: {
      title,
      description: desc,
      url: `https://vedarai.ru/routes/${canonicalId}`,
      siteName: 'Ведар',
      locale: 'ru_RU',
      type: 'article',
      images,
    },
  };
}

export default async function RouteOrCategoryPage({ params }: Props) {
  const { id } = await params;

  // ── Category page ──────────────────────────────────────────
  if (CATEGORY_PAGES[id]) {
    const catMeta = CATEGORY_PAGES[id];
    const jsonLd = {
      '@context': 'https://schema.org',
      '@type': 'CollectionPage',
      name: catMeta.h1,
      description: catMeta.description,
      url: `https://vedarai.ru/routes/${id}`,
      breadcrumb: {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Главная', item: 'https://vedarai.ru' },
          { '@type': 'ListItem', position: 2, name: 'Маршруты', item: 'https://vedarai.ru/routes' },
          { '@type': 'ListItem', position: 3, name: catMeta.name, item: `https://vedarai.ru/routes/${id}` },
        ],
      },
    };
    return (
      <>
        <JsonLd data={jsonLd} />
        <CategoryPage category={id} />
      </>
    );
  }

  // ── Individual route page (id = UUID или slug) ─────────────
  if (!id) notFound();

  const route = await getRoute(decodeSlug(id));
  if (!route) {
    // Слитый маршрут уходит из витрины, а его адрес остаётся в выдаче — 308 на
    // выжившую запись, как у мест (#3566 п.1). Отказ базы — лог и 404, как было.
    let mergedTo: string | null = null;
    try {
      mergedTo = await resolveMergedRoute(decodeSlug(id));
    } catch (err) {
      const e = err as { code?: string; message?: string };
      console.error('[routes/[id]] проверка слияния маршрута не удалась', { id, sqlstate: e?.code, message: e?.message });
    }
    if (mergedTo) permanentRedirect(`/routes/${mergedTo}`);
    notFound();
  }

  // Двойник карточки места: место, открытое под адресом маршрута, или
  // маршрут с тем же slug, что у видимого места (скрейп «как добраться» носил
  // имена мест). 218 таких пар соперничали в выдаче с /places/{slug}, а по §9
  // точка — не маршрут. Решение владельца 29.09: 308 на карточку места.
  const twinOf = route.kind === 'place'
    ? (route.slug ?? route.id)
    : (route.slug ? await findPlaceTwin(route.slug) : null);
  if (twinOf) {
    permanentRedirect(`/places/${twinOf}`);
  }

  // Статья под адресом маршрута (kl-*) — 308 на /articles/{slug}: статья не
  // маршрут (§9–10), а двойник делит с ней выдачу.
  const articleTwin = route.slug ? await findArticleTwin(route.slug) : null;
  if (articleTwin) {
    permanentRedirect(`/articles/${articleTwin}`);
  }

  // Точки маршрута по порядку — для itinerary в JSON-LD: без ItemList с
  // position поисковики и AI-ответы не понимают, что маршрут — это
  // ПОСЛЕДОВАТЕЛЬНОСТЬ мест (SEO-аудит владельца 08.08). Ошибка БД не
  // роняет страницу — разметка просто выходит без itinerary.
  const waypoints = await getRouteWaypoints(route.id);

  // Пришли по UUID, а у объекта есть человекочитаемый slug → 301 на slug
  // (канонический ЧПУ-URL). Так поисковики индексируют один адрес, старые
  // UUID-ссылки продолжают работать через редирект.
  if (isUuid(id) && route.slug && route.slug !== id) {
    permanentRedirect(`/routes/${route.slug}`);
  }

  const cleanDesc = route.description
    ? stripTags(route.description).slice(0, 500)
    : undefined;

  // Enhanced JSON-LD для Алисы AI и поисковых систем
  const durationISO = route.durationDays
    ? route.durationDays < 1
      ? 'PT4H' // half day
      : `P${Math.ceil(route.durationDays)}D`
    : undefined;

  // Keywords для голосового поиска Алисы
  const routeKeywords = [
    route.title,
    `${route.title} Камчатка`,
    route.category,
    route.activityType,
    route.locationType,
    'туры Камчатки',
    'Камчатка',
  ].filter(Boolean).join(', ');

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'TouristTrip',
    '@id': `https://vedarai.ru/routes/${id}`,
    name: route.title,
    description: cleanDesc,
    url: `https://vedarai.ru/routes/${id}`,
    inLanguage: 'ru',
    touristType: route.activityType ?? route.category,
    keywords: routeKeywords,
    // Маршрут — это ПОСЛЕДОВАТЕЛЬНОСТЬ мест: itinerary с position — главное
    // поле TouristTrip для маршрута (без него поисковики и AI видят точку,
    // а не путь). Точки — из route_waypoints по порядку, с координатами.
    ...(waypoints.length > 0 ? {
      itinerary: {
        '@type': 'ItemList',
        numberOfItems: waypoints.length,
        itemListElement: waypoints.map((w, i) => ({
          '@type': 'ListItem',
          position: i + 1,
          item: {
            '@type': 'TouristAttraction',
            name: w.name,
            ...(w.lat != null && w.lng != null
              ? { geo: { '@type': 'GeoCoordinates', latitude: Number(w.lat), longitude: Number(w.lng) } }
              : {}),
          },
        })),
      },
    } : {}),
    // Speakable — для голосовых ответов Алисы AI
    speakable: {
      '@type': 'SpeakableSpecification',
      cssSelector: ['h1', '.route-description', 'article p:first-of-type', '[data-speakable]'],
    },
    // About — объект путешествия как туристическая достопримечательность
    about: {
      '@type': 'TouristAttraction',
      name: route.title,
      description: cleanDesc,
      address: {
        '@type': 'PostalAddress',
        addressRegion: 'Камчатский край',
        addressCountry: 'RU',
      },
    },
    // Multiple images for better indexing (up to 5)
    ...(route.photos?.length
      ? { image: route.photos.slice(0, 5).map(url => ({
          '@type': 'ImageObject',
          url,
          name: route.title,
        })) }
      : {}),
    // Duration in ISO 8601 format
    ...(durationISO ? { duration: durationISO } : {}),
    // Location details
    ...(route.lat != null && route.lng != null ? {
      geo: {
        '@type': 'GeoCoordinates',
        latitude: route.lat,
        longitude: route.lng,
        address: `${route.title}, Камчатский край, Россия`,
      },
      hasMap: `https://maps.yandex.ru/?ll=${route.lng},${route.lat}&z=12`,
      // Без geo (15.10, §0): точка «Камчатского края» 52.93 / 160.78 лежала
      // в Тихом океане, в 140 км от берега. У края нет одной точки — есть адрес.
      contentLocation: {
        '@type': 'Place',
        name: 'Камчатский край',
        address: {
          '@type': 'PostalAddress',
          addressRegion: 'Камчатский край',
          addressCountry: 'RU',
        },
      },
    } : {}),
    // Цена — не здесь: AggregateOffer из туров карточки собирается ниже,
    // когда туры прочитаны (lib/seo/route-offers, 17.11). Прежде здесь стояла
    // цена из записи маршрута: числа нет на странице, источник не записан.
    // accessibilityFeature не объявляется (25.12, §0): его выводили из
    // сложности, а сложность не говорит о доступности для людей с ОВЗ.
    // Best months for visiting (availability window)
    ...(route.bestMonths && route.bestMonths.length > 0 ? {
      seasonalEvent: route.bestMonths.map((m) => {
        const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
        const idx = typeof m === 'number' ? m - 1 : 0;
        return months[Math.max(0, Math.min(11, idx))];
      }).join(', '),
    } : {}),
    // provider не объявляется (15.10, §0): Ведар маршрут не проводит и не
    // обслуживает — его проводят операторы туров или человек сам.
  };

  const breadcrumbLd = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Главная', item: 'https://vedarai.ru' },
      { '@type': 'ListItem', position: 2, name: 'Маршруты', item: 'https://vedarai.ru/routes' },
      { '@type': 'ListItem', position: 3, name: route.title, item: `https://vedarai.ru/routes/${id}` },
    ],
  };

  // Карточка целиком — с сервера (SEO 10.10, аудит 29.09 Н1): статы,
  // опасности, подготовка, точки и туры в первом HTML, а не только сводка.
  // Сборка та же, что у /api/routes/[id]; просмотр здесь не считается —
  // его засчитывает запрос из браузера. Не собралась — карточка грузится из
  // браузера, как раньше, а причина в логе (§4.0).
  let initialRoute: RouteDetail | null = null;
  try {
    const detail = await loadRouteDetail(route.id, { explain: false, countView: false });
    // Через JSON — ровно та форма, что отдаёт API клиенту (даты строками).
    // Тип карточки клиент берёт из ответа API тем же доверием.
    if (detail.kind === 'found') initialRoute = JSON.parse(JSON.stringify(publicRouteDetail(detail.data))) as RouteDetail;
  } catch (err) {
    logQueryFailure('route_detail_ssr', err, route.id);
  }

  // Цена маршрута в разметке — из туров, которые карточка показывает (17.11).
  // Туры не прочитались — цены в разметке нет: «не знаем» не равно «от 0».
  const aggregateOffer = initialRoute ? routeAggregateOffer(initialRoute.offers ?? [], 'https://vedarai.ru') : null;
  const tripLd = aggregateOffer ? { ...jsonLd, offers: aggregateOffer } : jsonLd;

  // «Похожие маршруты» — с сервера, соседи по кольцу (lib/routes/related):
  // до 13.10 блок собирался в браузере, и карточки маршрутов в первом HTML
  // не ссылались друг на друга вовсе. Не собрались — блок спросит браузер,
  // а причина в логе (§4.0).
  let initialRelated: RelatedRoute[] | null = null;
  if (initialRoute) {
    try {
      initialRelated = await relatedRoutesFor({ id: route.id, activityType: initialRoute.activityType ?? null });
    } catch (err) {
      logQueryFailure('route_related_ssr', err, route.id);
    }
  }

  // Дата правки — узлом WebPage: у TouristTrip нет dateModified
  // (lib/seo/record-modified, аудит 20.11). Поля нет — узла нет.
  const pageLd = webPageModifiedJsonLd({
    url: `https://vedarai.ru/routes/${route.slug ?? id}`,
    name: route.title,
    dateModified: route.recordUpdatedAt,
    mainEntityId: `https://vedarai.ru/routes/${id}`,
  });

  return (
    <>
      <JsonLd data={tripLd} />
      {pageLd && <JsonLd data={pageLd} />}
      <JsonLd data={breadcrumbLd} />
      <RouteDetailClient
        recordUpdatedAt={route.recordUpdatedAt ? new Date(route.recordUpdatedAt).toISOString() : null}
        id={route.id}
        initialRoute={initialRoute}
        initialRelated={initialRelated}
        mapPackBaseUrl={process.env[MAP_PACK_BASE_URL_ENV] || null}
        closure={await closureWithNow(routeClosure(route.slug))}
        summary={{
          title: route.title,
          description: route.description ? stripTags(route.description).trim() || null : null,
          waypoints: waypoints.map((w) => ({ name: w.name, slug: w.slug })),
        }}
      >
        <LandingCrossLink path={`/routes/${route.slug ?? id}`} />
      </RouteDetailClient>
    </>
  );
}
