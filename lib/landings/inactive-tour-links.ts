/**
 * Ссылки на туры в markdown посадочных — снимок в тексте, не витрина.
 * Живой блок туров уже фильтрует publicTourSql; этот фильтр не даёт в тексте
 * остаться адресу, которого нет в каталоге (сняли в кабинете оператора).
 *
 * База не ответила (rows === null) — текст не трогаем: лучше старая ссылка,
 * чем переписать живой тур наугад. Пустой каталог — все такие ссылки
 * уводим на запасной адрес.
 */
export const FISHING_TOURS_HUB = '/rybalka-na-kamchatke-tury';
export const FAMILY_TOURS_HUB = '/kamchatka-s-detmi';
export const CATALOG_HUB = '/catalog';

/** Запасной адрес для известных снятых туров; остальным — каталог. */
export const INACTIVE_TOUR_FALLBACKS: Readonly<Record<string, string>> = {
  'nedelnyj-rybolovnyj-tur-7-dnej': FISHING_TOURS_HUB,
  'osennyaya-rybalka-oktyabr-noyabr': FISHING_TOURS_HUB,
  'semejnyj-nedelnyj-tur': FAMILY_TOURS_HUB,
  'semejnyj-tur-vyhodnogo-dnya': FAMILY_TOURS_HUB,
};

/**
 * Ссылка на карточку тура в markdown или в списке источников:
 * /tours/slug, /catalog/tours/slug и абсолютный адрес vedarai.ru.
 * Хвост #якорь или ?query отбрасывается, когда адрес меняется.
 */
const TOUR_URL_RE =
  /(?:https:\/\/vedarai\.ru)?(\/catalog)?\/tours\/([a-z0-9-]+)(?:[?#][^\s)\]"']*)?/gi;

export function fallbackForInactiveTour(slug: string): string {
  return INACTIVE_TOUR_FALLBACKS[slug] ?? CATALOG_HUB;
}

export function rewriteInactiveTourLinks(
  text: string,
  liveSlugs: ReadonlySet<string> | null,
): string {
  if (liveSlugs === null || !text) return text;
  return text.replace(TOUR_URL_RE, (all, _catalog: string | undefined, slug: string) => {
    if (liveSlugs.has(slug)) return all;
    return fallbackForInactiveTour(slug);
  });
}

export function landingWithActiveTourLinks<T extends { before: string; after: string }>(
  landing: T,
  rows: ReadonlyArray<{ slug?: string | null }> | null,
): T {
  if (rows === null) return landing;
  const live = new Set(rows.map((r) => r.slug).filter((s): s is string => Boolean(s)));
  const before = rewriteInactiveTourLinks(landing.before, live);
  const after = rewriteInactiveTourLinks(landing.after, live);
  if (before === landing.before && after === landing.after) return landing;
  return { ...landing, before, after };
}
