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
 *    ещё материал, если есть суть. Тело — новая конкретика, не повтор
 *    заголовка, не дата/источник и не заглушка «текста нет»; первое
 *    предложение-заглушка бракует весь блок. Тело кончается законченным
 *    предложением. Заголовок со ссылкой без текста, обрывок на полуслове
 *    или тело из одного заголовка — не материал;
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
 * Минимум видимых знаков новой сути в теле (без слов заголовка, дат,
 * имён источников и служебных пометок). Два коротких предложения обычно
 * проходят; заголовок со ссылкой и одной репликой «Новость.», повтор
 * заголовка с датой или заглушка «текст недоступен» — нет.
 */
export const AI_POST_MIN_BODY_CHARS = 40;

/** Минимум новых содержательных слов, которых нет в заголовке. */
export const AI_POST_MIN_NEW_WORDS = 6;

/** Выделенные фрагменты блока: <b> и <strong> — одно и то же для Telegram. */
function boldParts(block: string): RegExpMatchArray[] {
  return [...block.matchAll(/<(b|strong)>([\s\S]*?)<\/\1>/g)];
}

/**
 * Регистр, пунктуация и пробелы не различают повтор заголовка.
 * Версии вроде 3.0 / 0.5.1 остаются одним словом: иначе «3.0» распадается
 * на «3» и «0», а точка между ними становится ложным «предложением».
 */
const VERSION_DOT = '\u2219';

export function normalizeComparableText(text: string): string {
  const protectedVersions = text.toLowerCase().replace(/\d+(?:\.\d+)+/g, (m) => m.replace(/\./g, VERSION_DOT));
  return protectedVersions
    .replace(/[^\p{L}\p{N}\u2219]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(new RegExp(VERSION_DOT, 'g'), '.');
}

/**
 * Тело кончается законченным предложением: `.!?…` или `...`,
 * после них можно закрывающую кавычку или скобку (и наоборот: `».`).
 */
export function endsWithFinishedSentence(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  const endsEllipsis = /(?:…|\.\.\.)[»“”"')\]]*$/u.test(t);
  if (endsEllipsis) {
    const start = t.replace(/^[«»“”"'(\[]+/u, '');
    // Обрывок: «…которая позволяет запускать…» или фраза со строчной.
    // Законченное «Компания пока молчит…» начинается с заглавной.
    if (/^(?:…|\.\.\.)/u.test(start) || /^\p{Ll}/u.test(start)) return false;
  }
  return /(?:[.!?…]|\.\.\.)[»“”"')\]]*$/u.test(t)
    || /[»“”"')\]]+(?:[.!?…]|\.\.\.)$/u.test(t);
}

type TextToken = { kind: 'word' | 'sep'; raw: string; norm?: string };

function tokenizeText(text: string): TextToken[] {
  const out: TextToken[] = [];
  const rx = /\d+(?:\.\d+)+|(\p{L}|\p{N})+|[^\p{L}\p{N}]+/gu;
  let m: RegExpExecArray | null;
  while ((m = rx.exec(text)) !== null) {
    if (/^\d+(?:\.\d+)+$/.test(m[0]) || /^[\p{L}\p{N}]+$/u.test(m[0])) {
      out.push({ kind: 'word', raw: m[0], norm: m[0].toLowerCase() });
    } else {
      out.push({ kind: 'sep', raw: m[0] });
    }
  }
  return out;
}

function rebuildTokens(tokens: TextToken[], drop: Set<number>): string {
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
  // Точка могла стоять после вычеркнутого слова заголовка в конце фразы
  // («…с кэшем промптов.» при заголовке, где есть «промптов»).
  let trail = '';
  for (let i = lastKept + 1; i < tokens.length; i++) {
    if (tokens[i].kind === 'word' && !drop.has(i)) break;
    if (tokens[i].kind === 'sep') trail += tokens[i].raw;
  }
  const punct = trail.match(/(?:[.!?…]|\.\.\.)[»“”"')\]]*/u)?.[0]
    ?? trail.match(/[»“”"')\]]+(?:[.!?…]|\.\.\.)/u)?.[0]
    ?? '';
  return (out + punct).replace(/\s+/g, ' ').trim();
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
  return rebuildTokens(tokens, drop);
}

/** Вычитает из тела каждое слово заголовка (не только точную фразу целиком). */
export function stripHeadlineWords(text: string, title: string): string {
  const titleWords = new Set(normalizeComparableText(title).split(' ').filter(Boolean));
  if (titleWords.size === 0) return text.replace(/\s+/g, ' ').trim();
  const tokens = tokenizeText(text);
  const drop = new Set<number>();
  tokens.forEach((t, i) => {
    if (t.kind === 'word' && t.norm && titleWords.has(t.norm)) drop.add(i);
  });
  if (drop.size === 0) return text.replace(/\s+/g, ' ').trim();
  return rebuildTokens(tokens, drop);
}

const KNOWN_SOURCE_NAMES = [
  'Hacker News', 'Reddit', 'GitHub', 'arXiv', 'Hugging Face', 'Simon Willison',
  'MarkTechPost', 'Product Hunt', 'Google AI', 'DeepMind', 'OpenAI',
  'Habr AI', 'Habr', 'TechCrunch', 'The Verge', 'Cursor changelog', 'HN',
];

const FILLER_PHRASES = [
  'дата публикации',
  'подробности по ссылке',
  'по ссылке',
  'в источнике',
  'в заголовке',
  'источник',
];

function cleanStrippedPunct(text: string): string {
  let t = text.replace(/\(\s*\)/g, ' ').replace(/\{\s*\}/g, ' ').replace(/\[\s*\]/g, ' ');
  // Одиночные разделители в середине («режим : агент», «. .»), конечную точку не трогаем.
  t = t.replace(/(?<=\S)\s+[.,;:]+\s+(?=\S)/g, ' ');
  t = t.replace(/^[:;.,\-–—()\s]+/g, '');
  return t.replace(/\s+/g, ' ').trim();
}

function stripDatesSourcesFiller(text: string): string {
  let t = text.replace(/\b\d{4}-\d{2}-\d{2}\b/g, ' ');
  t = t.replace(/\b\d{1,2}\.\d{1,2}\.\d{2,4}\b/g, ' ');
  for (const phrase of [...KNOWN_SOURCE_NAMES, ...FILLER_PHRASES]) {
    t = stripNormalizedPhrase(t, phrase);
  }
  return cleanStrippedPunct(t);
}

/**
 * Первое предложение, в котором есть буквы. Пустые куски из точек после
 * вычета «3.0» и даты («. .») предложением не считаются.
 */
export function firstSentence(text: string): string {
  let rest = cleanStrippedPunct(text);
  while (rest) {
    const m = rest.match(/^.+?(?:[.!?…]|\.\.\.)(?:[»“”"')\]]+)?/u);
    const sent = (m ? m[0] : rest).trim();
    if (/\p{L}/u.test(sent)) return sent;
    rest = cleanStrippedPunct(rest.slice(sent.length));
  }
  return '';
}

/**
 * Явный дисклеймер отсутствия сведений о самой новости в начале тела.
 * Обычные фразы («данных больше нет», «был недоступен», «только заголовок
 * письма») не подходят. Пересказ другими словами («не поделилась деталями»,
 * «известно лишь название») тоже не ловим: это эвристика, не полный фильтр.
 */
// \b в JS не видит кириллицу как слово — границы через \p{L}\p{N}.
const EMPTY_FIRST_SENTENCE_RX = new RegExp(
  [
    '^нет\\s+(?:подробност(?:ей|и)|деталей|данных|информации)',
    '^(?:подробност(?:ей|и)|деталей|данных|информации)(?![\\p{L}\\p{N}]).{0,40}?\\s+(?:пока\\s+)?нет(?![\\p{L}\\p{N}])',
    '(?<![\\p{L}\\p{N}])(?:подробност(?:и|ей)|детал(?:и|ей))(?![\\p{L}\\p{N}]).{0,20}?\\s+не\\s+раскрыва',
    '(?:в\\s+источнике|в\\s+материале|в\\s+статье|опубликован\\w*)\\s+.{0,30}?только\\s+(?:заголовок|название)',
    'только\\s+(?:заголовок|название)\\s+(?:релиза|новости|материала|статьи|публикации)',
    '(?:текст(?:\\s+статьи|\\s+материала)?|стать[яи]|материал(?:а)?)\\s+.{0,25}?(?:недоступ|не\\s+загруз|не\\s+удалось\\s+получить)',
    'не\\s+удалось\\s+получить\\s+(?:текст|стать|материал)',
    'подробност.{0,20}?по\\s+ссылке',
  ].join('|'),
  'iu',
);

export function firstSentenceIsEmptyDisclaimer(text: string): boolean {
  const sent = firstSentence(text);
  if (!sent) return false;
  EMPTY_FIRST_SENTENCE_RX.lastIndex = 0;
  return EMPTY_FIRST_SENTENCE_RX.test(sent);
}

const CONTENT_STOPWORDS = new Set([
  'и', 'в', 'на', 'с', 'по', 'для', 'от', 'до', 'из', 'о', 'а', 'но', 'или',
  'к', 'у', 'же', 'ли', 'не', 'ни', 'то', 'это', 'как', 'что',
  'the', 'a', 'an', 'of', 'for', 'in', 'to', 'and', 'or', 'on', 'at',
]);

/**
 * Содержательные слова оставшегося тела (уже без заголовка и служебного).
 * Версии (2.1, 0.5.1) и числа из двух и более знаков считаются словами:
 * короткий честный блок «Cursor 2.1 добавил режим ревью…» не должен
 * отваливаться из-за того, что «2.1» распался на «2» и «1». Порог — 6.
 */
export function aiPostNewContentWords(text: string): string[] {
  return normalizeComparableText(text).split(' ').filter((w) => w.length >= 2 && !CONTENT_STOPWORDS.has(w));
}

/**
 * Видимый текст тела блока: без слов заголовка, дат, имён источников,
 * служебных пометок, метки вывода и «Читать →». Если первое предложение —
 * заглушка «сведений нет», тело пустое целиком.
 */
export function aiPostBodyText(block: string, title: string): string {
  let text = stripTags(block);
  // Метку и «Читать →» снимаем до вычитания слов заголовка: иначе стрелка
  // теряется как «не конечный знак», и голое «Читать» остаётся в конце тела.
  text = text.replace(/Почему важно\s*:?/gi, ' ');
  text = text.replace(/Читать\s*→/gi, ' ');
  if (title) {
    const at = text.indexOf(title);
    if (at >= 0) text = text.slice(0, at) + text.slice(at + title.length);
    text = stripHeadlineWords(text, title);
  }
  text = text.replace(/\s+/g, ' ').trim();
  text = text.replace(/\s*Читать\s*$/i, '').trim();
  if (firstSentenceIsEmptyDisclaimer(text)) return '';
  return stripDatesSourcesFiller(text);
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
    const words = aiPostNewContentWords(body);
    if (
      title && href
      && body.length >= AI_POST_MIN_BODY_CHARS
      && words.length >= AI_POST_MIN_NEW_WORDS
      && endsWithFinishedSentence(body)
    ) {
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
