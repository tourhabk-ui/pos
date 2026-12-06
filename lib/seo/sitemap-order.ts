import type { MetadataRoute } from 'next';

/**
 * Порядок записей для обходчиков, которые режут карту по лимиту (разбор
 * Firecrawl map 06.12: из лимита в 80 адресов карточки туров не попали — они
 * стояли за ~380 местами и ~370 маршрутами). Вперёд: главная, каталог, затем
 * все карточки туров; остальное — в прежнем порядке. Состав записей, lastmod,
 * приоритеты не меняются: переставляется только очередь. Поисковики читают
 * карту целиком, для них порядок ничего не значит.
 */
export function tourFirstOrder(entries: MetadataRoute.Sitemap, base: string): MetadataRoute.Sitemap {
  const tourPrefix = `${base}/catalog/tours/`;
  const home: MetadataRoute.Sitemap = [];
  const catalog: MetadataRoute.Sitemap = [];
  const tours: MetadataRoute.Sitemap = [];
  const rest: MetadataRoute.Sitemap = [];
  for (const e of entries) {
    if (e.url === base) home.push(e);
    else if (e.url === `${base}/catalog`) catalog.push(e);
    else if (e.url.startsWith(tourPrefix)) tours.push(e);
    else rest.push(e);
  }
  return [...home, ...catalog, ...tours, ...rest];
}
