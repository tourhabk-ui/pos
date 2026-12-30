import type { Metadata } from 'next';
import PlacesPageClient, { PLACES_PAGE_LIMIT } from './_PlacesPageClient';
import {
  queryCatalogForPage,
  type CatalogItem,
  type CatalogResult,
} from '@/lib/routes/catalog-query';
import { defaultOgImages } from '@/lib/seo/og-image';
import { catalogCanonical, parsePage } from '@/lib/seo/catalog-paging';
import { catalogQueryRobotsMeta, hasCatalogQuery } from '@/lib/seo/catalog-query-robots';
import { clampPage } from '@/lib/routes/catalog-return';
import { withCardExcerpts } from '@/lib/routes/card-excerpt';
import { listActiveParks, type ParkLite } from '@/lib/parks/list';
import { listLiveCategories, type CategoryLink } from '@/lib/routes/live-categories';
import { jsonLdHtml } from '@/lib/seo/json-ld-html';
import { loadPlacesForItemList, placesItemListJsonLd } from '@/lib/seo/places-item-list';
import { ROUTE_FALLBACK_LIMIT } from '@/lib/search/place-route-fallback';
import { evaluateFacets } from '@/lib/search/facets';
import {
  buildPlacesFacetSpecs,
  matchPlaceSearch,
  parsePlacesFacetStateFromParams,
  placeTourCount,
} from '@/lib/search/places-facets';
import type { RouteItem } from '@/components/routes/RouteCard';

const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://vedarai.ru';
const ALL_PLACES_LIMIT = 500;

const BASE_METADATA: Metadata = {
  title: 'Места Камчатки — вулканы, источники, озёра, бухты',
  description:
    'Каталог природных мест Камчатки: вулканы, термальные источники, гейзеры, озёра, бухты и реки. Координаты, описания, безопасность и сезоны.',
  keywords: [
    'достопримечательности Камчатки',
    'вулканы Камчатки',
    'горячие источники Камчатки',
    'озёра Камчатки',
    'что посмотреть на Камчатке',
  ],
  alternates: { canonical: `${SITE}/places` },
  openGraph: {
    images: defaultOgImages(),
    title: 'Места Камчатки',
    description: 'Природные места Камчатки: вулканы, гейзеры, источники, озёра, бухты.',
    url: `${SITE}/places`,
    siteName: 'Ведар',
    locale: 'ru_RU',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Места Камчатки — вулканы, источники, озёра',
    description: 'Каталог природных мест Камчатки: вулканы, гейзеры, озёра, бухты и точки силы.',
  },
};

interface PageProps {
  // Next 15: searchParams — Promise, обязателен await.
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function first(v: string | string[] | undefined): string {
  return Array.isArray(v) ? (v[0] ?? '') : (v ?? '');
}

function toCompactPlace(item: CatalogItem): RouteItem {
  return {
    id: item.id,
    kind: 'place',
    urlSlug: item.urlSlug ?? null,
    imageUrl: item.imageUrl,
    photoCredit: item.photoCredit ?? null,
    photoAlt: item.photoAlt ?? null,
    hasRealImage: item.hasRealImage,
    category: item.category,
    locationType: item.locationType ?? null,
    zone: item.zone ?? null,
    onRoute: item.onRoute ?? null,
    accessInfo: item.accessInfo ?? null,
    title: item.title,
    description: item.description,
    lat: item.lat,
    lng: item.lng,
    placeTours: item.placeTours ?? null,
    tourCount: item.tourCount ?? null,
    minTourPrice: item.minTourPrice ?? null,
    difficulty: item.difficulty ?? null,
    durationDays: null,
    isOpen: item.isOpen ?? null,
    parkClosure: item.parkClosure ?? null,
  };
}

/**
 * Единое SEO-правило для /places: любой query-параметр, кроме одиночного ?page=N,
 * закрывается через catalogQueryRobotsMeta (noindex, follow) с canonical на /places.
 */
export async function generateMetadata({ searchParams }: PageProps): Promise<Metadata> {
  const sp = await searchParams;
  const page = parsePage(first(sp.page));
  const hasQuery = hasCatalogQuery(sp);
  const canonical = catalogCanonical(SITE, '/places', page, hasQuery);
  const robotsMeta = catalogQueryRobotsMeta(sp);
  if (hasQuery) {
    return { ...BASE_METADATA, alternates: { canonical }, ...robotsMeta };
  }
  if (page <= 1) return { ...BASE_METADATA, alternates: { canonical } };
  const title = `Места Камчатки — страница ${page}`;
  return {
    ...BASE_METADATA,
    title,
    alternates: { canonical },
    openGraph: { ...BASE_METADATA.openGraph, images: defaultOgImages(), title, url: canonical },
  };
}

/**
 * Раздел «Места» (/places) на едином движке фасетов (Фаза 2A).
 *
 * Сервер одним кэшированным запросом читает компактный список всех 386 мест:
 * первый SSR HTML сразу содержит 24 карточки с прямыми <a href="/places/...">
 * и пагинацией ?page=N, а клиент мгновенно (<1 мс) пересчитывает все фасеты
 * и живые счётчики без повторных запросов к БД.
 */
export default async function PlacesPage({ searchParams }: PageProps) {
  const sp = await searchParams;
  const initialState = parsePlacesFacetStateFromParams(sp, 'recommended');
  const requestedPage = parsePage(first(sp.page));
  const hasQuery = hasCatalogQuery(sp);

  const parksPromise = listActiveParks().catch((err: unknown): ParkLite[] | null => {
    console.error('[places] список парков не прочитан:', err instanceof Error ? err.message : String(err));
    return null;
  });

  const categoriesPromise = listLiveCategories().catch((err: unknown): CategoryLink[] | null => {
    console.error('[places] категории каталога не прочитаны:', err instanceof Error ? err.message : String(err));
    return null;
  });

  let catalog: CatalogResult | null = null;
  try {
    catalog = await queryCatalogForPage({
      kind: 'place',
      page: 1,
      limit: ALL_PLACES_LIMIT,
      sort: 'recommended',
    });
  } catch (err) {
    const e = err as { code?: string; message?: string };
    console.error('[places] каталог мест не прочитан', { sqlstate: e?.code, message: e?.message });
    catalog = null;
  }

  const allPlaces: RouteItem[] = catalog
    ? withCardExcerpts(catalog.items).map(toCompactPlace)
    : [];
  const totalPlaces = catalog?.meta.total ?? allPlaces.length;
  const withToursCount =
    catalog?.meta.withToursCount ??
    allPlaces.filter((it) => placeTourCount(it) > 0).length;

  const specs = buildPlacesFacetSpecs(allPlaces);
  const initialEval = evaluateFacets(allPlaces, specs, initialState, matchPlaceSearch);
  const filteredPages = Math.max(1, Math.ceil(initialEval.filtered.length / PLACES_PAGE_LIMIT));
  const page = clampPage(requestedPage, filteredPages);

  const q = initialState.search.trim();
  let routeFallback: CatalogResult['items'] = [];
  if (q && catalog && initialEval.filtered.length === 0) {
    try {
      routeFallback = (await queryCatalogForPage({ q, kind: 'route', page: 1, limit: ROUTE_FALLBACK_LIMIT, sort: 'recommended', exclude_articles: 'true' })).items;
    } catch (err) {
      console.error(
        '[places] маршруты по запросу не прочитаны:',
        err instanceof Error ? err.message : String(err),
      );
    }
  }

  // ItemList JSON-LD: на первой странице без фильтров — весь каталог мест по слагам;
  // на прочих — видимая порция.
  let itemListJsonLd: Record<string, unknown> | null = null;
  if (!hasQuery && page === 1 && allPlaces.length > 0) {
    try {
      itemListJsonLd = placesItemListJsonLd(await loadPlacesForItemList(), SITE);
    } catch (err) {
      console.error(
        '[places] список мест для разметки не прочитан:',
        err instanceof Error ? err.message : String(err),
      );
    }
  }
  if (!itemListJsonLd && initialEval.filtered.length > 0) {
    const start = (page - 1) * PLACES_PAGE_LIMIT;
    const slice = initialEval.filtered.slice(start, start + PLACES_PAGE_LIMIT);
    const els = slice.map((it, i) => ({
      '@type': 'ListItem',
      position: start + i + 1,
      name: it.title,
      url: `${SITE}/places/${it.urlSlug ?? it.id}`,
    }));
    itemListJsonLd = {
      '@context': 'https://schema.org',
      '@type': 'ItemList',
      '@id': `${SITE}/places#list`,
      name: 'Места Камчатки',
      url: `${SITE}/places`,
      numberOfItems: els.length,
      itemListElement: els,
    };
  }

  const breadcrumbJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Главная', item: SITE },
      { '@type': 'ListItem', position: 2, name: 'Места', item: `${SITE}/places` },
    ],
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLdHtml(breadcrumbJsonLd) }}
      />
      {itemListJsonLd && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: jsonLdHtml(itemListJsonLd) }}
        />
      )}
      {/* Без <Suspense>: пустая граница уводит весь список в конец ответа, и первым
          на экране появляется подвал (30.12, tests/unit/list-pages-not-streamed). */}
      <PlacesPageClient
        allPlaces={allPlaces}
        totalPlaces={totalPlaces}
        withToursCount={withToursCount}
        initialError={catalog === null}
        initialState={initialState}
        initialPage={page}
        initialRouteFallback={withCardExcerpts(routeFallback)}
        initialParks={await parksPromise}
        initialCategories={await categoriesPromise}
      />
    </>
  );
}
