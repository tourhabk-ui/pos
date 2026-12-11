/**
 * lib/notifications/telegram-html.ts — разметка Telegram HTML, которую Bot API
 * примет. ОДНА реализация на всех отправителей.
 *
 * 05.09, пост в ИИ-канал не ушёл: `Bot API 400: can't parse entities: Can't
 * find end tag corresponding to start tag "blockquote"`. Отправитель резал
 * текст вслепую — `text.substring(0, 4096)` — и хвостовой `</blockquote>`
 * отвалился. Так резали ЧЕТЫРЕ отправителя в разных файлах, каждый со своим
 * потолком (4000 или 4096), и ни один не смотрел, что режет.
 *
 * Правило: срез идёт по границе слова ВНЕ тега, а всё, что осталось открытым,
 * закрывается в обратном порядке. Лишний закрывающий тег без пары
 * выбрасывается. Итог всегда сбалансирован, и его видимый текст влезает в
 * потолок: Bot API считает потолок после разбора разметки, без тегов
 * («characters after entities parsing»). Закрывающие теги, дописанные
 * починкой, длину с тегами могут вывести за потолок — видимую нет.
 *
 * 06.09, тот же канал, ДРУГАЯ ошибка: `Bot API 400: can't parse entities:
 * Unclosed start tag at byte offset 381`. Теги здесь были сбалансированы —
 * дело в голом `<` внутри ТЕКСТА: разборщик Bot API принимает его за начало
 * тега и ищет закрывающую скобку до конца сообщения. Поэтому текст между
 * тегами экранируется (`<` → `&lt;`, одинокий `&` → `&amp;`), а сами теги не
 * трогаются. Первая починка балансировала теги и этот случай пропускала.
 *
 * 06.09, третий случай — виден глазами в канале: выпуск заканчивался строкой
 * ``` . Модель обернула ответ в markdown-ограждение, а Telegram HTML о
 * backtick'ах не знает и печатает их как есть. Ограждение снимается здесь же:
 * оно приходит от модели, а через эту функцию проходят ВСЕ отправители.
 *
 * Телеграм знает ограниченный набор тегов (parse_mode=HTML): b/strong, i/em,
 * u/ins, s/strike/del, span (только class="tg-spoiler"), tg-spoiler, a, code,
 * pre, blockquote (с expandable), tg-emoji. Незнакомый тег Bot API тоже не
 * примет — он попадает в диагноз, а не чинится молча: незнакомый тег значит,
 * что модель нарушила формат, и об этом надо знать.
 */

const TELEGRAM_TAGS = new Set([
  'b', 'strong', 'i', 'em', 'u', 'ins', 's', 'strike', 'del',
  'span', 'tg-spoiler', 'a', 'code', 'pre', 'blockquote', 'tg-emoji',
]);

/** Лимит sendMessage в Bot API. */
export const TELEGRAM_TEXT_LIMIT = 4096;

/**
 * Лимит ПОДПИСИ к фото (sendPhoto, sendMediaGroup) — вчетверо меньше.
 *
 * Отдельная константа, потому что подписи резались ВСЛЕПУЮ (`caption.slice(0,
 * 1024)`) в обход этого модуля: и балансировка тегов, и экранирование голого
 * `<` до них не доходили. Ровно тот дефект, из-за которого дважды не уходил
 * пост в ИИ-канал, — просто на другом отправителе.
 */
export const TELEGRAM_CAPTION_LIMIT = 1024;

const TAG_RX = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)(\s[^<>]*)?>/g;

interface TagToken { start: number; end: number; closing: boolean; name: string; raw: string }

/**
 * Строка-ограждение markdown: ``` сама по себе или с языком (```html).
 * Только ЦЕЛАЯ строка: тройной backtick посреди фразы — часть текста, и
 * выкусывать его из середины значило бы портить чужой смысл.
 */
const FENCE_LINE = /^[ \t]*`{3,}[a-zA-Z0-9_-]*[ \t]*$/;

/** Ограждение прочь. Пустых строк на его месте не остаётся. */
export function stripCodeFence(text: string): string {
  return String(text ?? '')
    .split('\n')
    .filter((l) => !FENCE_LINE.test(l))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Сущность, которую разбирать не надо: `&amp;`, `&#8212;`, `&#x2014;`. */
const ENTITY = /&(?:[a-zA-Z][a-zA-Z0-9]{1,7}|#\d{1,6}|#[xX][0-9a-fA-F]{1,6});/;

/**
 * Экранирует ТЕКСТ между тегами: голый `<` Bot API читает как начало тега.
 * Сущности сохраняются как есть — иначе `&amp;` превратился бы в `&amp;amp;`
 * (то самое двойное экранирование, от которого стоит сторож html-entities).
 */
function escapeText(chunk: string): string {
  return chunk
    .replace(new RegExp(`&(?!${ENTITY.source.slice(1)})`, 'g'), '&amp;')
    .replace(/</g, '&lt;');
}

/**
 * Голый `<` вне тега — есть или нет. Позиции тегов известны, значит всё
 * остальное `<` в тексте.
 */
function strayAngle(text: string): boolean {
  const spans = tokens(text);
  let i = text.indexOf('<');
  while (i !== -1) {
    if (!spans.some((t) => t.start === i)) return true;
    i = text.indexOf('<', i + 1);
  }
  return false;
}

/**
 * Текст между тегами — экранированным, теги — как были.
 *
 * Незнакомые теги остаются нетронутыми намеренно: их называет
 * `telegramHtmlIssue`, и решение по ним принимает вызывающий. Экранировать их
 * значило бы молча превращать нарушение формата в видимый мусор.
 */
export function escapeStrayMarkup(text: string): string {
  const src = String(text ?? '');
  let out = '';
  let pos = 0;
  for (const t of tokens(src)) {
    out += escapeText(src.slice(pos, t.start));
    out += t.raw;
    pos = t.end;
  }
  return out + escapeText(src.slice(pos));
}

function tokens(text: string): TagToken[] {
  const out: TagToken[] = [];
  for (const m of text.matchAll(TAG_RX)) {
    out.push({
      start: m.index ?? 0,
      end: (m.index ?? 0) + m[0].length,
      closing: m[1] === '/',
      name: m[2].toLowerCase(),
      raw: m[0],
    });
  }
  return out;
}

/**
 * Что не так с разметкой — словами, или null, если Bot API её примет.
 * Судит три вещи: незнакомый тег, закрывающий без открывающего, открытый без
 * закрывающего. Диагноз, а не починка: чинит `repairTelegramHtml`.
 */
export function telegramHtmlIssue(text: string): string | null {
  if (strayAngle(text)) return 'голый < в тексте: Bot API примет его за начало тега';
  const stack: string[] = [];
  for (const t of tokens(text)) {
    if (!TELEGRAM_TAGS.has(t.name)) return `тег <${t.name}> Telegram не знает`;
    if (!t.closing) { stack.push(t.name); continue; }
    const top = stack[stack.length - 1];
    if (top !== t.name) {
      return top
        ? `закрывающий </${t.name}> при открытом <${top}>`
        : `закрывающий </${t.name}> без открывающего`;
    }
    stack.pop();
  }
  if (stack.length > 0) return `не закрыт <${stack[stack.length - 1]}>`;
  return null;
}

/**
 * Срезать под потолок Bot API и сбалансировать теги.
 *
 * Срез — по последнему пробелу ВНЕ тега перед потолком, с запасом под
 * закрывающие теги (`cutPointBefore`). Оставшиеся открытые теги закрываются
 * в обратном порядке, закрывающие без пары выбрасываются. Незнакомые теги НЕ
 * трогаются: их называет `telegramHtmlIssue`, и решение о них принимает
 * вызывающий.
 *
 * Режется только текст, который длиннее потолка и до починки, и после неё.
 * Потолок Bot API считается по тексту после разбора разметки, без тегов:
 * закрывающие теги, которые допишет починка, видимого текста не удлиняют, и
 * текст в потолке ради них не режется. Лишние закрывающие теги починка
 * выбрасывает — текст, который после этого влез, тоже не режется (11.12).
 */
export function repairTelegramHtml(text: string, limit: number = TELEGRAM_TEXT_LIMIT): string {
  // Экранирование ПЕРЕД срезом, а не после: `<` вырастает в четыре знака, и
  // после среза итог перестал бы влезать в потолок.
  const src = escapeStrayMarkup(stripCodeFence(text));
  const whole = balanceTags(src, false);
  if (src.length <= limit || whole.length <= limit) return whole;
  // Запас под хвост закрывающих тегов: `</blockquote>` — 13 знаков, глубина
  // вложенности в живых постах не больше трёх.
  const reserve = 48;
  const cut = cutPointBefore(src, Math.max(0, limit - reserve));
  return balanceTags(src.slice(0, cut), cut < src.length);
}

/**
 * Где резать текст, чтобы срез лёг не дальше `end`: не внутри тега, не
 * внутри `&…;`, не между половинами суррогатной пары, по границе слова, если
 * она близко.
 *
 * Граница слова сама может лечь внутрь тега — на пробел в `<a href=…>` или
 * `<blockquote expandable>`. Тогда срез уходит и от неё к началу тега. До
 * 11.12 этого шага не было: срез в тексте длинной ссылки оставлял обломок
 * `<a`, Bot API отклонял такую разметку целиком, а после второй починки
 * читатель видел «<a…» текстом.
 */
export function cutPointBefore(text: string, end: number): number {
  let cut = markupStartAround(text, end);
  const boundary = Math.max(text.lastIndexOf(' ', cut), text.lastIndexOf('\n', cut));
  if (boundary > cut - 200 && boundary > 0) cut = markupStartAround(text, boundary);
  // Эмодзи и прочие знаки вне BMP — пара кодовых единиц: половина пары
  // перед «…» дошла бы до читателя знаком «�».
  const before = text.charCodeAt(cut - 1);
  if (cut > 0 && before >= 0xd800 && before <= 0xdbff) cut -= 1;
  return cut;
}

/**
 * Собрать текст, выбрасывая закрывающие теги без пары, и закрыть открытые в
 * обратном порядке. `cut` — текст обрезан: перед закрывающими встаёт «…».
 */
function balanceTags(body: string, cut: boolean): string {
  const stack: string[] = [];
  let out = '';
  let pos = 0;
  for (const t of tokens(body)) {
    out += body.slice(pos, t.start);
    pos = t.end;
    if (!TELEGRAM_TAGS.has(t.name)) { out += t.raw; continue; }
    if (!t.closing) { stack.push(t.name); out += t.raw; continue; }
    const idx = stack.lastIndexOf(t.name);
    if (idx === -1) continue;                        // лишний закрывающий — выбросить
    // Закрыть всё, что открыто поверх него (перекрёстные теги Bot API не примет).
    while (stack.length > idx + 1) out += `</${stack.pop()}>`;
    stack.pop();
    out += t.raw;
  }
  out += body.slice(pos);
  out = out.replace(/\s+$/, '');
  if (cut) out += '…';
  while (stack.length > 0) out += `</${stack.pop()}>`;
  return out;
}

const ENTITY_AT_START = new RegExp(`^${ENTITY.source}`);

/**
 * Начало тега или сущности (`&amp;`), внутри которых лежит позиция `at`;
 * сама `at`, если она вне разметки. Для среза сырого текста: обломок `<a`
 * или `&am` починка показала бы читателю текстом.
 *
 * Тег узнаётся тем же правилом, что у починки (`TAG_RX`). Голый `<` и
 * одинокий `&` — текст: срез после них починка экранирует, а не ломает.
 * Поэтому они срез не двигают, сколько бы ни стояли от него (ревью 10.12:
 * «t < -25 °C» в начале поста уводил срез к себе, и тело теряло 50 знаков).
 */
export function markupStartAround(text: string, at: number): number {
  for (const t of tokens(text)) {
    if (t.start >= at) break;
    if (t.end > at) return t.start;
  }
  const amp = text.lastIndexOf('&', at - 1);
  if (amp !== -1) {
    const entity = ENTITY_AT_START.exec(text.slice(amp, amp + 12));
    if (entity && amp + entity[0].length > at) return amp;
  }
  return at;
}

/**
 * Разбить длинный текст на НЕСКОЛЬКО сообщений вместо обрезки.
 *
 * ── Что было сломано (15.09) ───────────────────────────────────────────────
 *
 * Владелец прислал дайджест 15.09, оборванный на полуслове: «Go-харнесс,
 * превращающий любой сай». Так и работало: `repairTelegramHtml` режет под
 * потолок Bot API, ставит «…» — и на этом всё. Второго сообщения не было, и
 * ХВОСТ ВЫПУСКА НЕ ДОХОДИЛ ДО ЧИТАТЕЛЯ ВОВСЕ.
 *
 * Обрезка была заведена от другой беды — от `Bot API 400: can't parse
 * entities` (05-06.09), когда пост не уходил целиком. На фоне немоты канала
 * усечённый выпуск был улучшением, и цена его тогда не обсуждалась. Но она
 * есть: выпуск собирают пятнадцать источников, судья вычёркивает
 * неподтверждённое, модель синтезирует — и половина этой работы гасится
 * молчанием на 4096-м знаке.
 *
 * Хуже самой потери то, что её никто не считал. Прогон писался `success`,
 * `digest_sent: true`, в журнале — ни поля о длине, ни о числе частей.
 * Единственным свидетельством был символ «…», который видит человек в
 * телефоне и не видит ни один сторож. Ровно правило 10.09: объявленный исход
 * («выпуск ушёл») без источника, который бы это держал.
 *
 * ── Почему части, а не больший потолок ─────────────────────────────────────
 *
 * Потолка больше 4096 у Bot API нет. Значит либо части, либо потеря; третьего
 * нет. Части нумеруются вслух («2/3»), потому что сообщение, пришедшее без
 * начала, читается как сбой, а не как продолжение.
 *
 * ── Открытые теги переезжают в следующую часть ─────────────────────────────
 *
 * Разрыв посреди `<blockquote>` даёт две негодные половины: первую Bot API не
 * примет (тег не закрыт), вторая начнётся с осиротевшего `</blockquote>`.
 * Поэтому на срезе открытые теги закрываются, а в начале следующей части
 * открываются заново — ровно те же и в том же порядке.
 *
 * Потолок частей есть (`maxParts`): модель может вернуть что угодно, и слать
 * в канал двадцать сообщений подряд — не доставка, а флуд. Когда потолок
 * достигнут, остаток ОБЪЯВЛЯЕТСЯ числом (`splitTelegramHtmlReport`), а не
 * гасится молча: «не поместилось» обязано быть состоянием, а не тишиной.
 */
export interface TelegramSplit {
  parts: string[];
  /** Сколько знаков исходника не поместилось ни в одну часть. 0 — влезло всё. */
  droppedChars: number;
}

export const TELEGRAM_MAX_PARTS = 5;

export function splitTelegramHtmlReport(
  text: string,
  limit: number = TELEGRAM_TEXT_LIMIT,
  maxParts: number = TELEGRAM_MAX_PARTS,
): TelegramSplit {
  let src = escapeStrayMarkup(stripCodeFence(text)).replace(/\s+$/, '');
  if (src.length === 0) return { parts: [], droppedChars: 0 };
  if (src.length <= limit && telegramHtmlIssue(src) === null) {
    return { parts: [src], droppedChars: 0 };
  }

  const parts: string[] = [];
  let pos = 0;
  // Переносятся ЦЕЛЫЕ открывающие теги, а не их имена: `<a href="...">`,
  // переоткрытый как `<a>`, перестаёт быть ссылкой, а `<blockquote
  // expandable>` теряет сворачивание. Имя достаточно только для закрытия.
  let carry: OpenTag[] = [];

  while (pos < src.length && parts.length < maxParts) {
    // Остались одни теги без текста (ссылка без подписи): читателю отправлять
    // нечего, а часть без текста Bot API не примет.
    if (!hasVisibleText(src.slice(pos))) { pos = src.length; break; }
    // Запас под открывающий префикс, хвост закрывающих тегов и подпись части.
    const prefix = carry.map((t) => t.raw).join('');
    const reserve = 64 + prefix.length;
    const room = Math.max(1, limit - reserve);
    const last = parts.length === maxParts - 1;

    // Тег, который занимает больше половины места части (ссылка с адресом в
    // тысячи знаков, любой тег при малом потолке), разворачивается: открывающий
    // и его закрывающий выбрасываются, текст между ними остаётся. Целиком такой
    // тег не влезает или, переоткрытый в следующей части, оставляет ей
    // несколько знаков; срез внутри него давал обломок `<a href=…` без `>` —
    // Bot API отклонял часть, а хвост адреса шёл текстом в следующую
    // (ревью 11.12). Ссылка теряет адрес, читатель — ничего из текста.
    const head = tagAt(src, pos);
    if (head && !head.closing && head.raw.length > room / 2) {
      src = unwrapTag(src, head);
      continue;
    }

    let cut = pos + room >= src.length ? src.length : pos + room;
    if (cut < src.length) {
      // Срез не внутри тега и не внутри `&…;`. Разметка, начатая до этой
      // части, срез не двигает: иначе часть вышла бы пустой и разбивка
      // встала бы на месте до потолка частей.
      const markup = markupStartAround(src, cut);
      if (markup > pos) cut = markup;
      // Место меньше сущности (`&amp;` при месте в 1–4 знака): она уходит в
      // эту часть целиком — разрезанная, она дошла бы обломком `&am`.
      else if (markup < cut) cut = markupEnd(src, markup);
      // По границе абзаца, если она близко; иначе по слову. Абзац лучше:
      // выпуск состоит из разделов, и рвать их по живому незачем.
      const para = src.lastIndexOf('\n\n', cut);
      const nl = src.lastIndexOf('\n', cut);
      const ws = src.lastIndexOf(' ', cut);
      const boundary = para > pos + room / 2 ? para : Math.max(nl, ws);
      // Пробел бывает и внутри тега (`<a href=…>`): срез по нему оставлял
      // обломок `<a` в конце части (Bot API отклонял её) и `href="…">`
      // текстом в начале следующей (11.12). Тогда срез — у начала тега, но
      // только если до него в части есть текст: иначе часть вышла бы `<b></b>`.
      const start = boundary > pos ? markupStartAround(src, boundary) : pos;
      if (hasVisibleText(src.slice(pos, start))) cut = start;
      // Эмодзи — пара кодовых единиц: половины пары по разные стороны среза
      // читатель увидел бы двумя знаками «�». Срез встаёт перед парой, а при
      // месте в один знак пара уходит в часть целиком.
      const before = src.charCodeAt(cut - 1);
      if (before >= 0xd800 && before <= 0xdbff) cut += cut - 1 > pos ? -1 : 1;
      // Каждый срез дальше начала части — иначе цикл ниже встал бы на месте:
      // кусок из одних тегов идёт без новой части и без потолка частей.
      cut = Math.max(cut, pos + 1);
    }

    // Кусок из одних тегов (закрывающий `</code>` переоткрытого тега перед
    // следующим блоком) частью не уходит: Bot API не примет сообщение без
    // текста. Закрывающие снимают переоткрытые, открывающие переедут дальше.
    if (cut < src.length && !hasVisibleText(src.slice(pos, cut))) {
      carry = balanceSlice(src.slice(pos, cut), carry).open;
      pos = cut;
      while (pos < src.length && /\s/.test(src[pos]!)) pos++;
      continue;
    }

    let piece = partOf(src.slice(pos, cut), carry, last && cut < src.length);
    // После среза остались одни теги без текста (закрывающий `</a>`) — они
    // уходят в эту часть, а не отдельным сообщением без текста.
    if (cut < src.length && !hasVisibleText(src.slice(cut))) {
      const whole = partOf(src.slice(pos), carry, false);
      if (prefix.length + whole.text.length <= limit) { piece = whole; cut = src.length; }
    }
    parts.push(`${prefix}${piece.text}`);
    carry = piece.open;
    pos = cut;
    while (pos < src.length && /\s/.test(src[pos]!)) pos++;
  }

  return { parts, droppedChars: src.length - pos };
}

/** Часть выпуска без префикса переоткрытых тегов: тело, «…» и закрывающие. */
function partOf(chunk: string, carry: readonly OpenTag[], cut: boolean): { text: string; open: OpenTag[] } {
  const { body, open } = balanceSlice(chunk, carry);
  const closing = open.map((t) => `</${t.name}>`).reverse().join('');
  return { text: `${body}${cut ? '…' : ''}${closing}`, open };
}

/** Конец тега или сущности, которые начинаются с `start` (`markupStartAround`). */
function markupEnd(text: string, start: number): number {
  const tag = tagAt(text, start);
  if (tag) return tag.end;
  const entity = ENTITY_AT_START.exec(text.slice(start, start + 12));
  return entity ? start + entity[0].length : start + 1;
}

/** Тег, который начинается ровно с позиции `at`, или null. */
function tagAt(text: string, at: number): TagToken | null {
  const rx = new RegExp(TAG_RX.source, 'y');
  rx.lastIndex = at;
  const m = rx.exec(text);
  if (!m) return null;
  return { start: at, end: at + m[0].length, closing: m[1] === '/', name: m[2].toLowerCase(), raw: m[0] };
}

/**
 * Текст без открывающего тега `open` и его закрывающего: пара ищется с учётом
 * вложенных тегов того же имени. Закрывающего нет — выбрасывается только
 * открывающий.
 */
function unwrapTag(text: string, open: TagToken): string {
  let depth = 1;
  for (const t of tokens(text)) {
    if (t.start < open.end || t.name !== open.name) continue;
    depth += t.closing ? -1 : 1;
    if (depth === 0) {
      return text.slice(0, open.start) + text.slice(open.end, t.start) + text.slice(t.end);
    }
  }
  return text.slice(0, open.start) + text.slice(open.end);
}

/** Есть ли в куске текст, который увидит читатель, а не одни теги и пробелы. */
function hasVisibleText(chunk: string): boolean {
  return chunk.replace(TAG_RX, '').trim().length > 0;
}

/**
 * Кусок текста с выброшенными закрывающими без пары; возвращает ещё и список
 * тегов, оставшихся открытыми, — их закрывает вызывающий и переоткрывает в
 * следующей части.
 */
interface OpenTag { name: string; raw: string }

function balanceSlice(chunk: string, inherited: readonly OpenTag[]): { body: string; open: OpenTag[] } {
  const stack: OpenTag[] = [...inherited];
  let out = '';
  let pos = 0;
  for (const t of tokens(chunk)) {
    out += chunk.slice(pos, t.start);
    pos = t.end;
    if (!TELEGRAM_TAGS.has(t.name)) { out += t.raw; continue; }
    if (!t.closing) { stack.push({ name: t.name, raw: t.raw }); out += t.raw; continue; }
    const idx = stack.map((o) => o.name).lastIndexOf(t.name);
    if (idx === -1) continue;
    while (stack.length > idx + 1) out += `</${stack.pop()!.name}>`;
    stack.pop();
    out += t.raw;
  }
  out += chunk.slice(pos);
  return { body: out.replace(/\s+$/, ''), open: stack };
}
