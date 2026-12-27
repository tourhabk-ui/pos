/**
 * Каталог маршрутов с фильтром «Кто и как едет» (#4592).
 *
 * Список /routes листается в SQL (LIMIT/OFFSET), а правила «Сам, без тура»,
 * «С детьми» и «Как добраться» — текстовые, как у /places. Поэтому для
 * маршрутов берётся вся выдача с остальными фильтрами (их 359), отбор и
 * страницы считаются здесь. Для мест ответ прежний.
 *
 * Счётчики блока считаются по выдаче с остальными фильтрами, до отбора
 * «Кто и как едет».
 */
import {
  queryCatalog,
  queryCatalogForPage,
  type CatalogFilters,
  type CatalogResult,
} from '@/lib/routes/catalog-query';
import {
  routeMatchesParty,
  routePartyActive,
  routePartyCounts,
  type RoutePartyCounts,
  type RoutePartyFilter,
} from '@/lib/search/routes-party';

const ALL_ROUTES_LIMIT = 2000;

export type RoutePartyCatalogResult = CatalogResult & { meta: CatalogResult['meta'] & { party?: RoutePartyCounts } };

export async function queryCatalogWithRouteParty(
  filters: CatalogFilters,
  party: RoutePartyFilter,
  opts: { cached?: boolean } = {},
): Promise<RoutePartyCatalogResult> {
  const run = opts.cached ? queryCatalogForPage : queryCatalog;
  if (filters.kind !== 'route') return run(filters);

  const all = await run({ ...filters, page: 1, limit: ALL_ROUTES_LIMIT });
  const partyCounts = routePartyCounts(all.items);
  const filtered = routePartyActive(party)
    ? all.items.filter((it) => routeMatchesParty(it, party))
    : all.items;
  const start = (filters.page - 1) * filters.limit;
  const items = filtered.slice(start, start + filters.limit);
  const total = filtered.length;
  const withToursCount = routePartyActive(party)
    ? filtered.filter((it) => (it.tourCount ?? 0) > 0).length
    : all.meta.withToursCount;
  return {
    items,
    meta: {
      ...all.meta,
      total,
      page: filters.page,
      limit: filters.limit,
      pages: Math.max(1, Math.ceil(total / filters.limit)),
      withToursCount,
      party: partyCounts,
    },
  };
}
