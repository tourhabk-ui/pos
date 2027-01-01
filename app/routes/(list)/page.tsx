/**
 * Список лежит в группе `(list)` вместе со своим `loading.tsx` намеренно.
 * Файл загрузки раздела оборачивает и ВЛОЖЕННЫЕ адреса: пока он стоял в
 * корне раздела, карточка под ним отдавала скелет со статусом 200 раньше, чем
 * успевала сказать «не найдено» или «переехало», — 404 и 308 карточек
 * становились soft-404 и meta-refresh (аудит SEO 29.09, Н2). Группа не
 * меняет адрес, а скелет списка остаётся мгновенным (navigation-loading).
 */
import type { Metadata } from 'next';
import RoutesPageClient from '../_RoutesPageClient';
import { type CatalogFilters } from '@/lib/routes/catalog-query';
import { queryCatalogWithRouteParty, type RoutePartyCatalogResult } from '@/lib/search/routes-party-query';
import { parseRoutePartyFilter } from '@/lib/search/routes-party';
import { findToursForQueryCounted } from '@/lib/search/tour-query-match';
import { ToursForQuery, type ToursForQueryState } from '@/components/search/ToursForQuery';
import { JsonLd } from '@/components/seo/JsonLd';
import { topicOgImages, topicPageJsonLd } from '@/lib/seo/og-image';
import { parsePage, routesListIndexing } from '@/lib/seo/catalog-paging';
import { clampPage } from '@/lib/routes/catalog-return';
import { withCardExcerpts } from '@/lib/routes/card-excerpt';
import { listActiveParks, type ParkLite } from '@/lib/parks/list';
import { loadAccessNow } from '@/lib/safety/access-now-load';
import { ROUTES_VOLCANO_NOW } from '@/lib/seo/routes-volcano-lead';
import { listLiveCategories, type CategoryLink } from '@/lib/routes/live-categories';
import { jsonLdHtml } from '@/lib/seo/json-ld-html';
import { catalogHref } from '@/lib/routes/url-slug';

const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://vedarai.ru';
const LIMIT = 24;
/** Порядок, который клиент пишет в адрес (`?sort=`); неизвестное — «Рекомендуемые». */
const SORTS = ['recommended', 'with_tours', 'title', 'recent', 'length_asc', 'length_desc', 'difficulty_asc', 'difficulty_desc'] as const;
type ListSort = (typeof SORTS)[number];
/** Сколько туров показать над выдачей мест: три ряда на десктопе. */
const TOURS_LIMIT = 9;

// С #1780 адрес открывает МАРШРУТЫ, а заголовок остался от мест: title и
// описание совпадали с /places дословно — две страницы соперничали за один
// запрос, и ни одна не отвечала «маршруты» (аудит SEO 29.09, вечер).
// Сторож: tests/unit/seo-audit-2909-evening.test.ts.
// GSC 18–20.11: «лучшие маршруты к вулканам» — 38 показов в топ-10, 0 кликов.
// Вулканы — первыми в title; в описании — что есть в карточках, без рейтинга «лучшие».
// 30.11 (план 6 запросов): «лучше» — только с критерием «новичку» (лид страницы).
const BASE_METADATA: Metadata = {
  title: 'Маршруты к вулканам Камчатки — длина и сложность',
  description:
    'Маршруты к вулканам Камчатки: сравните длину и сложность в каталоге. Для первого вулкана обычно выбирают Авачинский или Горелый, сезон — июль–сентябрь.',
  keywords: [
    'маршруты по Камчатке',
    'треккинг Камчатка',
    'восхождение на вулкан Камчатка',
    'походы по Камчатке',
    'что посмотреть на Камчатке',
  ],
  alternates: { canonical: `${SITE}/routes` },
  openGraph: {
    images: topicOgImages('routes'),
    title: 'Маршруты к вулканам Камчатки — длина и сложность',
    description:
      'Маршруты к вулканам Камчатки: сравните длину и сложность в каталоге. Для первого вулкана обычно выбирают Авачинский или Горелый, сезон — июль–сентябрь.',
    url: `${SITE}/routes`,
    siteName: 'Ведар',
    locale: 'ru_RU',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Маршруты к вулканам Камчатки — длина и сложность',
    description:
      'Маршруты к вулканам Камчатки: сравните длину и сложность в каталоге. Для первого вулкана обычно выбирают Авачинский или Горелый, сезон — июль–сентябрь.',
    images: topicOgImages('routes').map((i) => i.url),
  },
};

interface PageProps {
  // Next 15: searchParams — Promise, обязателен await.
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function first(v: string | string[] | undefined): string {
  return Array.isArray(v) ? (v[0] ?? '') : (v ?? '');
}

/**
 * Голый /routes индексируется. Фильтры, вкладка мест и ?page= — noindex,follow
 * и canonical на раздел (lib/seo/catalog-paging, routesListIndexing). Фильтры
 * и пагинация на странице работают как раньше, видимый текст не менялся.
 */
export async function generateMetadata({ searchParams }: PageProps): Promise<Metadata> {
  const sp = await searchParams;
  const pageParam = first(sp.page);
  const page = parsePage(pageParam);
  const isPlaces = first(sp.kind) === 'place';
  const hasFilters = ['q', 'activity_type', 'location_type', 'difficulty', 'price', 'radius', 'sort', 'has_tours', 'self_guided', 'kids', 'access'].some(k => first(sp[k]) !== '');
  const { canonical, robots } = routesListIndexing(SITE, {
    page,
    hasPageParam: pageParam !== '',
    hasFilters,
    isPlacesTab: isPlaces,
  });
  return {
    ...BASE_METADATA,
    alternates: { canonical },
    robots,
    openGraph: { ...BASE_METADATA.openGraph, images: topicOgImages('routes'), url: canonical },
  };
}

/**
 * SSR первого рендера (шаг 3 аудита 11.07): до этого листинг рендерился
 * только клиентским fetch — Google видел пустой каркас (diag: «Авачинск» 0
 * вхождений в первом HTML при 541 месте в БД). Сервер применяет к первому
 * рендеру те же deep-link-параметры, что читает клиент (kind/q/location_type/
 * activity_type/page), данные кэшируются на 600с в queryCatalogForPage.
 */
export default async function RoutesPage({ searchParams }: PageProps) {
  const sp = await searchParams;

  // По умолчанию — маршруты: адрес говорит /routes, а открывалась вкладка
  // «Места» (#1780). Места — явным ?kind=place (так на них и ссылаются).
  const kindRaw = first(sp.kind);
  const kind: 'place' | 'route' = kindRaw === 'place' ? 'place' : 'route';
  const q = first(sp.q).slice(0, 200);
  const activityType = kind === 'route' ? first(sp.activity_type).slice(0, 60) : '';
  const locationType = kind === 'place' ? first(sp.location_type).slice(0, 60) : '';
  const difficultyRaw = first(sp.difficulty);
  // Сложность живёт в URL с тех пор, как на главной появились чипы подбора
  // («Первый раз» → difficulty=easy). Клиент её и раньше писал в адрес, но
  // ни он, ни сервер не читали обратно — ссылка выглядела рабочей и не была.
  const difficulty: '' | 'easy' | 'medium' | 'hard' =
    difficultyRaw === 'easy' || difficultyRaw === 'medium' || difficultyRaw === 'hard' ? difficultyRaw : '';
  const hasTours = first(sp.has_tours) === '1' || first(sp.has_tours) === 'true';
  const requestedPage = parsePage(first(sp.page));
  let page = requestedPage;
  // Порядок живёт в адресе (клиент читает и пишет `?sort=`): сервер рисует тот
  // же порядок, что выберет клиент, — без лишнего запроса при входе по ссылке.
  // Цена в адресе по-прежнему не живёт; цены в сортировке больше нет (13.12).
  const sortRaw = first(sp.sort);
  const requestedSort: ListSort = (SORTS as readonly string[]).includes(sortRaw) ? (sortRaw as ListSort) : 'recommended';
  // Вкладка «Места»: «по длине» и «по сложности» — только для маршрутов, выбор
  // их местам не показывает; такой порядок из адреса — «Рекомендуемые», тот же,
  // что выберет клиент (Bugbot 13.12).
  const ROUTES_ONLY_SORTS: readonly ListSort[] = ['length_asc', 'length_desc', 'difficulty_asc', 'difficulty_desc'];
  const sort: ListSort = kind === 'place' && ROUTES_ONLY_SORTS.includes(requestedSort) ? 'recommended' : requestedSort;

  // Зеркало initial-состояния клиента.
  const filters: CatalogFilters = {
    ...(q ? { q } : {}),
    kind,
    ...(activityType ? { activity_type: activityType } : {}),
    ...(locationType ? { location_type: locationType } : {}),
    ...(difficulty ? { difficulty } : {}),
    ...(hasTours ? { has_tours: '1' as const } : {}),
    page,
    limit: LIMIT,
    sort,
    // Статьи-посёлки «Камчатского лексикона» без цифр маршрута в списке
    // маршрутов не показываются (lib/routes/catalog-query: excludeArticleTwinsSql).
    ...(kind === 'route' ? { exclude_articles: 'true' as const } : {}),
  };

  /*
   * Туры по запросу (аудит П7, решение владельца 24.09 №9). Поиск героя
   * главной на обоих деревьях ведёт сюда, а выдача ниже знает только места и
   * маршруты — «рыбалка» при семи рыболовных турах в продаже отвечала
   * «Ничего не найдено». Поиск остаётся здесь (места нужны), а туры по тому
   * же q спрашиваются у движка ПОИСК и встают над выдачей. Своего SQL по
   * турам на странице нет. Отказ — состояние `unavailable`, а не пустой
   * список: «туров нет» и «туры не искались» — разные ответы (§4.0).
   */
  const toursPromise: Promise<ToursForQueryState | null> = q.trim()
    ? findToursForQueryCounted(q, TOURS_LIMIT).then(
        ({ tours, total }): ToursForQueryState => ({
          status: 'ok',
          total,
          tours: tours.map(t => ({
            id: t.id,
            slug: t.slug,
            title: t.title,
            operator_name: t.operator_name,
            operator_slug: t.operator_slug,
            operator_public: t.operator_public,
            activity_type: t.activity_type,
            base_price: t.base_price,
          })),
        }),
        (err: unknown): ToursForQueryState => {
          console.error('[routes] туры по запросу не найдены из-за отказа:', err instanceof Error ? err.message : String(err));
          return { status: 'unavailable' };
        },
      )
    : Promise.resolve(null);

  // Парки — ссылками в первом HTML: полоса собиралась в браузере, и шесть
  // карточек парков не были достижимы обходом ни с одной страницы (аудит 01.10).
  const parksPromise = listActiveParks().catch((err: unknown): ParkLite[] | null => {
    console.error('[routes] список парков не прочитан:', err instanceof Error ? err.message : String(err));
    return null;
  });

  // Живые категории — ссылками в первом HTML: снаружи на них не вёл никто.
  const categoriesPromise = listLiveCategories().catch((err: unknown): CategoryLink[] | null => {
    console.error('[routes] категории каталога не прочитаны:', err instanceof Error ? err.message : String(err));
    return null;
  });

  // Обстановка у вулканов — и на вкладке «Места»: переключатель вкладок страницу
  // заново не просит. Отказ базы загрузчик пишет в лог сам и отдаёт пустоту.
  const volcanoNowPromise = loadAccessNow(ROUTES_VOLCANO_NOW.map((v) => v.slug));

  const party = parseRoutePartyFilter(sp);
  let initial: RoutePartyCatalogResult | null = null;
  try {
    initial = await queryCatalogWithRouteParty(filters, party, { cached: true });
    // Страницы с таким номером нет (выдача стала короче, пока карточка была
    // открыта) — последняя существующая, не первая и не пустая (01.10).
    const last = clampPage(requestedPage, initial.meta.pages);
    if (last !== requestedPage) {
      page = last;
      initial = await queryCatalogWithRouteParty({ ...filters, page }, party, { cached: true });
    }
  } catch (err) {
    // Честно отдаём клиенту флаг ошибки — он покажет состояние и даст повторить.
    // Отказ не глушится: имя и SQLSTATE — в лог (§4.0).
    const e = err as { code?: string; message?: string };
    console.error('[routes] каталог маршрутов не прочитан', { sqlstate: e?.code, message: e?.message });
    initial = null;
  }
  const toursState = await toursPromise;
  const parks = await parksPromise;
  const categories = await categoriesPromise;
  const volcanoNow = Object.fromEntries([...(await volcanoNowPromise)].map(([slug, a]) => [slug, a.own]));

  const initialKey = JSON.stringify({
    kind,
    q,
    activityType,
    locationType,
    page,
    sort,
    difficulty,
    priceRange: '',
    radius: '',
    hasTours,
    selfGuided: party.selfGuided,
    kids: party.kids,
    access: party.access.join(','),
  });

  const itemListJsonLd = initial && initial.items.length > 0
    ? {
        '@context': 'https://schema.org',
        '@type': 'ItemList',
        itemListElement: initial.items.map((it, i) => ({
          '@type': 'ListItem',
          position: (page - 1) * LIMIT + i + 1,
          name: it.title,
          // Адрес — ЧПУ карточки, как у /places (lib/routes/url-slug): по id
          // карточка отвечает 308, и Google брал UUID-копию главной вместо ЧПУ
          // из sitemap (GSC 01.12: /places/kurilskoe-ozero, visitkamchatka-kuril-lake).
          url: `${SITE}${catalogHref(it, '/routes')}`,
        })),
      }
    : null;

  return (
    <>
      {itemListJsonLd && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: jsonLdHtml(itemListJsonLd) }}
        />
      )}
      {kind === 'route' && page === 1 && !q && !activityType && !difficulty && !hasTours && (
        <JsonLd data={topicPageJsonLd('routes', {
          url: `${SITE}/routes`,
          name: 'Маршруты к вулканам Камчатки — длина и сложность',
        })} />
      )}
      {/* Без <Suspense>: пустая граница уводит весь список в конец ответа, и первым
          на экране появляется подвал (30.12, tests/unit/list-pages-not-streamed). */}
      <RoutesPageClient
        initialItems={withCardExcerpts(initial?.items ?? [])}
        initialMeta={initial ? { total: initial.meta.total, pages: initial.meta.pages, withToursCount: initial.meta.withToursCount, party: initial.meta.party } : { total: 0, pages: 1, withToursCount: 0 }}
        initialError={initial === null}
        initialKey={initialKey}
        initialPage={page}
        initialParty={party}
        initialParks={parks}
        initialCategories={categories}
        volcanoNow={volcanoNow}
        toursSlot={toursState ? <ToursForQuery q={q} state={toursState} collapsed={kind === 'place' && first(sp.radius) === '' && (initial?.items?.length ?? 0) > 0} /> : null}
      />
    </>
  );
}
