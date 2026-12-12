/**
 * lib/leads/ai-link-mark.ts — метка в ссылках на Ведар, которые человек
 * получает из ответа Кузьмича в Telegram, MAX и ИИ-агенту по A2A (#4237,
 * третья часть; слово владельца 11.12 «4237»).
 *
 * ── Повод ──────────────────────────────────────────────────────────────────
 *
 * Заявка с формы сайта знает, откуда человек пришёл в этом визите
 * (lib/leads/visit-source, #4260): домен страницы-источника и метки ссылки.
 * Ссылка из ответа Кузьмича в мессенджере источника не несла: встроенный
 * браузер Telegram и MAX адрес чата не передаёт, и заявка по такой ссылке
 * выглядела как «сайт, источник визита не записан». Канал, ради которого
 * строится Ведар, учёт не видел.
 *
 * ── Что делает ─────────────────────────────────────────────────────────────
 *
 * В адрес vedarai.ru из текста ответа добавляется один параметр
 * `utm_source=<канал>`. Трекер визита (hooks/useSourceTracker) его запоминает,
 * форма кладёт в заявку, а строка «Откуда» называет словами (`aiLinkWords`).
 *
 *  - Один параметр и без «&»: Telegram и MAX отправляют ответ с разметкой
 *    HTML, и «&» в тексте там — начало сущности. Сообщение с ним не проходит
 *    разбор, и ответ уходит запасным путём без ссылок-названий туров.
 *  - Адрес, где параметры уже есть, не трогается: метка добавила бы «&», а
 *    повторная метка — второй источник в одном адресе.
 *  - Переход MCP (`/mcp/h/<ключ>`) и `/api/` не трогаются: у перехода своя
 *    подписанная метка (lib/mcp/handoff), а `/api/` — не страница.
 *  - Метка — признак ссылки, а не входа заявки. Поставить её в адрес может
 *    кто угодно, поэтому строка «Откуда» говорит «по метке ссылки», а вход
 *    (`entry`) по-прежнему пишет только граница вызова (#3157).
 *
 * Чат Кузьмича на сайте ссылки не метит: человек уже на сайте, и источник
 * его визита записан при первом заходе.
 */

export type AiLinkChannel = 'telegram' | 'max' | 'a2a';

/** Значение `utm_source` по каналу ответа. */
export const AI_LINK_SOURCE: Readonly<Record<AiLinkChannel, string>> = {
  telegram: 'kuzmich-telegram',
  max: 'kuzmich-max',
  a2a: 'kuzmich-a2a',
};

/** Метка ссылки словами — для строки «Откуда» и уведомления о заявке. */
const AI_LINK_WORDS: Readonly<Record<string, string>> = {
  [AI_LINK_SOURCE.telegram]: 'от Кузьмича в Telegram',
  [AI_LINK_SOURCE.max]: 'от Кузьмича в MAX',
  [AI_LINK_SOURCE.a2a]: 'от Кузьмича через ИИ-агента по A2A',
};

/** «от Кузьмича в Telegram» для своей метки; чужая или пустая — null. */
export function aiLinkWords(utmSource: string | null | undefined): string | null {
  if (!utmSource) return null;
  return Object.prototype.hasOwnProperty.call(AI_LINK_WORDS, utmSource) ? AI_LINK_WORDS[utmSource] : null;
}

/**
 * Кандидат в адрес Ведара в тексте: схема, хост и всё до пробела, кавычки,
 * скобки или угловой скобки — так адрес не захватывает разметку `<a href="…">`
 * и Markdown `[…](…)` вокруг себя. Похожий хост («vedarai.ru.evil.example»)
 * сюда попадает и отсеивается строгой проверкой в `markAiLink`. Знак перед
 * схемой — отдельной группой, а не просмотром назад: модуль доходит до
 * браузера (трекер визита читает `aiLinkWords`), а старые браузеры просмотра
 * назад не знают (сторож tests/unit/client-regex-no-lookbehind.test.tsx).
 */
const SITE_URL_RE = /(^|[^A-Za-z0-9])(https?:\/\/(?:www\.)?vedarai\.ru[^\s<>"'«»()[\]{}|\\^`*]*)/gi;
/**
 * Знаки после адреса, которые в адрес не входят: конец фразы («…маршрут.»,
 * «…здесь:») и закрывающее выделение Markdown (`_…_`, `~…~`). Звёздочка
 * (`**…**`) в адрес не попадает вовсе (Bugbot, #4282): иначе метка вставала
 * после неё, и Telegram, превращая выделение в разметку, ломал ссылку.
 */
const TRAILING_PUNCT_RE = /[.,;:!?…_~]+$/;
/** Пути, которые метка не трогает. */
const SKIP_PATH_RE = /^\/(?:mcp\/h\/|api\/)/i;

/** Один адрес с меткой канала; адрес не Ведара, с параметрами или служебный — как был. */
export function markAiLink(url: string, channel: AiLinkChannel): string {
  const m = /^(https?:\/\/(?:www\.)?vedarai\.ru)(\/[^#]*)?(#.*)?$/i.exec(url);
  if (!m) return url;
  const path = m[2] ?? '/';
  if (path.includes('?') || SKIP_PATH_RE.test(path)) return url;
  return `${m[1]}${path}?utm_source=${AI_LINK_SOURCE[channel]}${m[3] ?? ''}`;
}

/** Все адреса Ведара в тексте ответа — с меткой канала. */
export function markAiLinks(text: string, channel: AiLinkChannel): string {
  return text.replace(SITE_URL_RE, (_all, before: string, found: string) => {
    const tail = TRAILING_PUNCT_RE.exec(found)?.[0] ?? '';
    const url = tail ? found.slice(0, -tail.length) : found;
    return `${before}${markAiLink(url, channel)}${tail}`;
  });
}
