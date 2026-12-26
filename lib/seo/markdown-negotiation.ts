/**
 * Согласование формата Accept: text/markdown для пилота ИИ-агентов (26.12.2026).
 *
 * Пилот: четыре страницы (/fish, /fish/forel, /voshozhdenie-na-avachinskij-vulkan,
 * /kogda-ehat-na-kamchatku) отдают Markdown, только если клиент ЯВНО просит
 * text/markdown и предпочитает его HTML. Браузер (Accept начинается с text/html
 * и содержит *\/*), Googlebot/YandexBot (*\/*), пустой Accept и запросы
 * Next-роутера (RSC) всегда получают обычный HTML.
 *
 * Модуль чистый: без next/server и Node API, его зовут и middleware (Edge), и тесты.
 */

/** Четыре пилотных адреса — ровно эти, без вложенных путей. */
export const MARKDOWN_PILOT_PATHS: readonly string[] = [
  '/fish',
  '/fish/forel',
  '/voshozhdenie-na-avachinskij-vulkan',
  '/kogda-ehat-na-kamchatku',
];

/** Внутренний route handler, который собирает Markdown. Снаружи всегда 404. */
export const MARKDOWN_INTERNAL_PATH = '/api/internal/markdown';

/**
 * Служебный заголовок «запрос пришёл внутренним rewrite из middleware».
 * Middleware стирает клиентское значение и ставит своё только на rewrite;
 * прямой внешний запрос на внутренний путь middleware закрывает 404 раньше.
 */
export const MARKDOWN_INTERNAL_HEADER = 'x-vedar-internal-md';
export const MARKDOWN_INTERNAL_HEADER_VALUE = '1';

export const MARKDOWN_CONTENT_TYPE = 'text/markdown; charset=utf-8';

/** Vary markdown-ответа: ключи Next для RSC плюс Accept. */
export const MARKDOWN_VARY =
  'rsc, next-router-state-tree, next-router-prefetch, next-router-segment-prefetch, Accept-Encoding, Accept';

const SITE = 'https://vedarai.ru';

export function markdownCanonicalUrl(path: string): string {
  return `${SITE}${path}`;
}

/** Заголовки Next-роутера: такой запрос ждёт RSC-ответ, а не Markdown. */
const ROUTER_HEADERS = [
  'rsc',
  'next-router-state-tree',
  'next-router-prefetch',
  'next-router-segment-prefetch',
  'next-url',
] as const;

export function isMarkdownPilotPath(pathname: string): boolean {
  return MARKDOWN_PILOT_PATHS.includes(pathname);
}

/** Внутренний путь и всё под ним (в т.ч. со слешем на конце). */
export function isMarkdownInternalPath(pathname: string): boolean {
  let p = pathname;
  try {
    p = decodeURIComponent(pathname);
  } catch {
    // Битая %-последовательность — сверяем как есть.
    p = pathname;
  }
  p = p.replace(/\/{2,}/g, '/').toLowerCase();
  return p === MARKDOWN_INTERNAL_PATH || p.startsWith(`${MARKDOWN_INTERNAL_PATH}/`);
}

interface MediaRange {
  type: string;
  q: number;
}

/** Разбор Accept на диапазоны с весами q (по умолчанию 1, вне [0, 1] — 1). */
export function parseAccept(accept: string | null | undefined): MediaRange[] {
  if (!accept) return [];
  const out: MediaRange[] = [];
  for (const part of accept.split(',')) {
    const pieces = part.split(';').map((s) => s.trim());
    const type = (pieces[0] ?? '').toLowerCase();
    if (!type || !type.includes('/')) continue;
    let q = 1;
    for (const param of pieces.slice(1)) {
      const m = /^q\s*=\s*([0-9.]+)$/i.exec(param);
      if (m) {
        const v = Number(m[1]);
        q = Number.isFinite(v) && v >= 0 && v <= 1 ? v : 1;
      }
    }
    out.push({ type, q });
  }
  return out;
}

/** Наибольший q среди диапазонов ровно этого типа; null — типа нет. */
function explicitQ(ranges: MediaRange[], type: string): number | null {
  let best: number | null = null;
  for (const r of ranges) if (r.type === type) best = best === null ? r.q : Math.max(best, r.q);
  return best;
}

/**
 * Какой q клиент даёт HTML: самый точный подходящий диапазон
 * (text/html или application/xhtml+xml → text/* → *\/*). null — HTML не упомянут.
 */
function htmlQ(ranges: MediaRange[]): number | null {
  const exact = [explicitQ(ranges, 'text/html'), explicitQ(ranges, 'application/xhtml+xml')]
    .filter((v): v is number => v !== null);
  if (exact.length > 0) return Math.max(...exact);
  const textStar = explicitQ(ranges, 'text/*');
  if (textStar !== null) return textStar;
  return explicitQ(ranges, '*/*');
}

export interface NegotiationInput {
  method: string;
  headers: { get(name: string): string | null; has?(name: string): boolean };
}

/** Отдавать ли Markdown вместо HTML. Любое сомнение — HTML. */
export function wantsMarkdown({ method, headers }: NegotiationInput): boolean {
  const m = method.toUpperCase();
  if (m !== 'GET' && m !== 'HEAD') return false;

  for (const h of ROUTER_HEADERS) {
    const present = headers.has ? headers.has(h) : headers.get(h) !== null;
    if (present) return false;
  }

  const accept = headers.get('accept');
  if (!accept || !accept.trim()) return false;
  if (accept.toLowerCase().includes('text/x-component')) return false;

  const ranges = parseAccept(accept);
  const md = explicitQ(ranges, 'text/markdown');
  if (md === null || md <= 0) return false;

  const html = htmlQ(ranges);
  if (html === null) return true;
  return md > html;
}

/**
 * Доклеить Accept к Vary без дублей (без учёта регистра), сохранив все
 * существующие ключи в их порядке и написании.
 */
export function appendVaryAccept(existingVary: string | null | undefined): string {
  const parts = (existingVary ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.includes('*')) return parts.join(', ');
  if (!parts.some((p) => p.toLowerCase() === 'accept')) parts.push('Accept');
  return parts.join(', ');
}
