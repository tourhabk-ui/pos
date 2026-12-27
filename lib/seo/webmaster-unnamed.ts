/**
 * Карточки, которых нет в поиске, а причину Яндекс не назвал: чем они
 * отличаются от карточек того же рода, которые в поиске есть (владелец 27.12:
 * «все по очереди», 81 маршрут без причины). Только чтение.
 *
 * Это сравнение признаков, а не ответ Яндекса: где признак у исключённых
 * встречается заметно чаще, там и стоит искать. Непрочитанная страница в счёт
 * не идёт и названа отдельно.
 */
import { stripTags } from '@/lib/html/text';
import { decodeHtmlEntities } from '@/lib/html/entities';
import { CATEGORY_PAGES } from '@/lib/routes/category-meta';
import type { PageLoader } from '@/lib/seo/webmaster-excluded';

const PARALLEL = 5;
/** Сколько карточек каждого рода берётся для сравнения из тех, что в поиске. */
const CONTROL = 60;
const MAX_PAGES = 200;
const SHINGLE = 5;

export const KINDS = ['routes', 'places'] as const;
export type Kind = (typeof KINDS)[number];

export interface UnnamedInput { url: string; visited: string | null }
export interface CardRead {
  path: string;
  /** Когда робот был на странице, YYYY-MM-DD. */
  visited: string | null;
  words: number;
  /** На карточке сказано, что описание убрано. */
  no_text: boolean;
  /** Текст гадает: «скорее всего», «судя по названию». */
  guesses: number;
  /** Есть карточка места с тем же именем в адресе. */
  twin: boolean;
  /** Доля текста, которая слово в слово стоит у места-тёзки; null — тёзки нет или не открылась. */
  twin_overlap: number | null;
}
export interface GroupSummary {
  pages: number;
  words_median: number | null;
  no_text: number;
  guesses: number;
  twin: number;
  twin_overlap_median: number | null;
  visited_median: string | null;
}
export interface UnnamedKind { kind: Kind; excluded: GroupSummary; found: GroupSummary; not_read: number; skipped: number; cards: CardRead[] }

const GUESS = /скорее всего|судя по названию|вероятно|по всей видимости|возможно, (?:что|здесь|маршрут)|предположительно|как правило/gi;

const pathOf = (url: string) => new URL(url).pathname;
/** Страницы разделов с адресом той же формы: списки по виду активности и `/routes/tour`. */
const SECTIONS: ReadonlySet<string> = new Set([...Object.keys(CATEGORY_PAGES), 'tour']);
/** `/routes/<имя>`: ровно один сегмент после раздела, без параметров, не страница раздела. */
export function isCard(url: string, kind: Kind): boolean {
  const u = new URL(url);
  const s = u.pathname.split('/').filter(Boolean);
  return u.search === '' && s.length === 2 && s[0] === kind && !(kind === 'routes' && SECTIONS.has(s[1]));
}

/** Текст самой карточки: содержимое `<main>`, без шапки и подвала. */
function mainText(html: string): string {
  const inner = html.match(/<main\b[^>]*>([\s\S]*)<\/main>/i)?.[1] ?? html.match(/<body\b[^>]*>([\s\S]*)<\/body>/i)?.[1] ?? html;
  return decodeHtmlEntities(stripTags(inner, ' ')).replace(/\s+/g, ' ').trim();
}

function shingles(text: string): Set<string> {
  const w = text.toLocaleLowerCase('ru-RU').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const out = new Set<string>();
  for (let i = 0; i + SHINGLE <= w.length; i += 1) out.add(w.slice(i, i + SHINGLE).join(' '));
  return out;
}

/** Какая доля текста `a` слово в слово есть в `b`; null — сравнивать нечего. */
export function overlap(a: string, b: string): number | null {
  const sa = shingles(a);
  if (sa.size === 0) return null;
  const sb = shingles(b);
  return [...sa].filter((s) => sb.has(s)).length / sa.size;
}

function median<T extends number | string>(values: readonly T[]): T | null {
  const s = [...values].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return s.length ? s[Math.floor((s.length - 1) / 2)] : null;
}

function summary(cards: readonly CardRead[]): GroupSummary {
  return {
    pages: cards.length,
    words_median: median(cards.map((c) => c.words)),
    no_text: cards.filter((c) => c.no_text).length,
    guesses: cards.filter((c) => c.guesses > 0).length,
    twin: cards.filter((c) => c.twin).length,
    twin_overlap_median: median(cards.flatMap((c) => (c.twin_overlap === null ? [] : [c.twin_overlap]))),
    visited_median: median(cards.flatMap((c) => (c.visited === null ? [] : [c.visited]))),
  };
}

/** Равномерная выборка: каждая n-я, а не первые подряд. */
function spread<T>(items: readonly T[], n: number): T[] {
  if (items.length <= n) return [...items];
  return Array.from({ length: n }, (_, i) => items[Math.floor((i * items.length) / n)]);
}

/** Место с тем же именем в адресе: `/routes/x-marshrut` и `/routes/x-1a2b3c4d` — `/places/x`. */
export function twinOf(path: string, places: ReadonlySet<string>): string | null {
  const slug = path.split('/')[2] ?? '';
  for (const s of [slug, slug.replace(/-marshrut$/, ''), slug.replace(/-[0-9a-f]{8}$/, '')]) if (places.has(`/places/${s}`)) return `/places/${s}`;
  return null;
}

export async function unnamedCards(
  unnamed: readonly UnnamedInput[], found: readonly UnnamedInput[], load: PageLoader,
  /** Все открывающиеся адреса, и исключённые с причиной: место-тёзка бывает и среди них. */
  known: readonly string[],
): Promise<UnnamedKind[]> {
  const places = new Set([...unnamed.map((p) => p.url), ...found.map((p) => p.url), ...known].filter((u) => isCard(u, 'places')).map(pathOf));
  const texts = new Map<string, Promise<{ html: string; text: string } | null>>();
  const read = (url: string) => {
    const cached = texts.get(url);
    if (cached) return cached;
    const p = (async () => {
      try {
        const res = await load(url);
        if (res.status !== 200) return null;
        const html = await res.text();
        return { html, text: mainText(html) };
      } catch {
        // Не открылась — не «пустая»: вызывающий считает её в `not_read`.
        return null;
      }
    })();
    texts.set(url, p);
    return p;
  };

  async function readCards(items: readonly UnnamedInput[], kind: Kind): Promise<Array<CardRead | null>> {
    const out: Array<CardRead | null> = [];
    const queue = items.map((item, i) => ({ item, i }));
    await Promise.all(Array.from({ length: PARALLEL }, async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const { item, i } = next;
        const page = await read(item.url);
        const path = pathOf(item.url);
        const twin = kind === 'routes' ? twinOf(path, places) : null;
        const other = page && twin ? await read(new URL(twin, item.url).href) : null;
        out[i] = page && {
          path, visited: item.visited, words: page.text ? page.text.split(' ').length : 0,
          no_text: /data-(?:route|place)-withdrawn/.test(page.html),
          guesses: page.text.match(GUESS)?.length ?? 0,
          twin: twin !== null, twin_overlap: other ? overlap(page.text, other.text) : null,
        };
      }
    }));
    return out;
  }

  const result: UnnamedKind[] = [];
  for (const kind of KINDS) {
    const all = unnamed.filter((p) => isCard(p.url, kind));
    if (all.length === 0) continue;
    const mine = all.slice(0, MAX_PAGES);
    const control = spread(found.filter((p) => isCard(p.url, kind)), CONTROL);
    const excluded = await readCards(mine, kind);
    const kept = await readCards(control, kind);
    const ok = (c: CardRead | null): c is CardRead => c !== null;
    result.push({
      kind, excluded: summary(excluded.filter(ok)), found: summary(kept.filter(ok)),
      not_read: [...excluded, ...kept].filter((c) => c === null).length, skipped: all.length - mine.length,
      cards: excluded.filter(ok).sort((a, b) => a.path.localeCompare(b.path)),
    });
  }
  return result;
}

const pct = (n: number | null) => (n === null ? '—' : `${Math.round(n * 100)}%`);
const row = (name: string, g: GroupSummary) =>
  `| ${name} | ${g.pages} | ${g.words_median ?? '—'} | ${g.no_text} | ${g.guesses} | ${g.twin} | ${pct(g.twin_overlap_median)} | ${g.visited_median ?? 'не названо'} |`;

export function unnamedDigest(kinds: readonly UnnamedKind[]): string[] {
  const out = ['', '### Без названной причины: чем отличаются от тех, что в поиске',
    'Сравнение признаков, а не ответ Яндекса. «Середина» — медиана.'];
  for (const k of kinds) {
    out.push('', `/${k.kind}/*${k.not_read ? ` — не открылось страниц: ${k.not_read}` : ''}${k.skipped ? ` — не открывали из-за предела: ${k.skipped}` : ''}`,
      '| Группа | Страниц | Слов, середина | Описание убрано | Текст гадает | Есть место-тёзка | Совпадает с тёзкой, середина | Робот был, середина |',
      '|---|---|---|---|---|---|---|---|',
      row('Нет в поиске', k.excluded), row('В поиске (выборка)', k.found), '',
      ...k.cards.map((c) => `- ${c.path}: слов ${c.words}${c.no_text ? ', описание убрано' : ''}${c.guesses ? `, догадок ${c.guesses}` : ''}${
        c.twin ? `, тёзка-место${c.twin_overlap === null ? '' : ` ${pct(c.twin_overlap)}`}` : ''}, робот ${c.visited ?? 'дата не названа'}`));
  }
  return out;
}
