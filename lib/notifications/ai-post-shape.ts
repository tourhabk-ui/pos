/**
 * Форма AI-поста: из чего он состоит и дотягивает ли до выпуска (26.09).
 *
 * Владелец 26.09 о посте в AI-канал на 6,8 тыс. подписчиков: «такой пост и
 * само оформление — полный кринж». В посте был один материал, оборванный на
 * полуслове, а под ним — кнопки с английскими заголовками чужих лент, и одна
 * из них («Aikido Security Releases Altar-1…») вела на материал, которого в
 * посте нет вовсе: кнопки строились из первых трёх сигналов ленты, а не из
 * того, что вошло в пост.
 *
 * Отсюда три правила, все детерминированные (§8: гард, а не абзац в промпте):
 *
 *  - материал — это блок поста с заголовком, содержательным текстом и ссылкой
 *    на источник. «Почему важно» необязателен (30.11): блок без него — всё
 *    ещё материал, если есть суть. Тело — не повтор заголовка и не заглушка
 *    «текст недоступен»; оно кончается законченным предложением. Заголовок
 *    со ссылкой без текста, обрывок на полуслове или тело из одного
 *    заголовка — не материал;
 *  - выпуск — это минимум два материала. Один материал — не дайджест, а
 *    случайная новость под шапкой «дайджест»; такой день канал пропускает;
 *  - кнопки — только на материалы поста, подписанные его же русским
 *    заголовком. С 27.09 кнопок нет вовсе: в вёрстке «Журнал» ссылкой
 *    служит сам заголовок материала (toJournalLayout).
 */

import { stripTags } from '@/lib/html/text';
import { decodeHtmlEntities } from '@/lib/html/entities';

export interface AiMaterial {
  title: string;
  url: string;
}

/** Минимум материалов в выпуске. */
export const AI_POST_MIN_MATERIALS = 2;

/**
 * Минимум видимых знаков тела материала, которых нет в заголовке (без метки
 * «Почему важно» и без «Читать →»). Два коротких предложения обычно
 * проходят; заголовок со ссылкой и одной репликой «Новость.», повтор
 * заголовка или заглушка «текст недоступен» — нет.
 */
export const AI_POST_MIN_BODY_CHARS = 40;

/** Заглушки вместо текста статьи: в счёт тела не входят (30.11). */
const EMPTY_DISCLAIMER_RX = /подробност(?:ей|и)\s+нет|текст(?:\s+статьи)?\s+недоступен(?:\s+в\s+источнике)?|нет\s+данных|статья\s+недоступна|материал\s+недоступен/giu;

/** Выделенные фрагменты блока: <b> и <strong> — одно и то же для Telegram. */
function boldParts(block: string): RegExpMatchArray[] {
  return [...block.matchAll(/<(b|strong)>([\s\S]*?)<\/\1>/g)];
}

/** Регистр, пунктуация и пробелы не различают повтор заголовка. */
export function normalizeComparableText(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Тело кончается законченным предложением: `.!?…` или `...`,
 * после них можно закрывающую кавычку или скобку (и наоборот: `».`).
 */
export function endsWithFinishedSentence(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  return /(?:[.!?…]|\.\.\.)[»“”"')\]]*$/u.test(t)
    || /[»“”"')\]]+(?:[.!?…]|\.\.\.)$/u.test(t);
}

type TextToken = { kind: 'word' | 'sep'; raw: string; norm?: string };

function tokenizeText(text: string): TextToken[] {
  const out: TextToken[] = [];
  const rx = /(\p{L}|\p{N})+|[^\p{L}\p{N}]+/gu;
  let m: RegExpExecArray | null;
  while ((m = rx.exec(text)) !== null) {
    if (/^[\p{L}\p{N}]+$/u.test(m[0])) out.push({ kind: 'word', raw: m[0], norm: m[0].toLowerCase() });
    else out.push({ kind: 'sep', raw: m[0] });
  }
  return out;
}

/** Убирает все вхождения фразы без учёта регистра и пунктуации, слова целиком. */
export function stripNormalizedPhrase(text: string, phrase: string): string {
  const needle = normalizeComparableText(phrase).split(' ').filter(Boolean);
  if (needle.length === 0) return text.trim();
  const tokens = tokenizeText(text);
  const wordAt: number[] = [];
  tokens.forEach((t, i) => { if (t.kind === 'word') wordAt.push(i); });
  const words = wordAt.map((i) => tokens[i].norm!);
  const drop = new Set<number>();
  for (let i = 0; i <= words.length - needle.length; i++) {
    if (needle.every((w, k) => words[i + k] === w)) {
      for (let k = 0; k < needle.length; k++) drop.add(wordAt[i + k]);
    }
  }
  if (drop.size === 0) return text.replace(/\s+/g, ' ').trim();

  let lastKept = -1;
  for (let i = tokens.length - 1; i >= 0; i--) {
    if (tokens[i].kind === 'word' && !drop.has(i)) { lastKept = i; break; }
  }
  if (lastKept < 0) return '';

  let out = '';
  for (let i = 0; i <= lastKept; i++) {
    if (tokens[i].kind === 'word' && drop.has(i)) continue;
    out += tokens[i].raw;
  }
  // Знак конца фразы, стоявший сразу за последним оставшимся словом.
  let trail = '';
  for (let i = lastKept + 1; i < tokens.length; i++) {
    if (tokens[i].kind === 'word') break;
    trail += tokens[i].raw;
  }
  const punct = trail.match(/(?:[.!?…]|\.\.\.)[»“”"')\]]*/u)?.[0]
    ?? trail.match(/[»“”"')\]]+(?:[.!?…]|\.\.\.)/u)?.[0]
    ?? '';
  return (out + punct).replace(/\s+/g, ' ').trim();
}

function stripEmptyDisclaimers(text: string): string {
  EMPTY_DISCLAIMER_RX.lastIndex = 0;
  if (!EMPTY_DISCLAIMER_RX.test(text)) return text;
  EMPTY_DISCLAIMER_RX.lastIndex = 0;
  const stripped = text.replace(EMPTY_DISCLAIMER_RX, ' ').replace(/\s+/g, ' ').trim();
  const substance = stripped.replace(/^[:;.,\-–—\s]+|[:;.,\-–—\s]+$/g, '').replace(/\s+/g, ' ').trim();
  if (!substance) return '';
  // Предложение на месте — его конечную точку не трогаем, только дыры от заглушки слева.
  return stripped.replace(/^[:;.,\-–—\s]+/g, '').replace(/\s+/g, ' ').trim();
}

/**
 * Видимый текст тела блока: без заголовка (в любом регистре и пунктуации),
 * без заглушек «текст недоступен», метки вывода и «Читать →».
 * Материалы поста — блоки с заголовком, этим телом и ссылкой; шапка
 * «AI-дайджест · …» и необязательная цитата-хвост материалами не считаются.
 */
export function aiPostBodyText(block: string, title: string): string {
  let text = stripTags(block);
  if (title) {
    const at = text.indexOf(title);
    if (at >= 0) text = text.slice(0, at) + text.slice(at + title.length);
    text = stripNormalizedPhrase(text, title);
  }
  text = text.replace(/Почему важно\s*:?/gi, ' ');
  text = text.replace(/Читать\s*→/gi, ' ');
  text = text.replace(/\s+/g, ' ').trim();
  return stripEmptyDisclaimers(text);
}

export function aiPostMaterials(html: string): AiMaterial[] {
  const out: AiMaterial[] = [];
  for (const block of html.split(/\n\s*\n/)) {
    const titles = boldParts(block)
      .map((m) => stripTags(m[2]).trim())
      .filter((t) => t && !/^AI-дайджест/i.test(t) && !/^Почему важно/i.test(t));
    const title = titles[0];
    const href = block.match(/<a\s+href="([^"]+)"/i)?.[1];
    const body = title ? aiPostBodyText(block, title) : '';
    if (title && href && body.length >= AI_POST_MIN_BODY_CHARS && endsWithFinishedSentence(body)) {
      out.push({ title, url: decodeHtmlEntities(href) });
    }
  }
  return out;
}

/**
 * Вёрстка «Журнал» (решение владельца 27.09, выбор из трёх вариантов).
 *
 * Заголовок материала — сам ссылка на статью, вывод «Почему важно» — плашкой
 * цитаты, строк «Читать →» нет. Кнопок под постом тоже нет: они повторяли бы
 * заголовки, которые и так ведут на статью.
 *
 * Шаблон в промпте — просьба, а вид канала не должен зависеть от того,
 * послушалась ли модель (§8: гард, а не абзац). Поэтому вёрстка приводится
 * здесь, детерминированно, из любого из двух видов ответа — старого
 * («Читать →» отдельной строкой) и нового. Смысл, факты и ссылки не
 * меняются: переставляется только разметка, и счёт материалов
 * (aiPostMaterials) до и после одинаков.
 */
export function toJournalLayout(html: string): string {
  return html.split(/(\n\s*\n)/).map((block) => {
    if (/^\s*$/.test(block)) return block;
    let b = block;
    // «Читать →» отдельной строкой → ссылкой становится заголовок материала.
    const read = b.match(/^[ \t]*<a\s+href="([^"]+)"[^>]*>\s*Читать[^<]*<\/a>[ \t]*$/m);
    if (read) {
      const href = read[1];
      const title = [...b.matchAll(/<b>([\s\S]*?)<\/b>/g)]
        .find((m) => !/^\s*(AI-дайджест|Почему важно)/i.test(m[1]) && !/<a\s/i.test(m[1]));
      if (title && title.index !== undefined) {
        b = b.slice(0, title.index) + `<b><a href="${href}">${title[1]}</a></b>` + b.slice(title.index + title[0].length);
        b = b.replace(read[0], '').replace(/\n{2,}/g, '\n').replace(/\n+$/, '');
      }
    }
    // «Почему важно» — плашкой цитаты с жирной меткой, в каком бы виде его
    // ни вернула модель: строкой или цитатой, с <b>, <strong>, <i> или без
    // выделения (28.09: без <b> пост читался пустым). Вид один на все выпуски.
    b = b.replace(
      /^([ \t]*)(?:<blockquote[^>]*>)?[ \t]*(?:<(?:b|strong|i|em)>)?[ \t]*Почему важно[ \t]*:?[ \t]*(?:<\/(?:b|strong|i|em)>)?[ \t]*:?[ \t]*(.*?)(?:<\/blockquote>)?[ \t]*$/m,
      (_line, pad: string, rest: string) => `${pad}<blockquote><b>Почему важно:</b> ${rest.trim()}</blockquote>`,
    );
    // <strong> в заголовке — тот же жирный; вид один.
    b = b.replace(/<strong>([\s\S]*?)<\/strong>/g, '<b>$1</b>');
    return b;
  }).join('');
}

/**
 * Форма черновика одной строкой — для отказа (28.09). Черновик отвергнутого
 * поста нигде не хранится, и «0 материалов» не говорило, чего именно не
 * хватило: заголовков, ссылок, вывода или всего сразу. Только счёт разметки,
 * без текста: в отчёт идёт форма, а не содержание.
 */
export function aiPostShape(html: string): string {
  const blocks = html.split(/\n\s*\n/).filter((b) => b.trim()).length;
  const bold = boldParts(html).length;
  const links = (html.match(/<a\s+href="/gi) ?? []).length;
  const why = (html.match(/Почему важно/gi) ?? []).length;
  const md = (html.match(/\*\*[^*\n]+\*\*|\[[^\]\n]+\]\(https?:/g) ?? []).length;
  return `знаков ${html.length}, блоков ${blocks}, жирных ${bold}, ссылок ${links}, «Почему важно» ${why}, Markdown ${md}`;
}

/** null — пост дотягивает до выпуска; строка — почему нет. */
export function aiPostTooThin(html: string): string | null {
  const n = aiPostMaterials(html).length;
  if (n >= AI_POST_MIN_MATERIALS) return null;
  return `в посте ${n} полных материалов (заголовок, содержательный текст, ссылка) из ${AI_POST_MIN_MATERIALS} нужных`;
}

/**
 * Дата выпуска по Камчатке. Вечерний прогон стартует после 12:00 UTC, а
 * это уже следующие сутки на Камчатке: пост 26.09 выходил с шапкой «25
 * сентября», потому что дату брали по часам сервера.
 */
export function kamchatkaDate(now: Date, opts: Intl.DateTimeFormatOptions): string {
  return now.toLocaleDateString('ru-RU', { ...opts, timeZone: 'Asia/Kamchatka' });
}
