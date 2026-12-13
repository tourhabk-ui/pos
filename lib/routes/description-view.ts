/**
 * lib/routes/description-view.ts — описание маршрута для телефона (13.12,
 * слово владельца по замечаниям Эскиза к /routes/[slug]).
 *
 * Два дефекта живой карточки Вачкажеца:
 *   1. Длинный голый URL паспорта в тексте не переносился и распирал колонку
 *      шире экрана — обрезались текст, профиль высот, кнопки и карта.
 *      Здесь голый адрес превращается в короткую подпись («Паспорт маршрута
 *      (PDF)», «visitkamchatka.ru»), а полный адрес остаётся в href.
 *   2. Выписка из PDF-паспорта шла простынёй на 40 строк. Здесь описание
 *      делится на короткую выжимку (3–5 строк) и остаток; остаток уходит под
 *      нативный <details> — текст остаётся в первом HTML, но экран не душит.
 *
 * Чистые функции: без React и без сети.
 */

/** Сколько знаков выжимки — 3–5 строк на телефоне 390 px. */
export const SUMMARY_MAX_CHARS = 280;

export type DescriptionPiece =
  | { kind: 'text'; text: string }
  | { kind: 'link'; href: string; label: string };

const URL_RE = /https?:\/\/[^\s<>«»"]+/gi;
/** Знаки, которые в конце голого адреса — пунктуация предложения, а не адрес. */
const TRAILING_PUNCT_RE = /[.,;:!?)\]»"'…]+$/;

/** Подпись голого адреса: PDF — «Паспорт маршрута (PDF)», иначе домен без www. */
export function shortUrlLabel(href: string): string {
  let host = '';
  let path = '';
  try {
    const u = new URL(href);
    host = u.hostname.replace(/^www\./i, '');
    path = u.pathname;
  } catch {
    return 'Ссылка';
  }
  if (/\.pdf$/i.test(path)) return 'Паспорт маршрута (PDF)';
  return host || 'Ссылка';
}

/** Режет строку на текст и ссылки; адрес без хвостовой пунктуации. */
export function splitUrls(text: string): DescriptionPiece[] {
  const out: DescriptionPiece[] = [];
  let last = 0;
  for (const m of text.matchAll(URL_RE)) {
    const start = m.index ?? 0;
    let url = m[0];
    const tail = TRAILING_PUNCT_RE.exec(url)?.[0] ?? '';
    if (tail) url = url.slice(0, url.length - tail.length);
    if (start > last) out.push({ kind: 'text', text: text.slice(last, start) });
    out.push({ kind: 'link', href: url, label: shortUrlLabel(url) });
    last = start + url.length;
  }
  if (last < text.length) out.push({ kind: 'text', text: text.slice(last) });
  return out.length > 0 ? out : [{ kind: 'text', text }];
}

/** Текст так, как он виден человеку: адреса — подписью. Для измерения длины. */
export function visibleText(text: string): string {
  return splitUrls(text).map((p) => (p.kind === 'link' ? p.label : p.text)).join('');
}

/**
 * Предложения абзаца. Точка после сокращения («км.», «г.») границей не
 * считается: если следующий кусок начинается со строчной или цифры — это
 * продолжение. Адреса на время разбора прячутся: точки в них не границы.
 * Без lookbehind: клиентский бандл их не допускает (старые Safari).
 */
function sentences(p: string): string[] {
  const urls: string[] = [];
  const masked = p.replace(URL_RE, (u) => { urls.push(u); return `@@U${urls.length - 1}@@`; });
  const raw = masked.match(/[^.!?…]+(?:[.!?…]+|$)\s*/g) ?? [masked];
  const out: string[] = [];
  for (const piece of raw) {
    const prev = out[out.length - 1];
    if (prev !== undefined && /^[a-zа-яё0-9@]/.test(piece.trimStart())) out[out.length - 1] = prev + piece;
    else out.push(piece);
  }
  return out
    .map((s) => s.replace(/@@U(\d+)@@/g, (_m, i: string) => urls[Number(i)] ?? '').trim())
    .filter((s) => s !== '');
}

export interface DescriptionView {
  /** Выжимка: абзацы, которые видны сразу. */
  summary: string[];
  /** Остаток для <details>; пусто — сворачивать нечего. */
  rest: string[];
}

/**
 * Делит описание на выжимку и остаток.
 * Короткое описание (до SUMMARY_MAX_CHARS видимых знаков) не сворачивается.
 */
export function splitDescription(paragraphs: readonly string[], max: number = SUMMARY_MAX_CHARS): DescriptionView {
  const paras = paragraphs.map((p) => p.trim()).filter((p) => p !== '');
  if (paras.length === 0) return { summary: [], rest: [] };
  const total = paras.reduce((n, p) => n + visibleText(p).length, 0);
  if (total <= max) return { summary: paras, rest: [] };

  const summary: string[] = [];
  let used = 0;
  let i = 0;
  for (; i < paras.length; i++) {
    const len = visibleText(paras[i]).length;
    if (used + len <= max) {
      summary.push(paras[i]);
      used += len;
      continue;
    }
    // Абзац не влезает целиком: берём его предложения, пока влезают.
    const ss = sentences(paras[i]);
    const take: string[] = [];
    let j = 0;
    for (; j < ss.length; j++) {
      const l = visibleText(ss[j]).length + 1;
      if (used + l > max) break;
      take.push(ss[j]);
      used += l;
    }
    if (take.length > 0) {
      summary.push(take.join(' '));
      const tail = ss.slice(j).join(' ');
      return { summary, rest: [...(tail ? [tail] : []), ...paras.slice(i + 1)] };
    }
    break;
  }
  if (summary.length > 0) return { summary, rest: paras.slice(i) };

  // Первое же предложение длиннее выжимки: подпись обрезана по слову, а
  // полный текст целиком — под раскрытием (без потери слов).
  const first = visibleText(paras[0]);
  const cut = first.slice(0, max);
  const at = cut.lastIndexOf(' ');
  const head = (at > max * 0.5 ? cut.slice(0, at) : cut).replace(/[\s.,;:!?-]+$/, '') + '…';
  return { summary: [head], rest: paras };
}
