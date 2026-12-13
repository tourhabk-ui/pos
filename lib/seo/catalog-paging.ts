/**
 * Пагинация каталога мест и маршрутов для поисковика (аудит vedarai.ru 01.10).
 *
 * Обход сайта по ссылкам дошёл до 826 страниц из 904 при глубине 10: страницы
 * каталога связывала только цепочка «назад / вперёд», и маршрут с 17-й
 * страницы лежал в восемнадцати переходах от главной. А `canonical` у
 * `/routes?page=2` указывал на первую страницу — поисковик выбрасывал
 * вторую и дальше как дубль, и вместе с ней ссылки на её карточки.
 *
 * Отсюда два правила:
 * - номера страниц ссылками — все, пока их не больше `ALL_PAGES_MAX`, иначе
 *   окно вокруг текущей с первой и последней;
 * - у чистой пагинации свой canonical; с фильтром или поиском — на раздел.
 *
 * С 02.12 список /routes с фильтрами и ?page= закрыт от индекса
 * (`routesListIndexing`: noindex,follow, canonical на раздел). Ссылки
 * пагинации и фильтры на странице работают как раньше. Правило
 * `catalogCanonical` для /places не менялось.
 */

/** До скольких страниц показываем номера всех: каталог сейчас 16–17 страниц. */
export const ALL_PAGES_MAX = 20;

export type PageSlot = number | 'gap';

/** Номера страниц для ссылок пагинации. */
export function pageSlots(page: number, pages: number, allMax = ALL_PAGES_MAX): PageSlot[] {
  if (pages <= 1) return [];
  if (pages <= allMax) return Array.from({ length: pages }, (_, i) => i + 1);
  const set = new Set<number>([1, pages]);
  for (let p = page - 2; p <= page + 2; p++) if (p >= 1 && p <= pages) set.add(p);
  const sorted = [...set].sort((a, b) => a - b);
  const out: PageSlot[] = [];
  sorted.forEach((p, i) => {
    if (i > 0 && p - sorted[i - 1] > 1) out.push('gap');
    out.push(p);
  });
  return out;
}

/**
 * Номера страниц для ОДНОЙ строки пагинации (13.12, «< 1 2 3 … 16 >»): сетка
 * из 16–17 номеров занимала три-четыре строки. До пяти страниц — все номера;
 * дальше — не больше пяти слотов вместе с «…», чтобы строка с двумя стрелками
 * по 44 px помещалась на экране 320 px без переноса:
 *   начало  — 1 2 3 … N
 *   середина — 1 … P … N
 *   конец   — 1 … N-2 N-1 N
 * Соседние страницы доступны стрелками «назад»/«вперёд».
 */
export function compactPageSlots(page: number, pages: number): PageSlot[] {
  if (pages <= 1) return [];
  if (pages <= 5) return Array.from({ length: pages }, (_, i) => i + 1);
  const p = Math.min(Math.max(1, Math.trunc(page) || 1), pages);
  if (p <= 3) return [1, 2, 3, 'gap', pages];
  if (p >= pages - 2) return [1, 'gap', pages - 2, pages - 1, pages];
  return [1, 'gap', p, 'gap', pages];
}

/**
 * Номера для УЗКОГО экрана (Bugbot 13.12): на 320 px с полями px-4 строке
 * остаётся 288 px. Две стрелки и пять номеров по 44 px — уже 308 px, и
 * каталог из 2–5 страниц, где compactPageSlots показывает все номера,
 * вылезал за край; «1 2 3 … N» с четырьмя номерами — 284 px без зазоров.
 * Поэтому здесь не больше ТРЁХ номеров:
 *   до 3 страниц — все;
 *   начало — 1 2 … N, конец — 1 … N-1 N, середина — 1 … P … N.
 * Соседние страницы доступны стрелками.
 */
export function narrowPageSlots(page: number, pages: number): PageSlot[] {
  if (pages <= 1) return [];
  if (pages <= 3) return Array.from({ length: pages }, (_, i) => i + 1);
  const p = Math.min(Math.max(1, Math.trunc(page) || 1), pages);
  if (p <= 2) return [1, 2, 'gap', pages];
  if (p >= pages - 1) return [1, 'gap', pages - 1, pages];
  return [1, 'gap', p, 'gap', pages];
}

/**
 * Компактная пагинация /places в ОДНУ строку (слово владельца 13.12 через
 * Эскиза: «< 1 2 3 … 17 >» вместо четырёх рядов номеров).
 *
 * Номера бывают двух родов видимости:
 *  - `always` — показаны на любом экране: первая и последняя страницы,
 *    текущая и пара «краёв» (1 2 3 … N / 1 … N-2 N-1 N);
 *  - `wide` — соседи текущей страницы и номер между «…» и краем; прячутся
 *    на узком телефоне, где в 328 px не помещается больше семи кнопок по
 *    44 px. Соседей на телефоне заменяют стрелки «назад / вперёд».
 * Многоточие тоже двух родов: `wide` — между номерами широкой строки,
 * `narrow` — его место на узком экране, когда соседи скрыты. Ровно один из
 * двух вариантов виден на экране, поэтому «…» всегда стоит там, где на самом
 * деле пропущены страницы.
 * Каталог из пяти страниц и короче показывает все номера на любом экране.
 */
export type CompactPageItem =
  | { kind: 'page'; n: number; show: 'always' | 'wide' }
  | { kind: 'gap'; show: 'wide' | 'narrow' };

function edgeWindow(page: number, pages: number, radius: number): Set<number> {
  const s = new Set<number>([1, pages]);
  for (let p = page - radius; p <= page + radius; p++) if (p >= 1 && p <= pages) s.add(p);
  if (page <= 3) for (let p = 1; p <= Math.min(3, pages); p++) s.add(p);
  if (page >= pages - 2) for (let p = Math.max(1, pages - 2); p <= pages; p++) s.add(p);
  return s;
}

export function compactPageItems(page: number, pages: number): CompactPageItem[] {
  if (!Number.isInteger(pages) || pages <= 1) return [];
  const cur = Math.min(Math.max(1, Math.trunc(page) || 1), pages);
  if (pages <= 5) return Array.from({ length: pages }, (_, i) => ({ kind: 'page' as const, n: i + 1, show: 'always' as const }));

  const narrow = edgeWindow(cur, pages, 0);
  const wide = edgeWindow(cur, pages, 1);
  // Пропуск ровно в одну страницу многоточием не закрываем: номер короче.
  const w = [...wide].sort((a, b) => a - b);
  for (let i = 1; i < w.length; i++) if (w[i] - w[i - 1] === 2) wide.add(w[i] - 1);
  const wideSorted = [...wide].sort((a, b) => a - b);
  const narrowSorted = [...narrow].sort((a, b) => a - b);

  const out: CompactPageItem[] = [];
  wideSorted.forEach((n, i) => {
    if (i > 0 && n - wideSorted[i - 1] > 1) out.push({ kind: 'gap', show: 'wide' });
    out.push({ kind: 'page', n, show: narrow.has(n) ? 'always' : 'wide' });
    if (narrow.has(n)) {
      const next = narrowSorted.find((m) => m > n);
      if (next !== undefined && next - n > 1) out.push({ kind: 'gap', show: 'narrow' });
    }
  });
  return out;
}

/** Номер страницы из `?page=`; мусор и ноль — первая. */
export function parsePage(raw: string): number {
  const n = parseInt(raw || '1', 10);
  return Number.isFinite(n) && n >= 1 ? n : 1;
}

/**
 * Canonical страницы каталога. `base` — раздел (`/routes`, `/places`).
 * Только номер страницы — свой адрес; любой фильтр или поиск — раздел целиком:
 * отфильтрованные выдачи не самостоятельные страницы, а виды той же.
 */
export function catalogCanonical(site: string, base: string, page: number, hasFilters: boolean): string {
  if (hasFilters || page <= 1) return `${site}${base}`;
  return `${site}${base}?page=${page}`;
}

/**
 * Индексация списка /routes (GSC 18.11–01.12: запрос «лучшие маршруты к
 * вулканам» дробился между /routes, ?page=2 и фильтрами).
 *
 * Голый /routes остаётся index,follow. Любой фильтр, вкладка ?kind=place
 * или параметр ?page= — noindex,follow и canonical на раздел (/routes или
 * /places). Follow оставляем, чтобы ссылки на карточки маршрутов не
 * выпадали из обхода (забота аудита 01.10). Canonical на раздел — потому
 * что одних каноникалов на фильтрах в GSC не хватило: варианты всё равно
 * попадали в выдачу.
 *
 * /places этой функцией не пользуется и сохраняет прежние canonical
 * страниц пагинации.
 */
export function routesListIndexing(
  site: string,
  opts: { page: number; hasPageParam?: boolean; hasFilters: boolean; isPlacesTab: boolean },
): { canonical: string; robots: { index: boolean; follow: boolean } } {
  const section = opts.isPlacesTab ? '/places' : '/routes';
  const variant = opts.hasFilters || opts.isPlacesTab || opts.hasPageParam === true || opts.page > 1;
  return {
    canonical: `${site}${section}`,
    robots: { index: !variant, follow: true },
  };
}
