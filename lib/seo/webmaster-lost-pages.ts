/**
 * Страницы, которые Яндекс не взял по технической причине — ответ 404,
 * редирект, дубль, чужая каноническая, — и откуда на них ведёт сам сайт
 * (слово владельца 26.12 «начни с дублей и страниц 404»). Только чтение.
 *
 * У каждой: что она отвечает сейчас, стоит ли в карте сайта и на каких
 * страницах из карты сайта есть ссылка. Непрочитанное называется
 * непрочитанным: «ссылок нет» говорится только когда обход прошёл целиком.
 */
import { snapshotPage } from '@/lib/seo/page-snapshot';
import { decodeHtmlEntities } from '@/lib/html/entities';
import type { PageLoader } from '@/lib/seo/webmaster-excluded';

const PARALLEL = 5;
const MAX_PAGES = 2500;

/** `open: false` — в адресе может быть ключ: страница названа, но не открывается. */
export interface LostPage { url: string; reason: string; open: boolean }
export interface LostPageRead {
  path: string;
  reason: string;
  /** Что отвечает сейчас: код, цель редиректа или каноническая. */
  now: string;
  /** null — карта сайта не прочиталась. */
  in_sitemap: boolean | null;
  /** Страницы сайта со ссылкой сюда. */
  linked_from: string[];
}
export interface LostPages {
  pages: LostPageRead[];
  /** Сколько страниц обойдено из скольких в карте сайта; null — карта не прочиталась. `partial_map` — сайт отдал карту без части разделов. */
  crawl: { read: number; total: number; partial_map: boolean } | null;
  /** Адреса карты сайта, которые открылись не страницей: код или «не открылась». */
  sitemap_not_ok: string[];
}

/** Причины, которые чинятся адресом и ссылкой, а не текстом страницы. */
export const isTechnicalReason = (reason: string | null): reason is string =>
  reason !== null && /404|410|30\d|HTTP_ERROR|DUPLICATE|NOT_CANONICAL|REDIRECT/.test(reason);

/** Адрес без якоря и хвостового слэша: `/a/`, `/a#b` и `/a` — одна страница. */
function same(href: string, base: string): string | null {
  try {
    const u = new URL(href, base);
    u.hash = '';
    if (u.pathname.length > 1) u.pathname = u.pathname.replace(/\/+$/, '');
    return u.href;
  } catch {
    return null;
  }
}

export function pageLinks(html: string, base: string): Set<string> {
  const out = new Set<string>();
  for (const m of html.matchAll(/<a\b[^>]*?\shref\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
    const url = same(decodeHtmlEntities(m[1] ?? m[2] ?? ''), base);
    if (url) out.add(url);
  }
  return out;
}

async function inBatches<T>(items: T[], work: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  await Promise.all(Array.from({ length: PARALLEL }, async () => {
    for (let next = queue.shift(); next !== undefined; next = queue.shift()) await work(next);
  }));
}

async function answerNow(url: string, load: PageLoader, show: (u: string) => string): Promise<string> {
  try {
    const res = await load(url);
    if (res.status >= 300 && res.status < 400) {
      const to = same(res.headers.get('location') ?? '', url);
      return `${res.status} → ${to && res.headers.get('location') ? show(to) : 'цель не названа'}`;
    }
    if (res.status !== 200) return String(res.status);
    const page = snapshotPage(await res.text(), url);
    const canonical = page.canonical ? same(page.canonical, url) : null;
    if (canonical && canonical !== same(url, url)) return `200, каноническая ${show(canonical)}`;
    return canonical ? '200, каноническая — она сама' : '200, канонической нет';
  } catch {
    return 'не открылась';
  }
}

export async function lostPages(lost: LostPage[], site: string, load: PageLoader, show: (u: string) => string): Promise<LostPages> {
  const now = new Map<string, string>();
  const from = new Map<string, string[]>(lost.map((l) => [same(l.url, site) ?? l.url, []]));
  await inBatches(lost, async (l) => { now.set(l.url, l.open ? await answerNow(l.url, load, show) : 'не открывали: в адресе может быть ключ'); });

  let map: Set<string> | null = null;
  let partial = false;
  try {
    const res = await load(new URL('/sitemap.xml', site).href);
    const locs = res.status === 200 ? [...(await res.text()).matchAll(/<loc>([^<]+)<\/loc>/g)] : [];
    const urls = locs.map((m) => same(decodeHtmlEntities(m[1].trim()), site)).filter((u): u is string => u !== null);
    if (urls.length) map = new Set(urls);
    // Так sitemap.xml помечает ответ, в котором часть разделов не прочиталась.
    partial = /no-store/i.test(res.headers.get('cache-control') ?? '');
  } catch {
    map = null;
  }

  let read = 0;
  const notOk: string[] = [];
  await inBatches([...(map ?? [])].slice(0, MAX_PAGES), async (page) => {
    try {
      const res = await load(page);
      if (res.status !== 200) { notOk.push(`${show(page)} — ${res.status}`); return; }
      const links = pageLinks(await res.text(), page);
      read += 1;
      const bare = new Set([...links].map((u) => u.split('?')[0]));
      // Ссылка с меткой (?utm=…) ведёт на ту же страницу; у страницы с параметрами адрес сверяется целиком.
      for (const [url, sources] of from) if (page !== url && (links.has(url) || bare.has(url))) sources.push(page);
    } catch {
      // В `read` не входит, и сводка скажет «обойдено не всё».
      notOk.push(`${show(page)} — не открылась`);
    }
  });

  return {
    pages: lost.map((l) => {
      const key = same(l.url, site) ?? l.url;
      return {
        path: show(l.url), reason: l.reason, now: now.get(l.url) ?? 'не открылась',
        in_sitemap: map ? map.has(key) : null,
        linked_from: (from.get(key) ?? []).map(show).sort(),
      };
    }).sort((a, b) => a.reason.localeCompare(b.reason) || a.path.localeCompare(b.path)),
    crawl: map ? { read, total: map.size, partial_map: partial } : null,
    sitemap_not_ok: notOk.sort(),
  };
}

export function lostPagesDigest(d: LostPages, examples = 5): string[] {
  const whole = d.crawl !== null && d.crawl.read === d.crawl.total && !d.crawl.partial_map;
  const none = whole ? 'нет' : d.crawl ? 'не найдено, обойдено не всё' : 'не искали';
  return [
    '', '### Страницы 404, дубли и редиректы: откуда на них ссылки',
    d.crawl ? `Обойдено страниц из карты сайта: ${d.crawl.read} из ${d.crawl.total}.${d.crawl.partial_map ? ' Карта сайта пришла неполной: часть разделов не прочиталась.' : ''}` : 'Карта сайта не прочиталась — ссылки не искали.',
    ...(d.sitemap_not_ok.length ? [`В карте сайта, но открылись не страницей (${d.sitemap_not_ok.length}): ${d.sitemap_not_ok.slice(0, 30).join('; ')}.`] : []),
    '', '| Страница | Причина Яндекса | Отвечает сейчас | В карте сайта | Ссылки с сайта |', '|---|---|---|---|---|',
    ...d.pages.map((p) => `| ${p.path} | ${p.reason} | ${p.now} | ${p.in_sitemap === null ? 'не прочитано' : p.in_sitemap ? 'да' : 'нет'} | ${
      p.linked_from.length ? `${p.linked_from.length}: ${p.linked_from.slice(0, examples).join(', ')}` : none} |`),
  ];
}
