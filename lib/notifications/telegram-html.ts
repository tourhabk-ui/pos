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
  // Начала тегов — множеством: разбивка спрашивает о тексте любой сырой длины
  // (целое меряется видимым текстом), и перебор тегов на каждый `<` стоил
  // минут на сотнях тысяч пустых тегов (проверка 11.12).
  const starts = new Set(tokens(text).map((t) => t.start));
  let i = text.indexOf('<');
  while (i !== -1) {
    if (!starts.has(i)) return true;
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

const TAG_AT = new RegExp(TAG_RX.source, 'y');

/** Тег, который начинается ровно с позиции `at`, или null. */
function tagAt(text: string, at: number): TagToken | null {
  TAG_AT.lastIndex = at;
  const m = TAG_AT.exec(text);
  if (!m) return null;
  return { start: at, end: at + m[0].length, closing: m[1] === '/', name: m[2].toLowerCase(), raw: m[0] };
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
 * Срез — по последнему пробелу ВНЕ тега перед потолком (`cutPointBefore`):
 * не внутри тега и не внутри `&…;`. Оставшиеся открытые теги закрываются
 * в обратном порядке, закрывающие без пары выбрасываются. Незнакомые теги НЕ
 * трогаются: их называет `telegramHtmlIssue`, и решение о них принимает
 * вызывающий.
 *
 * Потолок меряется так же, как его меряет Bot API, — видимым текстом после
 * разбора разметки (`telegramVisibleLength`): тег — ноль знаков, `&amp;` —
 * один. Режется только текст, видимая часть которого длиннее потолка;
 * закрывающие теги, которые допишет починка, его не удлиняют, и место под
 * срезом оставлено только для «…». До 11.12 потолок мерился сырой длиной
 * HTML с запасом в 48 знаков: подпись с двумя ссылками или с десятком `&`
 * Telegram принял бы целиком, а починка её обрезала — у альбома молча.
 *
 * Число сущностей починка не меряет: подпись на части не делится, и подпись
 * сверх `TELEGRAM_MAX_ENTITIES` отклоняет тот, кто её пишет (ручной пост —
 * `entityRefusal`); у подписей из шаблонов сущностей единицы.
 */
export function repairTelegramHtml(text: string, limit: number = TELEGRAM_TEXT_LIMIT): string {
  // Экранирование ПЕРЕД срезом, а не после: срез должен лечь по разметке,
  // которую увидит Bot API.
  const src = escapeStrayMarkup(stripCodeFence(text));
  const whole = balanceTags(src, false);
  if (telegramVisibleLength(whole) <= limit) return whole;
  const cut = cutPointBefore(src, visibleEnd(src, Math.max(0, limit - 1)));
  return balanceTags(src.slice(0, cut), cut < src.length);
}

/**
 * Сущности, которые Bot API разбирает по имени; прочие `&…;` доходят текстом.
 * `Map`, а не объект: имя берётся из текста, и `&valueOf;` в объекте нашёл бы
 * унаследованную функцию — мера стала бы строкой, а срез отдал бы текст длиннее
 * предела (ревью безопасности 11.12).
 */
const NAMED_ENTITY_CHARS: ReadonlyMap<string, number> = new Map([['lt', 1], ['gt', 1], ['amp', 1], ['quot', 1]]);

const ENTITY_AT = new RegExp(ENTITY.source, 'y');

/**
 * Сущность Bot API, которая начинается ровно с `at`: где кончается и сколько
 * видимых знаков из неё выйдет. null — это не сущность Bot API, и `&`
 * читается текстом. Bot API (разбор HTML в tdlib) не разбирает незнакомое
 * имя (`&nbsp;`), шестнадцатеричное число с заглавной `X` (`&#X2014;`), ноль,
 * суррогат и код от 0x10FFFF (`&#x10FFFF;`) — такие считаются как текст.
 * Ошибка в эту сторону недосчитала бы подпись (проверка 11.12), поэтому
 * сомнительное считается текстом: так мера не меньше счёта Telegram.
 */
function entityAt(text: string, at: number): { end: number; chars: number } | null {
  ENTITY_AT.lastIndex = at;
  const m = ENTITY_AT.exec(text);
  if (!m) return null;
  const body = m[0].slice(1, -1);
  const end = at + m[0].length;
  if (body[0] !== '#') {
    const chars = NAMED_ENTITY_CHARS.get(body);
    return chars === undefined ? null : { end, chars };
  }
  if (body[1] === 'X') return null;
  const code = body[1] === 'x' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
  if (!(code > 0 && code < 0x10ffff) || (code >= 0xd800 && code <= 0xdfff)) return null;
  return { end, chars: String.fromCodePoint(code).length };
}

/**
 * Проход по тексту слева направо, пока видимых знаков не больше `budget`.
 * `index` — где проход остановился (всегда на границе тега, сущности и
 * единицы текста), `chars` — сколько видимых знаков до неё.
 */
function scanVisible(text: string, budget: number): { index: number; chars: number } {
  let chars = 0;
  let i = 0;
  while (i < text.length) {
    const c = text.charCodeAt(i);
    let width = 1;
    let next = i + 1;
    if (c === 60) {
      const tag = tagAt(text, i);
      if (tag) { width = 0; next = tag.end; }
    } else if (c === 38) {
      const entity = entityAt(text, i);
      if (entity) { width = entity.chars; next = entity.end; }
    }
    // Место кончилось — тег за ним не берётся: срез ляжет перед ним.
    if (chars + width > budget || (width === 0 && chars >= budget)) break;
    chars += width;
    i = next;
  }
  return { index: i, chars };
}

/**
 * Знаков в тексте так, как их насчитает Bot API: «characters after entities
 * parsing» — этой мерой он держит предел сообщения (4096) и подписи (1024).
 * Тег — ноль знаков. Сущность `&lt;` `&gt;` `&amp;` `&quot;` и числовая
 * (`&#8212;`, `&#x1F30B;`) — знак, в который она разберётся. Прочее `&…;`
 * Bot API не разбирает, и оно считается как есть (`entityAt`). Знак текста — единица
 * UTF-16 (`String.length`): знак вне BMP — две, так что мера не меньше счёта
 * Telegram, считает ли он единицы UTF-16 или знаки Unicode.
 */
export function telegramVisibleLength(html: string): number {
  return scanVisible(html, Number.POSITIVE_INFINITY).chars;
}

/** Самая дальняя позиция в тексте, до которой видимых знаков не больше `budget`. */
export function visibleEnd(html: string, budget: number): number {
  return scanVisible(html, budget).index;
}

/**
 * Сколько видимых знаков текста не поместится в `limit` после починки,
 * которую сделает отправка; 0 — уйдёт целиком.
 */
export function telegramOverflow(text: string, limit: number): number {
  return Math.max(0, telegramVisibleLength(repairTelegramHtml(text, Number.POSITIVE_INFINITY)) - limit);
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
  // Внутри тега знака `<` нет, кроме первого: тег, внутри которого лежит
  // `at`, начинается с ближайшего `<` перед ней. Поиск — от `at` назад, а не
  // разбором всего текста: разбивка зовёт эту проверку на каждой части.
  const lt = at > 0 ? text.lastIndexOf('<', at - 1) : -1;
  if (lt !== -1) {
    const tag = tagAt(text, lt);
    if (tag && tag.end > at) return lt;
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

/**
 * Сколько сущностей оформления Telegram применяет в одном сообщении; дальше
 * он их молча не применяет, и ссылка доходит словом без адреса. Bot API этого
 * не документирует: число — из python-telegram-bot
 * (`MessageLimit.MESSAGE_ENTITIES`), живой проверки нет (вторая проверка 11.12).
 */
export const TELEGRAM_MAX_ENTITIES = 100;

/**
 * Сколько сущностей оформления Telegram сделает из разметки — так, как их
 * делает разбор HTML у Bot API, но не меньше. Сущность — тег из набора
 * Telegram, внутри которого есть видимый текст: пустой тег (`<b></b>`)
 * сущности не даёт. `<code>` в самом начале `<pre>` — язык этого `<pre>`
 * (`<pre><code class="language-…">`), а не вторая сущность. Незнакомый тег
 * не считается: такое сообщение Bot API не примет вовсе (`telegramHtmlIssue`).
 * Оформление внутри `<pre>` и `<code>` считается, хотя Telegram его обычно
 * снимает: `<blockquote>` внутри снимает уже сам `<pre>`, а оформление
 * остаётся (шестая проверка 11.12), и мера не угадывает, что останется, —
 * лишняя сущность в счёте безопаснее недостающей. Жирный или курсив, внутри
 * которого ссылка, Telegram может разбить на несколько сущностей; мера
 * считает тег один раз, как и до 11.12.
 * Незакрытый тег считается так, как его закроет починка (`balanceTags`), —
 * до конца текста или до закрытия внешнего; лишний закрывающий не считается
 * (пятая проверка 11.12: прежний счёт всех открывающих тегов отклонял подпись,
 * которую Telegram оформил бы целиком). Пробелы в самом конце текста починка
 * срезает до того, как закрыть теги, — они видимым текстом не считаются.
 * Текст до починки точнее мерить после `repairTelegramHtml`: так считает отказ
 * ручного поста. Адрес, #тег или @имя без тега Telegram может выделить и сам —
 * их мера не считает.
 */
export function telegramEntityCount(text: string): number {
  // language — `<code>` в самом начале `<pre>`: язык этого `<pre>`, не сущность.
  const open: Array<{ name: string; at: number; language: boolean }> = [];
  let n = 0;
  let visible = 0;
  let pos = 0;
  // Сколько открыто каждого имени: «закрывать нечего» — без прохода по
  // стеку, иначе сотни лишних закрывающих при глубокой вложенности стоили бы
  // квадрата.
  const openOf = new Map<string, number>();
  const close = (): void => {
    const e = open.pop();
    if (!e) return;
    openOf.set(e.name, (openOf.get(e.name) ?? 1) - 1);
    if (visible > e.at && !e.language) n++;
  };
  for (const t of tokens(text)) {
    visible += telegramVisibleLength(text.slice(pos, t.start));
    pos = t.end;
    if (!TELEGRAM_TAGS.has(t.name)) continue;
    if (!t.closing) {
      const top = open[open.length - 1];
      const language = t.name === 'code' && top?.name === 'pre' && top.at === visible;
      open.push({ name: t.name, at: visible, language });
      openOf.set(t.name, (openOf.get(t.name) ?? 0) + 1);
      continue;
    }
    if (!openOf.get(t.name)) continue;
    let idx = open.length - 1;
    while (idx >= 0 && open[idx].name !== t.name) idx--;
    while (idx !== -1 && open.length > idx) close();
  }
  visible += telegramVisibleLength(text.slice(pos).trimEnd());
  while (open.length > 0) close();
  return n;
}

export function splitTelegramHtmlReport(
  text: string,
  limit: number = TELEGRAM_TEXT_LIMIT,
  maxParts: number = TELEGRAM_MAX_PARTS,
  wholeLength: (html: string) => number = telegramVisibleLength,
): TelegramSplit {
  const src = escapeStrayMarkup(stripCodeFence(text)).replace(/\s+$/, '');
  if (src.length === 0) return { parts: [], droppedChars: 0 };
  // Целиком влезает — одна часть. В пределе сырой длиной — как и раньше.
  // Длиннее — по мере адресата (Bot API считает видимый текст,
  // `telegramVisibleLength`; MAX передаёт свою), если в тексте есть что
  // читать и сущностей не больше, чем Telegram применяет. Иначе — части,
  // меряемые сырой длиной, как до 11.12: текст из одних тегов частью не уходит
  // (Bot API не примет сообщение без текста), а сотня ссылок не уходит одним
  // сообщением, где хвост из них дошёл бы словами без адресов (вторая
  // проверка 11.12).
  const fits = src.length <= limit
    || (wholeLength(src) <= limit && hasVisibleText(src) && telegramEntityCount(src) <= TELEGRAM_MAX_ENTITIES);
  if (fits && telegramHtmlIssue(src) === null) {
    return { parts: [src], droppedChars: 0 };
  }

  // Место под текст без переоткрытых тегов: запас 64 — под хвост
  // закрывающих тегов и подпись части.
  const fullRoom = limit - 64;
  const lastVisible = lastVisibleIndex(src);
  const closerOf = matchingClosers(src);
  // Закрывающие развёрнутых тегов (`unwrap` ниже): их выбрасывает сборка части.
  const dropped = new Set<number>();
  const parts: string[] = [];
  let pos = 0;
  // Переносятся ЦЕЛЫЕ открывающие теги, а не их имена: `<a href="...">`,
  // переоткрытый как `<a>`, перестаёт быть ссылкой, а `<blockquote
  // expandable>` теряет сворачивание. Имя достаточно только для закрытия.
  let carry: OpenTag[] = [];
  let prefix = '';
  // Сколько знаков части съедят переоткрытые теги: открывающие в начале и
  // их закрывающие в конце. Закрывающие тоже в счёте: 13 тыс. переоткрытых
  // `<b>` дали бы часть в 9 тыс. знаков с тегами при пределе 4096.
  let carryCost = 0;
  const setCarry = (next: OpenTag[]) => {
    carry = next;
    prefix = next.map((t) => t.raw).join('');
    carryCost = next.reduce((n, t) => n + tagCost(t), 0);
  };

  // Каждый проход цикла либо отдаёт часть, либо сдвигает `pos` к следующему
  // видимому знаку, либо проходит один тег. Работа прохода без части —
  // по длине пройденного, поэтому длинный ряд тегов без текста не делает
  // разбивку квадратичной (ревью 11.12: 13 тыс. незакрытых `<b>` — 9 секунд).
  while (pos < src.length && parts.length < maxParts) {
    // Остались одни теги без текста (ссылка без подписи): читателю отправлять
    // нечего, а часть без текста Bot API не примет.
    if (pos > lastVisible) { pos = src.length; break; }

    // Переоткрытые теги отнимают место у текста. Если их больше половины
    // места части, а остаток в оставшееся не влезает, самые длинные из них не
    // переоткрываются: ссылка с адресом в 4000 знаков иначе оставляла бы
    // каждой следующей части по три десятка знаков, и выпуск упирался бы в
    // потолок частей (ревью 11.12). Их закрывающие сборка части выбросит как
    // лишние; текст остаётся, без оформления этого тега.
    //
    // «Влезает» — в место за самими тегами (`fullRoom - prefix.length`), без
    // зажима до одного знака и без их закрывающих: закрывающие покрывает
    // запас части, а свой закрывающий у остатка уже в счёте. Зажатое до
    // единицы место пропускало остаток в один знак за тегом в 5000 знаков, и
    // часть выходила за потолок; закрывающие в счёте сбрасывали ссылку у
    // последней части, которая влезала с адресом (четвёртая проверка 11.12).
    if (carry.length > 0 && fullRoom - carryCost < fullRoom / 2 && src.length - pos > fullRoom - prefix.length) {
      setCarry(shedLongest(carry, Math.max(0, fullRoom / 2)));
    }
    const room = Math.max(1, fullRoom - prefix.length);
    const last = parts.length === maxParts - 1;

    // Тег в начале части, который не влезает в неё вместе с первым словом
    // после него (ссылка с адресом в тысячи знаков, любой тег при малом
    // потолке), разворачивается: открывающий и его закрывающий выбрасываются,
    // текст между ними остаётся. Срез внутри такого тега давал обломок
    // `<a href=…` без `>` — Bot API отклонял часть, а хвост адреса шёл
    // текстом в следующую; срез сразу за ним — часть из обломка слова.
    // Тег, который влезает со словом, доставляется целиком (ревью 11.12:
    // правило «больше половины части» снимало адрес и с таких ссылок).
    const head = src.charCodeAt(pos) === 60 ? tagAt(src, pos) : null;
    if (head && !head.closing && head.raw.length > room / 2 && !wordFitsAfter(src, head.end, pos + room)) {
      const closer = closerOf.get(head.start);
      if (closer !== undefined) dropped.add(closer);
      pos = head.end;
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
      // Каждый срез дальше начала части — иначе цикл встал бы на месте.
      cut = Math.max(cut, pos + 1);
    }

    // Кусок из одних тегов (закрывающий `</code>` переоткрытого тега перед
    // следующим блоком) частью не уходит: Bot API не примет сообщение без
    // текста. Весь ряд тегов до следующего видимого знака проходится разом:
    // закрывающие снимают переоткрытые, открывающие переедут дальше.
    if (cut < src.length && !hasVisibleText(src.slice(pos, cut))) {
      const next = nextVisibleIndex(src, pos);
      setCarry(balanceSlice(src.slice(pos, next), carry, pos, dropped).open);
      pos = next;
      continue;
    }

    // «…» — только если после среза остался текст: за последней частью,
    // после которой одни теги, читатель ничего не теряет (ревью 11.12).
    let piece = partOf(src.slice(pos, cut), carry, last && cut <= lastVisible, pos, dropped);
    // После среза остались одни теги без текста (закрывающий `</a>`) — они
    // уходят в эту часть, а не отдельным сообщением без текста.
    if (cut < src.length && cut > lastVisible) {
      const whole = partOf(src.slice(pos), carry, false, pos, dropped);
      if (prefix.length + whole.text.length <= limit) { piece = whole; cut = src.length; }
    }
    parts.push(`${prefix}${piece.text}`);
    setCarry(piece.open);
    pos = cut;
    while (pos < src.length && /\s/.test(src[pos]!)) pos++;
  }

  // Остались одни теги — не поместилось ничего, что читатель увидел бы.
  return { parts, droppedChars: pos > lastVisible ? 0 : src.length - pos };
}

/** Часть выпуска без префикса переоткрытых тегов: тело, «…» и закрывающие. */
function partOf(
  chunk: string, carry: readonly OpenTag[], cut: boolean, offset: number, dropped: ReadonlySet<number>,
): { text: string; open: OpenTag[] } {
  const { body, open } = balanceSlice(chunk, carry, offset, dropped);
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

/**
 * Влезет ли после тега первое слово, если часть кончается на `end`: есть ли
 * до `end` пробел или перевод строки, перед которым уже стоит видимый знак,
 * либо весь остаток текста. Это те границы, по которым режет разбивка.
 * Проход не дальше `end`: тег, ради которого спрашивают, длиннее половины
 * места части, так что проход окупается им самим.
 */
function wordFitsAfter(text: string, from: number, end: number): boolean {
  if (text.length <= end) return true;
  let seen = false;
  for (let i = from; i <= end; i++) {
    const c = text.charCodeAt(i);
    if (c === 60) {
      const tag = tagAt(text, i);
      if (tag) { i = tag.end - 1; continue; }
    }
    if (c === 32 || c === 10) { if (seen) return true; } else if (!/\s/.test(text[i]!)) seen = true;
  }
  return false;
}

/** Последний знак вне тегов, который не пробел; -1 — видимого текста нет. */
function lastVisibleIndex(text: string): number {
  let lastIdx = -1;
  let pos = 0;
  const scan = (from: number, to: number) => {
    for (let i = to - 1; i >= from; i--) {
      if (!/\s/.test(text[i]!)) { lastIdx = i; return; }
    }
  };
  for (const t of tokens(text)) { scan(pos, t.start); pos = t.end; }
  scan(pos, text.length);
  return lastIdx;
}

/** Первый знак вне тегов не раньше `from`, который не пробел; конец текста — если таких нет. */
function nextVisibleIndex(text: string, from: number): number {
  for (let i = from; i < text.length; i++) {
    if (text.charCodeAt(i) === 60) {
      const tag = tagAt(text, i);
      if (tag) { i = tag.end - 1; continue; }
    }
    if (!/\s/.test(text[i]!)) return i;
  }
  return text.length;
}

/**
 * Пары «открывающий — закрывающий» по тому же правилу, что у сборки части
 * (`balanceSlice`): закрывающий закрывает ближайший открытый тег своего
 * имени, а всё открытое поверх него закрывается раньше. Ключ и значение —
 * позиции тегов в тексте.
 */
function matchingClosers(text: string): Map<number, number> {
  const pairs = new Map<number, number>();
  const stack: TagToken[] = [];
  const count = new Map<string, number>();
  for (const t of tokens(text)) {
    if (!TELEGRAM_TAGS.has(t.name)) continue;
    if (!t.closing) { stack.push(t); count.set(t.name, (count.get(t.name) ?? 0) + 1); continue; }
    if (!count.get(t.name)) continue;
    for (;;) {
      const top = stack.pop()!;
      count.set(top.name, count.get(top.name)! - 1);
      if (top.name === t.name) { pairs.set(top.start, t.start); break; }
    }
  }
  return pairs;
}

/**
 * Переоткрытые теги без самых длинных, пока их цена (`tagCost`) не уложится
 * в `budget`.
 * Порядок оставшихся не меняется.
 */
function shedLongest(carry: readonly OpenTag[], budget: number): OpenTag[] {
  const byCost = carry.map((t, i) => i).sort((a, b) => tagCost(carry[b]!) - tagCost(carry[a]!) || b - a);
  let total = carry.reduce((n, t) => n + tagCost(t), 0);
  const shed = new Set<number>();
  for (const i of byCost) {
    if (total <= budget) break;
    shed.add(i);
    total -= tagCost(carry[i]!);
  }
  return carry.filter((t, i) => !shed.has(i));
}

/** Знаков части на переоткрытый тег: сам тег и его закрывающий `</name>`. */
function tagCost(tag: OpenTag): number {
  return tag.raw.length + tag.name.length + 3;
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

function balanceSlice(
  chunk: string, inherited: readonly OpenTag[], offset = 0, dropped?: ReadonlySet<number>,
): { body: string; open: OpenTag[] } {
  const stack: OpenTag[] = [...inherited];
  // Сколько открыто тегов каждого имени: закрывающий без пары узнаётся сразу,
  // без прохода по стеку (13 тыс. переоткрытых `<b>` и ряд `</i>` давали
  // проход по всему стеку на каждый закрывающий).
  const count = new Map<string, number>();
  for (const o of stack) count.set(o.name, (count.get(o.name) ?? 0) + 1);
  let out = '';
  let pos = 0;
  for (const t of tokens(chunk)) {
    out += chunk.slice(pos, t.start);
    pos = t.end;
    if (dropped?.has(offset + t.start)) continue;
    if (!TELEGRAM_TAGS.has(t.name)) { out += t.raw; continue; }
    if (!t.closing) {
      stack.push({ name: t.name, raw: t.raw });
      count.set(t.name, (count.get(t.name) ?? 0) + 1);
      out += t.raw;
      continue;
    }
    if (!count.get(t.name)) continue;
    for (;;) {
      const top = stack.pop()!;
      count.set(top.name, count.get(top.name)! - 1);
      if (top.name === t.name) break;
      out += `</${top.name}>`;
    }
    out += t.raw;
  }
  out += chunk.slice(pos);
  return { body: out.replace(/\s+$/, ''), open: stack };
}
