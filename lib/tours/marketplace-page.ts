/**
 * Серверные хелперы страницы каталога туров (/catalog; /marketplace с 01.10 —
 * редирект в next.config, страницы нет): разбор deep-link параметров в фильтры
 * data-слоя и сборка ItemList JSON-LD из тех же данных, что идут в видимый
 * HTML (раньше JSON-LD собирался отдельным запросом, а видимый HTML был пуст).
 */

import { PRICE_RANGES } from '@/lib/tours/marketplace-constants';
import type { MarketplaceToursFilters, MarketplaceTourRow } from '@/lib/search';
import { tourPath } from '@/lib/tours/tour-url';
import { absolutePhotoUrls } from '@/lib/notifications/photo-urls';

/** Сколько туров каталог отдаёт в первом HTML — потолок `limit` роута туров. */
export const CATALOG_FIRST_PAGE = 100;

const SORT_VALUES = ['recommended', 'price_asc', 'price_desc', 'recent'] as const;
const DIFFICULTY_VALUES = ['easy', 'medium', 'hard'] as const;
const DURATION_VALUES = ['day', 'half_day', 'multi_day'] as const;

function first(v: string | string[] | undefined): string {
  return Array.isArray(v) ? (v[0] ?? '') : (v ?? '');
}

export interface ParsedMarketplaceParams {
  filters: MarketplaceToursFilters;
  /** Ключ состояния клиента — гидрация без даблфетча (см. MarketplaceClient). */
  initialKey: string;
}

export function parseMarketplaceSearchParams(
  sp: Record<string, string | string[] | undefined>
): ParsedMarketplaceParams {
  const search = first(sp.search).slice(0, 200);
  const activityType = first(sp.activity_type).slice(0, 60);
  const sortRaw = first(sp.sort);
  const sort = (SORT_VALUES as readonly string[]).includes(sortRaw)
    ? (sortRaw as MarketplaceToursFilters['sort'])
    : 'recommended';
  const difficultyRaw = first(sp.difficulty);
  const difficulty = (DIFFICULTY_VALUES as readonly string[]).includes(difficultyRaw)
    ? (difficultyRaw as 'easy' | 'medium' | 'hard')
    : undefined;
  const durationRaw = first(sp.duration_type);
  const durationType = (DURATION_VALUES as readonly string[]).includes(durationRaw)
    ? (durationRaw as 'day' | 'half_day' | 'multi_day')
    : undefined;
  const priceRaw = first(sp.price);
  const priceRange = PRICE_RANGES.find(r => r.value === priceRaw && r.value !== '');

  return {
    filters: {
      ...(search ? { search } : {}),
      ...(activityType ? { activity_type: activityType } : {}),
      sort,
      ...(difficulty ? { difficulty } : {}),
      ...(durationType ? { duration_type: durationType } : {}),
      ...(priceRange?.min != null ? { price_min: priceRange.min } : {}),
      ...(priceRange?.max != null ? { price_max: priceRange.max } : {}),
      // Сервер отдаёт в HTML весь каталог до потолка роута (100), а не первые
      // 50 (08.11): остальные подгружались кнопкой «Показать ещё», которую
      // робот поисковика не нажимает, — 25 туров из 75 не имели ни одной
      // ссылки из каталога. Кнопка остаётся для каталога больше потолка.
      // С #3989 полными карточками рисуются первые 24 (CATALOG_FULL_CARDS),
      // остальные туры этой страницы стоят под ними видимым списком ссылок.
      limit: CATALOG_FIRST_PAGE,
      offset: 0,
    },
    initialKey: JSON.stringify({
      search,
      activityFilter: activityType,
      sort,
      difficulty: difficulty ?? '',
      priceRange: priceRange?.value ?? '',
      durationType: durationType ?? '',
    }),
  };
}

export function buildToursItemListJsonLd(
  tours: MarketplaceTourRow[],
  site: string,
  basePath: '/catalog' | '/marketplace',
  /**
   * Страница пагинации (/catalog?page=N, 13.12): `tours` — туры именно этой
   * страницы, `offset` — сколько туров стоит перед ней, чтобы позиции шли
   * сквозным счётом, а `url` называл адрес самой страницы.
   */
  paging?: { offset: number; page: number }
): object | null {
  if (tours.length === 0) return null;
  const offset = paging?.offset ?? 0;
  const pageUrl = paging && paging.page > 1 ? `${site}${basePath}?page=${paging.page}` : `${site}${basePath}`;
  return {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name: 'Реальные туры по Камчатке',
    description: 'Каталог туров по Камчатке от туроператоров',
    url: pageUrl,
    numberOfItems: tours.length,
    itemListElement: tours.map((t, i) => ({
      '@type': 'ListItem',
      position: offset + i + 1,
      // name и абсолютный url — на самом ListItem (Rich Results / сверка Сыщика 22.11).
      name: t.title,
      url: `${site}${tourPath(t)}`,
      item: {
        '@type': 'TouristTrip',
        // Адрес по имени (ЧПУ), как у sitemap и канонического адреса карточки:
        // число уводит 308, и разметка называла бы поисковику не тот адрес,
        // что страница считает своим (сверка 10.10).
        '@id': `${site}${tourPath(t)}`,
        name: t.title,
        description: t.description?.slice(0, 160) ?? undefined,
        // Картинка — абсолютным адресом: schema.org image — URL, а относительный
        // путь из базы («/images/…») поисковик не разрешит (аудит 29.09, Н14).
        ...(t.tour_image ? { image: absolutePhotoUrls([t.tour_image], site)[0] } : {}),
        provider: {
          '@type': 'TouristInformationCenter',
          name: t.operator_name,
        },
        offers: {
          '@type': 'Offer',
          price: parseFloat(String(t.base_price)),
          priceCurrency: 'RUB',
          // availability не объявляется: даты здесь не считались (аудит 01.10);
          // честный ответ — на карточке тура (lib/tours/open-dates).
          url: `${site}${tourPath(t)}`,
        },
      },
    })),
  };
}
