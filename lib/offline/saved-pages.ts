/**
 * Что из открытого раньше откроется без связи (01.01.2027).
 *
 * Service worker хранит последние открытые карточки маршрутов, мест, туров и
 * планы поездок, но человек об этом не знал: без связи «Маршруты» и «Места»
 * вели на экран SOS, и найти сохранённое можно было только по точному адресу.
 * У AllTrails последние просмотренные тропы остаются под рукой без сети сами —
 * у нас они тоже оставались, не хватало списка.
 *
 * Список читается из самой памяти страниц, а не из журнала просмотров: в нём
 * ровно то, что откроется. Три исхода (§4.0): список, пусто, null — прочитать
 * память не удалось.
 */

export type SavedPageKind = 'route' | 'place' | 'tour' | 'trip';

export interface SavedPage {
  path: string;
  kind: SavedPageKind;
  title: string;
  /** Когда страница сохранена; null — дата не записана. */
  savedAt: Date | null;
}

export const SAVED_PAGE_KIND_LABEL: Record<SavedPageKind, string> = {
  route: 'Маршрут', place: 'Место', tour: 'Тур', trip: 'План поездки',
};

/** Сколько показываем: дальше список не просматривают, а чтение копий стоит времени. */
export const SAVED_PAGES_SHOWN = 12;

/** Род карточки по адресу; null — не карточка (раздел, форма, данные). */
export function savedPageKind(path: string): SavedPageKind | null {
  if (/^\/routes\/[^/]+$/.test(path)) return 'route';
  if (/^\/places\/[^/]+$/.test(path)) return 'place';
  if (/^\/catalog\/tours\/[^/]+$/.test(path)) return 'tour';
  if (/^\/trip\/[a-f0-9-]{36}$/i.test(path)) return 'trip';
  return null;
}

/** Имя из <title> без приписок для поиска; null — заголовка нет. */
export function savedPageTitle(html: string): string | null {
  const raw = /<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1];
  if (!raw) return null;
  const text = raw
    .replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  const name = text.split(' | ')[0]!
    .replace(/ — маршрут(?: на Камчатке)?$/, '')
    .replace(/: (?:туры|тур [\d,]+ (?:ч|дн).*)$/, '')
    .trim();
  return name || null;
}

type CacheReader = Pick<CacheStorage, 'keys' | 'open'>;

export async function loadSavedPages(
  storage: CacheReader | undefined = typeof caches === 'undefined' ? undefined : caches,
  limit: number = SAVED_PAGES_SHOWN,
): Promise<SavedPage[] | null> {
  if (!storage) return null;
  try {
    const found = new Map<string, { kind: SavedPageKind; response: Response; at: number }>();
    for (const name of await storage.keys()) {
      const cache = await storage.open(name);
      for (const request of await cache.keys()) {
        const url = new URL(request.url);
        const kind = url.search === '' ? savedPageKind(url.pathname) : null;
        if (!kind) continue;
        const response = await cache.match(request);
        if (!response || !/text\/html/.test(response.headers.get('content-type') ?? '')) continue;
        const at = Date.parse(response.headers.get('date') ?? '');
        const prev = found.get(url.pathname);
        const time = Number.isNaN(at) ? 0 : at;
        if (!prev || time > prev.at) found.set(url.pathname, { kind, response, at: time });
      }
    }
    const newest = [...found].sort((a, b) => b[1].at - a[1].at).slice(0, limit);
    return await Promise.all(newest.map(async ([path, p]) => ({
      path, kind: p.kind,
      title: savedPageTitle(await p.response.text()) ?? SAVED_PAGE_KIND_LABEL[p.kind],
      savedAt: p.at > 0 ? new Date(p.at) : null,
    })));
  } catch (err) {
    console.error('[offline] сохранённые страницы не прочитаны:', err instanceof Error ? err.message : err);
    return null;
  }
}
