/**
 * Наблюдение за сайтами партнёров — чистые правила, без сети и базы.
 *
 * Слово владельца 22.10: «нам нужно проверять сайты партнеров на изменение».
 * Туры партнёров у нас собраны с их сайтов: у туров «Края Вулканов» (1176) и
 * «Местечка Камчатка» (1217) записан `source_url`, туры «Камчатской рыбалки»
 * сверены с её сайтом без адресов страниц (1106, сайт на Tilda — одна
 * страница). Партнёр поменял у себя цену, даты, состав или снял тур —
 * наша карточка стала неправдой, и раньше этого не замечал никто (§0). Ночная
 * проверка сайтов операторов (`operator-site-audit`) смотрит безопасность и с
 * прошлым разом не сравнивает.
 *
 * Здесь — из чего состоит сравнение: видимый текст страницы строками, разница
 * двух текстов, вердикт по истории страницы и сообщение владельцу. Сеть и
 * запись снимков — в `site-watch-run.ts`.
 */
import { createHash } from 'node:crypto';
import { htmlToText } from '@/lib/html/text';
import { decodeHtmlEntities } from '@/lib/html/entities';
import { escapeHtml, escapeLine } from '@/lib/text/escape-html';

/**
 * Домены самого Ведара. Карточка партнёра с таким сайтом (тестовая компания
 * «Admin» записана с сайтом vedarai.ru) — не сайт партнёра: сверять наши
 * карточки с нашим же сайтом нечего, а чтение собственного адреса с прода не
 * проходит (отчёт 17.11: «Admin — главная страница сайта не открывается второй
 * день» при работающем сайте). Такие сайты под наблюдение не берутся.
 */
export const OWN_SITE_HOSTS: readonly string[] = ['vedarai.ru'];

/** Имя, под которым мы читаем чужой сайт. Своё, а не браузер и не поисковик. */
export const WATCH_USER_AGENT = 'VedarSiteWatch/1.0 (+https://vedarai.ru)';

/**
 * Потолки чтения. Страница, не уместившаяся в них, НЕ сравнивается: обрезанное
 * чтение теряет хвост, и хвост этот выглядел бы «пропавшими» строками. Отчёт
 * 10.11: страницы туров laguna-expedition.ru выросли с календарём выездов до
 * 741 тыс. знаков при потолке тела 600 тыс. — и владельцу ушло «было:
 * Проживание в спа-отеле…», «было: Номер реестровой записи…» о строках,
 * которые никуда не девались. Признак обрезки (`truncated`) тогда не читался.
 * Теперь страница больше потолка — исход «не смог прочитать», а не «прочитал».
 */
/** Потолок тела страницы, знаков HTML. */
export const WATCH_BODY_LIMIT = 3_000_000;
/** Потолок видимого текста страницы, знаков. */
export const TEXT_CAP = 200_000;

/** Потолки до миграции 1418: ими сняты снимки, у которых `body_chars` не записан. */
export const LEGACY_BODY_LIMIT = 600_000;
export const LEGACY_TEXT_CAP = 60_000;

/**
 * Обрезало бы старое чтение страницу такого размера. Снимок, снятый до 1418
 * со страницы больше старых потолков, — не вся страница: первое полное чтение
 * сравнивается с ним только в той части, которую старое чтение видело
 * (`cutSnapshotDiff`).
 */
export function legacyReadWasCut(bodyChars: number, textChars: number): boolean {
  return bodyChars > LEGACY_BODY_LIMIT || textChars > LEGACY_TEXT_CAP;
}

/** Исход чтения страницы. */
export type PageOutcome = 'ok' | 'gone' | 'failed' | 'robots';

/**
 * Строка, которая меняется при каждом открытии страницы и о туре ничего не
 * говорит: арифметическая капча формы («Защита от роботов: 4+4=?», Contact
 * Form 7 `wpcf7-quiz`). Отчёт 23.10 назвал «изменениями» 24 страницы
 * «Местечка Камчатка», и во всех показанных строках менялись только цифры
 * капчи — по две формы на странице, свои цифры у каждой. Признак узкий:
 * пример со знаком «=?», цена или дата так не пишутся.
 *
 * Первое число — одной цифрой, а не `\d+`: регулярка без якоря, и «есть ли
 * пример в строке» от этого не меняется, а строка из одних цифр не читается
 * заново с каждой позиции. С `\d+` страница из 200 тыс. цифр держала процесс
 * 52 секунды (проверка 10.11).
 */
const VOLATILE_LINE = /\d\s*[+\-−×*xх]\s*\d+\s*=\s*\?/i;

export function isVolatileLine(line: string): boolean {
  return VOLATILE_LINE.test(line);
}

/**
 * Счётчик мест у выезда: «Осталось 8 мест». Меняется с каждой бронью у
 * партнёра, а на наших карточках его нет — сверять не с чем. Отчёт 08.11
 * звал изменением «Осталось 4 места» → «Осталось 3 места». «Мест нет» — тот
 * же счётчик на нуле. В снимке строка остаётся, из сравнения выбрасывается.
 */
const SEAT_COUNTER_LINE = /^(?:осталось\s+\d+\s+мест[ао]?|мест\s+нет)\.?$/i;

/**
 * Баннер согласия на cookie. Отчёт 10.11 назвал изменением четыре страницы
 * «Местечка Камчатка», где появились только строки «Используя этот сайт, вы
 * соглашаетесь с тем, что мы используем файлы cookie…» и «Принимаю». О туре
 * баннер не говорит ничего: строка со словом cookie («куки») в сравнении не
 * участвует. Строка-кнопка («Принимаю», «Отклонить всё») — тоже, но только
 * когда в одном из двух текстов есть сам баннер: без него «Принять» может
 * быть кнопкой формы на странице тура.
 *
 * Строка, где рядом со словом cookie стоят деньги или дата, сравнивается:
 * вёрстка без переводов строк склеивает баннер с ценой в одну строку, и
 * вместе с баннером пропала бы смена цены. Строки, зажатые между строками
 * баннера (не дальше BANNER_GAP), — его же: у «Лагуны» это «Прочтите нашу
 * Политику конфиденциальности», «Обязательные».
 */
const COOKIE_WORD = /cookie|(?<![а-яё])кук(?:и|ов|ам|ами|ах)(?![а-яё])/i;
const CONSENT_BUTTON = /^(?:принимаю|принять(?:\s+вс[её])?|согласен|согласна|я\s+согласе?на?|соглашаюсь|согласиться|разрешить(?:\s+вс[её])?|отклонить(?:\s+вс[её])?|отказаться|только\s+необходимые|настроить|настройки|сохранить(?:\s+(?:настройки|выбор))?|подробнее|закрыть|хорошо|понятно|ок|ok|accept(?:\s+all)?|reject(?:\s+all)?|decline|got\s+it)[.!]?$/i;
const BANNER_GAP = 3;

function isCookieLine(line: string): boolean {
  return COOKIE_WORD.test(line) && !MATTERS.test(line);
}

function hasCookieBanner(text: string): boolean {
  return text.split('\n').some(isCookieLine);
}

/** Номера строк баннера: сами строки cookie и зажатое между ними, кроме строк с деньгами и датами. */
function bannerLineNumbers(lines: string[]): Set<number> {
  const out = new Set<number>();
  let last = -1;
  lines.forEach((line, i) => {
    if (!isCookieLine(line)) return;
    if (last >= 0 && i - last - 1 <= BANNER_GAP) {
      for (let k = last + 1; k < i; k++) if (!MATTERS.test(lines[k])) out.add(k);
    }
    out.add(i);
    last = i;
  });
  return out;
}

/**
 * Годы в строке копирайта (#5130, слово владельца 02.01): в подвале «Края
 * Вулканов» «© 2012-2026» сменилось на «© 2012-2027», и отчёт назвал
 * изменением 11 страниц, где о турах не изменилось ничего. Из сравнения
 * выбрасываются только годы, которые похожи на копирайт:
 * - стоят вплотную к знаку (©, (c), Copyright): «© 2012-2027 Край Вулканов»;
 * - идут после названия компании и кончают строку, можно с «все права
 *   защищены»: «© Край Вулканов, 2012–2027 гг.»;
 * - кончают строку перед знаком: «Край Вулканов 2012–2027 ©».
 * Сама строка остаётся: если вёрстка склеила подвал с ценой, смена цены видна.
 *
 * Год не считается годом копирайта, если за ним рубли, он часть даты
 * («12.07.2027», «2027-07-12») или между знаком и ним есть точка, двоеточие,
 * тире, рубль или цифры: «© Край Вулканов. Трансфер: 1900 ₽» и «© Край
 * Вулканов. Сезон 2027» судятся как раньше (ревью безопасности #5173). Цена
 * ошибки — названия с точками в отчёте как изменение: это безопасная сторона.
 * Повторы ограничены числом, без вложенных `*`: строка — чужой ввод.
 */
const COPYRIGHT_MARK = /©|\([cс]\)|copyright/i;
const MARK = String.raw`(?:©|\([cс]\)|copyright)`;
const COPYRIGHT_YEAR = String.raw`(?<![\d./])(?:19|20)\d\d(?!\d|[./]\d|-\d\d(?!\d))`;
const COPYRIGHT_YEARS = String.raw`${COPYRIGHT_YEAR}(?:\s{0,3}[-–—]\s{0,3}${COPYRIGHT_YEAR})?(?:\s{0,3}гг?\.?)?(?!\s{0,3}(?:₽|руб|р\.))`;
const LINE_END = String.raw`(?=[\s.,]{0,3}(?:(?:все\s+права\s+защищены|all\s+rights\s+reserved)[.!]?)?\s{0,3}$)`;
const YEARS_NEXT_TO_MARK = new RegExp(String.raw`(${MARK}(?:\s{0,3}${MARK})?)\s{0,3}${COPYRIGHT_YEARS}`, 'gi');
const YEARS_AFTER_NAME = new RegExp(String.raw`(${MARK}[^\d\n.:—–₽]{1,80}?)\s{0,3}${COPYRIGHT_YEARS}${LINE_END}`, 'gi');
const YEARS_BEFORE_MARK = new RegExp(String.raw`^([^\d\n:—₽]{0,80}?)${COPYRIGHT_YEARS}\s{0,3}(?=${MARK}\s{0,3}$)`, 'i');

export function withoutCopyrightYears(line: string): string {
  if (!COPYRIGHT_MARK.test(line)) return line;
  return line
    .replace(YEARS_NEXT_TO_MARK, (_m, mark: string) => mark)
    .replace(YEARS_AFTER_NAME, (_m, head: string) => head.trimEnd())
    .replace(YEARS_BEFORE_MARK, (_m, head: string) => head)
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Текст для сравнения: без строк-капч (снимок до 23.10 мог быть записан с
 * ними), счётчиков мест и строк баннера cookie, с копирайтом без годов;
 * `banner` — баннер есть в одном из двух сравниваемых текстов, и кнопки
 * согласия тоже не судятся.
 */
function comparable(text: string, banner = false, datesOnTourPages = false): string {
  const lines = text.split('\n');
  const inBanner = bannerLineNumbers(lines);
  return lines.filter((l, i) =>
    !isVolatileLine(l) && !SEAT_COUNTER_LINE.test(l) && !inBanner.has(i) && !(banner && CONSENT_BUTTON.test(l))
    && !(datesOnTourPages && isCalendarLine(l)),
  ).map(withoutCopyrightYears).join('\n');
}

/**
 * Видимый текст страницы строками: без скриптов, стилей и разметки, сущности
 * развёрнуты, пробелы схлопнуты, пустые строки и строки-капчи выброшены.
 * Сравнивается именно он — смена вёрстки, счётчиков в скриптах, CDN-адресов и
 * цифр капчи изменением не считается, смена цены или даты в тексте — считается.
 *
 * Потолка здесь нет: уместилась ли страница (`TEXT_CAP`), решает прогон, и не
 * уместившаяся не сохраняется и не сравнивается. Разметка снимается за время,
 * линейное по размеру (lib/html/text.js): страница — чужой ввод, и разбор за
 * квадрат на повреждённой держал бы процесс прода минутами.
 */
export function fullPageText(html: string): string {
  const text = decodeHtmlEntities(htmlToText(html))
    .replace(/&#x([0-9a-f]{1,6});/gi, (_, h: string) => safeChar(parseInt(h, 16)))
    .replace(/&#(\d{1,7});/g, (_, d: string) => safeChar(Number(d)));
  return text.split('\n')
    .map((l) => l.replace(/[\s ]+/g, ' ').trim())
    .filter((l) => l.length > 0 && !isVolatileLine(l))
    .join('\n');
}

function safeChar(code: number): string {
  if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return '';
  try { return String.fromCodePoint(code); } catch { return ''; }
}

export function textHash(text: string): string {
  return createHash('md5').update(text).digest('hex');
}

/** Строка про деньги или сроки — её владелец должен увидеть первой. */
// `\b` в JS видит границу только у латиницы — у кириллицы граница задана
// просмотром назад: «марта» в «Камартане» месяцем не считается.
// Число перед «дн/ноч/час» — одной цифрой: ответ test() тот же, а длинная
// серия цифр не читается заново с каждой позиции (100 тыс. цифр — 12 с).
const MATTERS = /₽|руб|\d{1,3}[  ]\d{3}|\b\d{1,2}[./]\d{1,2}\b|(?<![а-яё])(январ|феврал|март|апрел|мая|июн|июл|август|сентябр|октябр|ноябр|декабр)|\b20\d\d\b|\d\s*(дн|ноч|час)/i;

export interface TextDiff {
  /** Были и пропали. */
  removed: string[];
  /** Появились. */
  added: string[];
  /** Все выезды календаря сдвинулись на одно и то же число часов (29.12): их строк в `removed` и `added` нет. */
  clock?: ClockShift;
}

/**
 * Разница двух текстов по строкам. Строки про деньги и сроки — впереди,
 * остальные — в порядке страницы. Порядок строк сам по себе изменением не
 * считается: перестановка блоков на странице не меняет того, что там сказано.
 */
export function diffLines(prev: string, next: string): TextDiff {
  const a = prev.split('\n');
  const b = next.split('\n');
  const inB = new Set(b);
  const inA = new Set(a);
  const removed = [...new Set(a.filter((l) => !inB.has(l)))];
  const added = [...new Set(b.filter((l) => !inA.has(l)))];
  const first = (xs: string[]) => [...xs.filter((l) => MATTERS.test(l)), ...xs.filter((l) => !MATTERS.test(l))];
  return { removed: first(removed), added: first(added) };
}

/** Что сравнение знает о странице сверх её текста. */
export interface DiffOptions {
  /**
   * Главная партнёра, у которого под наблюдением есть страницы туров
   * (`WatchedPage.datesOnTourPages`): строки календаря на ней не сравниваются.
   */
  datesOnTourPages?: boolean;
}

/**
 * Разница, которую стоит показать человеку. Капчи, счётчики мест и баннер
 * cookie выброшены из обоих текстов; сдвиг скользящей даты и прошедший выезд (если передан
 * `today` — сегодня по Камчатке, YYYY-MM-DD) изменением не считаются. Если
 * после этого не пропало и не появилось ни одной строки — изменения нет,
 * null. Так молчат смена капчи, перестановка или повтор тех же строк и
 * просто наступивший день: хэш у таких текстов разный, а партнёр ничего не
 * менял.
 *
 * Архивный тур сравнивается без списка чужих туров под ним, на главной с
 * `datesOnTourPages` не сравниваются строки календаря (10.12, ниже —
 * «Даты чужих туров»). Строка с пометкой архива в разнице — первой.
 */
export function meaningfulDiff(prevText: string, nextText: string, today?: string, opts: DiffOptions = {}): TextDiff | null {
  const banner = hasCookieBanner(prevText) || hasCookieBanner(nextText);
  const [prevOwn, nextOwn] = ownTourText(prevText, nextText);
  const dates = opts.datesOnTourPages === true;
  const prev = comparable(prevOwn, banner, dates);
  const next = comparable(nextOwn, banner, dates);
  const shifted = today ? clockShiftOf(prev, next, today) : null;
  if (shifted) {
    // Строки календаря объясняет сдвиг; всё остальное — цена, условия — судится как всегда.
    const d = withoutRollingShifts(shifted.rest(diffLines(prev, next)));
    return { removed: archiveFirst(d.removed), added: archiveFirst(d.added), clock: shifted.clock };
  }
  let d = withoutRollingShifts(diffLines(prev, next));
  if (today) d = withoutPassedDepartures(d, today, prev);
  if (d.removed.length === 0 && d.added.length === 0) return null;
  return { removed: archiveFirst(d.removed), added: archiveFirst(d.added) };
}

/**
 * Разница для снимка старого чтения, которое страницу обрезало. В снимке —
 * начало страницы: строка, которая в нём была и пропала, пропала на деле.
 * Появившиеся строки судятся только там, куда старое чтение доставало: до
 * последней строки снимка, которая в новом тексте стоит ровно один раз. Ниже
 * неё — хвост, которого в снимке не было; он не новость. Последняя строка
 * снимка не судится: обрезка могла оставить от неё обрывок.
 *
 * null — в видимой части ничего не изменилось: первое полное чтение просто
 * становится точкой отсчёта.
 */
export function cutSnapshotDiff(prevCutText: string, nextText: string, today?: string, opts: DiffOptions = {}): TextDiff | null {
  const d = meaningfulDiff(prevCutText, nextText, today, opts);
  if (!d) return null;
  const prevLines = prevCutText.split('\n');
  const nextLines = nextText.split('\n');
  const times = new Map<string, number>();
  for (const l of nextLines) times.set(l, (times.get(l) ?? 0) + 1);
  let edge = -1;
  for (let i = prevLines.length - 2; i >= 0 && edge < 0; i--) {
    if (times.get(prevLines[i]) === 1) edge = nextLines.indexOf(prevLines[i]);
  }
  const seen = new Set(nextLines.slice(0, edge + 1));
  const lastOfSnapshot = prevLines[prevLines.length - 1];
  const removed = d.removed.filter((l) => l !== lastOfSnapshot);
  const added = d.added.filter((l) => seen.has(l));
  if (removed.length === 0 && added.length === 0 && !d.clock) return null;
  return { removed, added, ...(d.clock ? { clock: d.clock } : {}) };
}

/**
 * «Скользящая» дата: строка вроде «Ближайший выезд: 4 ноября» на
 * laguna-expedition.ru сама сдвигается каждый день — партнёр ничего не
 * менял, а отчёт звал это изменением (слово владельца 03.11). Пара
 * «пропала / появилась» гасится, только если строки совпадают целиком,
 * кроме дат, и каждая дата сдвинулась ВПЕРЁД не больше чем на
 * ROLLING_MAX_DAYS. Сдвиг назад, дальний перенос, новая цена или другой
 * текст рядом с датой — по-прежнему изменение.
 *
 * Строка из одной даты с годом («14 ноября 2026») — дата выезда в календаре,
 * а не подпись «ближайший»: пара таких строк скользящей не считается. Иначе
 * перенос выезда на неделю молчал, а новый выезд рядом с ушедшим гасился
 * вместе с ним (находка проверки 10.11).
 */
export const ROLLING_MAX_DAYS = 14;

const MONTHS = ['январ', 'феврал', 'март', 'апрел', 'ма', 'июн', 'июл', 'август', 'сентябр', 'октябр', 'ноябр', 'декабр'];
const DATE_RE = new RegExp(
  String.raw`(?<![\d.])(\d{1,2})\.(\d{1,2})(?:\.(\d{2}|\d{4}))?(?![\d.])` +
  String.raw`|(?<!\d)(\d{1,2})\s+(январ[ья]|феврал[ья]|марта?|апрел[ья]|ма[йя]|июн[ья]|июл[ья]|августа?|сентябр[ья]|октябр[ья]|ноябр[ья]|декабр[ья])(?:\s+(20\d\d))?(?![а-яё])`,
  'gi',
);

/** Условный 2000 год — високосный: при 365 сдвиг «31 декабря → 1 января» выходил нулевым и читался правкой сайта (31.12). */
const YEARLESS_DAYS = 366;
const YEARLESS_START = Date.UTC(2000, 0, 1) / 86_400_000;
/** Через Новый год переносится только дата без года: у записанного года сдвиг назад — это сдвиг назад. */
const isYearless = (day: number) => day >= YEARLESS_START && day < YEARLESS_START + YEARLESS_DAYS;

/** Дни от условной эпохи; год, если не указан, — один и тот же условный. */
function dayNumber(day: number, month: number, year: number | null): number | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return Date.UTC(year ?? 2000, month - 1, day) / 86_400_000;
}

function rollingKey(line: string): { mask: string; days: (number | null)[] } {
  const days: (number | null)[] = [];
  const mask = line.replace(DATE_RE, (_m, d1, m1, y1, d2, mon) => {
    if (d1) {
      const y = y1 ? Number(y1.length === 2 ? `20${y1}` : y1) : null;
      days.push(dayNumber(Number(d1), Number(m1), y));
    } else {
      const lower = String(mon).toLowerCase();
      const idx = MONTHS.findIndex((m) => lower.startsWith(m));
      days.push(dayNumber(Number(d2), idx + 1, null));
    }
    return '\u0000';
  });
  return { mask, days };
}

type RollingKey = ReturnType<typeof rollingKey>;

/** Те же слова вокруг дат, и каждая дата ушла вперёд не дальше `ROLLING_MAX_DAYS`. */
function shiftedForward(a: RollingKey, b: RollingKey): boolean {
  if (a.mask !== b.mask || a.days.length !== b.days.length) return false;
  return a.days.every((x, i) => {
    const y = b.days[i];
    if (x === null || y === null) return false;
    let delta = y - x;
    if (delta < 0 && isYearless(x) && isYearless(y)) delta += YEARLESS_DAYS; // декабрь → январь без года в строке
    return delta > 0 && delta <= ROLLING_MAX_DAYS;
  });
}

/** Появившиеся строки с одними словами вокруг дат: с одной датой — по дню, с несколькими — списком. */
interface RollingBucket {
  single: Map<number, { rows: number[]; head: number }>;
  multi: number[];
}

/**
 * Первая ещё не занятая появившаяся строка, которая отличается от пропавшей
 * только датой, ушедшей вперёд. Строка с одной датой ищется по дню — по одному
 * взгляду на каждый допустимый сдвиг, а не перебором всех строк с теми же
 * словами: календарь на тысячи строк иначе сравнивался бы каждая с каждой.
 */
function firstShifted(key: RollingKey, bucket: RollingBucket, addedKeys: RollingKey[], paired: Set<number>): number {
  if (key.days.length > 1) {
    return bucket.multi.find((i) => !paired.has(i) && shiftedForward(key, addedKeys[i])) ?? -1;
  }
  const day = key.days[0];
  if (day === null) return -1;
  let best = -1;
  for (let k = 1; k <= ROLLING_MAX_DAYS; k++) {
    // Сдвиг на k дней; второй вариант — декабрь → январь без года в строке.
    for (const target of isYearless(day) ? [day + k, day + k - YEARLESS_DAYS] : [day + k]) {
      const list = bucket.single.get(target);
      if (!list) continue;
      while (list.head < list.rows.length && paired.has(list.rows[list.head])) list.head += 1;
      const row = list.rows[list.head];
      if (row !== undefined && (best < 0 || row < best)) best = row;
    }
  }
  return best;
}

/**
 * Убирает из разницы пары строк, где сдвинулась только скользящая дата.
 *
 * Пропавшей строке ищется первая появившаяся с теми же словами вокруг дат.
 * Ключ строки (слова без дат и сами даты) считается один раз, а появившиеся
 * разложены по словам и дням: сравнение каждой с каждой, с разбором дат на
 * каждую пару, на странице в 8 000 сменившихся строк держало процесс 17 секунд
 * (проверка 10.11).
 */
export function withoutRollingShifts(d: TextDiff): TextDiff {
  const addedKeys = d.added.map(rollingKey);
  const buckets = new Map<string, RollingBucket>();
  addedKeys.forEach((key, i) => {
    if (key.days.length === 0) return;
    let bucket = buckets.get(key.mask);
    if (!bucket) buckets.set(key.mask, (bucket = { single: new Map(), multi: [] }));
    if (key.days.length > 1) { bucket.multi.push(i); return; }
    const day = key.days[0];
    if (day === null) return;
    const list = bucket.single.get(day);
    if (list) list.rows.push(i); else bucket.single.set(day, { rows: [i], head: 0 });
  });
  const paired = new Set<number>();
  const removed: string[] = [];
  for (const r of d.removed) {
    const key = isDateOnlyLine(r) ? null : rollingKey(r);
    const bucket = key && key.days.length > 0 ? buckets.get(key.mask) : undefined;
    const at = key && bucket ? firstShifted(key, bucket, addedKeys, paired) : -1;
    if (at >= 0) paired.add(at); else removed.push(r);
  }
  return { removed, added: d.added.filter((_, i) => !paired.has(i)) };
}

/*
 * Прошедший выезд. Отчёт 08.11 о «Лагуне» почти целиком состоял из строк
 * «было: 08 ноября 2026,» и «было: 08 ноября 2026» — начало и конец
 * однодневного выезда в день самого выезда. Партнёр ничего не снимал: день
 * наступил, и сайт убрал выезд из календаря сам.
 *
 * Пропавшая строка гасится, только если в ней нет ничего, кроме дат С ГОДОМ
 * (и дня недели, знаков препинания), и все эти даты не позже сегодняшней по
 * Камчатке. Дата без года прошедшей не считается: «4 ноября» может значить и
 * следующий год. Пропавшая БУДУЩАЯ дата — по-прежнему изменение: это снятый
 * выезд.
 *
 * Вместе с выездом с календаря уходят строки его дня недели, времени
 * («в 10:00») и месяца («Ноябрь 2026»), если другой такой на странице не
 * осталось. Они гасятся только рядом с погашенной датой и только когда строк
 * того же рода не появилось: «в 09:00» → «в 10:00» — смена времени, её видно.
 * Заголовок месяца позже текущего не гасится: будущий месяц сам не уходит.
 *
 * Конец начавшегося выезда. Отчёт 10.11: «было: 13 ноября 2026» у двух туров
 * «Лагуны» — дата ОКОНЧАНИЯ выезда 10–13 ноября, ушедшего с календаря в день
 * начала. Дата в будущем, и прежнее правило звало её снятым выездом. Пропавшая
 * дата гасится, если в прошлом тексте она везде стоит концом выезда: перед ней
 * (не дальше END_LOOKBACK строк) подпись об окончании, а ближайшая дата выше —
 * начало, которое прошло и пропало вместе с ней. Между началом и концом
 * допускаются только подпись, день недели и время: цена, кнопка или строка
 * «Сбор в 09:00, возвращение к 19:00» значат, что это список однодневных
 * выездов, и пропавшая будущая дата там — снятый выезд.
 */
const WEEKDAY_RE = /(?<![а-яё])(?:понедельник|вторник|среда|четверг|пятница|суббота|воскресенье|пн|вт|ср|чт|пт|сб|вс)(?![а-яё])/gi;
const PUNCT_ONLY = /^[\s,.;:!?()«»"'—–-]*$/;
const TIME_ONLY = /^(?:в\s+)?\d{1,2}:\d{2}(?:\s*[—–-]\s*\d{1,2}:\d{2})?$/i;
const MONTH_HEADER = /^(январь|февраль|март|апрель|май|июнь|июль|август|сентябрь|октябрь|ноябрь|декабрь)\s+(20\d\d)$/i;
const MONTH_NAMES = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];

function isoDay(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Даты строки (YYYY-MM-DD у даты с годом, null — без года) и что осталось вокруг них. */
function datesOf(line: string): { days: (string | null)[]; rest: string } {
  const days: (string | null)[] = [];
  const rest = line.replace(DATE_RE, (_m, d1, m1, y1, d2, mon, y2) => {
    if (d1) {
      days.push(y1 ? isoDay(Number(y1.length === 2 ? `20${y1}` : y1), Number(m1), Number(d1)) : null);
    } else {
      const lower = String(mon).toLowerCase();
      days.push(y2 ? isoDay(Number(y2), MONTHS.findIndex((m) => lower.startsWith(m)) + 1, Number(d2)) : null);
    }
    return ' ';
  });
  return { days, rest };
}

/** Строка, в которой нет ничего, кроме дат с годом (и дня недели, знаков). */
function isDateOnlyLine(line: string): boolean {
  const { days, rest } = datesOf(line);
  return days.length > 0 && days.every((day) => day !== null) && PUNCT_ONLY.test(rest.replace(WEEKDAY_RE, ''));
}

function isPassedDateLine(line: string, today: string): boolean {
  return isDateOnlyLine(line) && datesOf(line).days.every((day) => day !== null && day <= today);
}

const END_MARK = /(?<![а-яё])(?:оконч|заверш|возвращ|финиш)/i;
const END_LOOKBACK = 8;

/** Подпись «Окончание тура»: слово об окончании и ни одной цифры. */
function isEndLabel(line: string): boolean {
  return END_MARK.test(line) && !/\d/.test(line);
}

/**
 * Даты, которые в прошлом тексте ВЕЗДЕ стоят концом выезда с прошедшим и
 * пропавшим началом (`passed`). Одно вхождение вне такого выезда — дата не
 * гасится: там она значит что-то ещё.
 */
function endsOfStartedDepartures(prevLines: string[], passed: Set<string>): Set<string> {
  const verdict = new Map<string, boolean>();
  for (let i = 0; i < prevLines.length; i++) {
    const line = prevLines[i];
    if (!isDateOnlyLine(line)) continue;
    let isEnd = false;
    let endSaid = false;
    for (let j = i - 1; j >= 0 && j >= i - END_LOOKBACK; j--) {
      const above = prevLines[j];
      if (isDateOnlyLine(above)) { isEnd = endSaid && passed.has(above); break; }
      if (isEndLabel(above)) { endSaid = true; continue; }
      if (companionKind(above) === null) break;
    }
    verdict.set(line, (verdict.get(line) ?? true) && isEnd);
  }
  return new Set([...verdict].filter(([, ok]) => ok).map(([line]) => line));
}

type CalendarCompanion = 'weekday' | 'time' | 'month';

function companionKind(line: string): CalendarCompanion | null {
  if (TIME_ONLY.test(line)) return 'time';
  if (MONTH_HEADER.test(line)) return 'month';
  const bare = line.replace(WEEKDAY_RE, '');
  return bare !== line && PUNCT_ONLY.test(bare) ? 'weekday' : null;
}

function monthNotAfter(line: string, today: string): boolean {
  const m = MONTH_HEADER.exec(line);
  if (!m) return false;
  const month = MONTH_NAMES.indexOf(m[1].toLowerCase()) + 1;
  return `${m[2]}-${String(month).padStart(2, '0')}` <= today.slice(0, 7);
}

/**
 * Убирает из разницы прошедшие выезды и строки, ушедшие вместе с ними.
 * `prevText` — прошлый текст (тот, что сравнивался): по нему узнаётся дата
 * окончания выезда, который уже начался.
 */
export function withoutPassedDepartures(d: TextDiff, today: string, prevText?: string): TextDiff {
  const passed = new Set(d.removed.filter((l) => isPassedDateLine(l, today)));
  if (passed.size === 0) return d;
  const ends = prevText === undefined ? new Set<string>() : endsOfStartedDepartures(prevText.split('\n'), passed);
  const removed = d.removed.filter((l) => !passed.has(l) && !ends.has(l));
  const addedKinds = new Set(d.added.map(companionKind).filter((k): k is CalendarCompanion => k !== null));
  return {
    removed: removed.filter((l) => {
      const kind = companionKind(l);
      if (kind === null || addedKinds.has(kind)) return true;
      return kind === 'month' && !monthNotAfter(l, today);
    }),
    added: d.added,
  };
}

/*
 * Даты чужих туров (10.12, слово владельца «1 делай»). Отчёт того дня звал
 * изменением «стало: 11 декабря 2026» у двух страниц «Лагуны»: у архивного
 * тура «В гости к евражкам» и у главной. Партнёр ничего не менял. Под
 * архивным туром сайт ставит блок «Актуальные туры» — 36 карточек ДРУГИХ
 * туров с ближайшей датой выезда, на главной такие же карточки стоят в
 * «Популярных турах». Ближайшая дата сдвигается сама каждый день. Вчерашняя
 * уходит как прошедший выезд, а строка из одной новой даты — по правилу
 * 10.11 новый выезд в календаре, и отчёт звал её изменением.
 *
 * Архивный тур. Если пометка «тур находится в архиве» стоит в ОБОИХ текстах,
 * каждый сравнивается до заголовка «Актуальные туры» под ней: у архивного
 * тура нет ни дат, ни цены, всё ниже — чужое. День, когда пометка
 * появилась или пропала, сравнивается целиком: это и есть новость, и строка
 * с пометкой в разнице стоит первой — иначе её закрыли бы 36 строк с ценами
 * и датами чужих карточек, которые идут впереди как «деньги и сроки».
 *
 * Главная. У партнёра со страницами туров под наблюдением каждый наш тур
 * сверяется на своей странице, и календарь на главной — ближайшие выезды
 * этих и других туров. Строки календаря там не сравниваются: даты с годом,
 * день недели, время, заголовок месяца — и ничего больше. Строка, где рядом
 * с датой есть слова («Акция до 31 декабря 2026», «Под запрос с …»), цена и
 * названия туров сравниваются как прежде. Главная партнёра без страниц туров
 * («Камчатская рыбалка» — одна страница на всё) — его единственный календарь,
 * и даты на ней сравниваются.
 */
const ARCHIVE_MARK = /(?<![а-яё])тур находится в архиве/i;
const OTHER_TOURS_HEADING = /^актуальные туры$/i;
const TIME_IN_LINE = /(?<![а-яё\d])(?:в\s+)?\d{1,2}:\d{2}(?:\s*[—–-]\s*\d{1,2}:\d{2})?(?!\d)/gi;

/** Текст архивного тура до списка чужих туров под пометкой. Нет пометки или заголовка — текст целиком. */
function beforeOtherTours(text: string): string {
  const lines = text.split('\n');
  const mark = lines.findIndex((l) => ARCHIVE_MARK.test(l));
  if (mark < 0) return text;
  const list = lines.findIndex((l, i) => i > mark && OTHER_TOURS_HEADING.test(l));
  return list < 0 ? text : lines.slice(0, list).join('\n');
}

/** Оба текста — архивного тура: сравнивается сам тур. Иначе — тексты целиком. */
function ownTourText(prev: string, next: string): [string, string] {
  if (!ARCHIVE_MARK.test(prev) || !ARCHIVE_MARK.test(next)) return [prev, next];
  return [beforeOtherTours(prev), beforeOtherTours(next)];
}

/** Строки с пометкой архива — первыми. */
function archiveFirst(lines: string[]): string[] {
  return [...lines.filter((l) => ARCHIVE_MARK.test(l)), ...lines.filter((l) => !ARCHIVE_MARK.test(l))];
}

/** Строка календаря: даты с годом, день недели, время, «Декабрь 2026» — и ничего больше. */
function isCalendarLine(line: string): boolean {
  if (companionKind(line) !== null) return true;
  const { days, rest } = datesOf(line);
  return days.length > 0 && days.every((day) => day !== null)
    && PUNCT_ONLY.test(rest.replace(WEEKDAY_RE, '').replace(TIME_IN_LINE, ''));
}

/*
 * Сбились часы сайта (29.12, слово владельца «1» — «сообщать о таком сдвиге
 * одной строкой»). Отчёт того дня назвал 13 изменений у «Лагуны»: «было: в
 * 09:00 — стало: в 21:00», «было: 31 мая 2027» и просил поправить карточки.
 * Расписание не менялось: сайт стал показывать время по Гринвичу. Выезд 31 мая
 * в 09:00 по Камчатке — это 30 мая, 21:00 по Гринвичу: на 12 часов раньше, и
 * последний день календаря тоже «сдвинулся».
 *
 * Сдвиг узнаётся по самим выездам, а не по строкам: дата и время каждого
 * начала до и после. Почти все (CLOCK_MIN_SHARE) сдвинулись ровно на одно и то
 * же число часов — это часы, а не расписание. Чисел два: 12 — между Камчаткой
 * и Гринвичем, 9 — между Камчаткой и Москвой. Перенос всех выездов на час
 * или на три — обычная правка расписания, её видно как прежде.
 *
 * Отчёт говорит только то, что видно по календарю: насколько сдвинулось время
 * и сколько выездов со сдвигом не сходится. Куда сдвинулись часы и какой именно
 * выезд снят, у ежедневного тура по странице не узнать («на 12 раньше» и «на
 * 12 позже» отличаются только краями календаря), поэтому он этого не называет.
 * Цена и слова на странице сравниваются как всегда.
 */
export interface ClockShift {
  /** На сколько часов сдвинулось показанное время. */
  hours: 9 | 12;
  /** Сколько выездов сдвинулось. */
  departures: number;
  /** Сколько выездов со сдвигом не сходится: сняты, добавлены или стоят на прежнем времени. */
  unmatched: number;
  /**
   * Часы вернулись: выезды снова стоят на времени, которое было до прошлого
   * сдвига (`sameDepartureTimes`). Прогон пишет и false: запись без этого поля
   * сделана до 30.12, и сдвиг это или возврат, по ней не узнать.
   */
  returned?: boolean;
}

const CLOCK_SHIFTS = [-12, 12, -9, 9] as const;
/** Меньше выездов — не узнать, часы это или перенос. */
const CLOCK_MIN_DEPARTURES = 5;
const CLOCK_MIN_SHARE = 0.9;
const HOUR_MS = 3_600_000;
const START_LABEL = /^начало(?![а-яё])/i;

/** Начала выездов страницы (мс, показанное время как есть) и строки календаря, из которых они прочитаны. */
function departuresOf(text: string): { starts: Set<number>; lines: Set<string> } {
  const starts = new Set<number>();
  const used = new Set<string>();
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (!START_LABEL.test(lines[i]) || /\d/.test(lines[i])) continue;
    let day: string | null = null;
    let time: string | null = null;
    const block: string[] = [];
    for (let j = i + 1; j < lines.length && j <= i + END_LOOKBACK; j++) {
      const line = lines[j];
      if (isEndLabel(line)) continue;
      if (!isCalendarLine(line) || MONTH_HEADER.test(line)) break;
      block.push(line);
      day ??= datesOf(line).days[0] ?? null;
      time ??= /(\d{1,2}:\d{2})/.exec(line)?.[1] ?? null;
    }
    if (day === null || time === null) continue;
    const at = Date.parse(`${day}T${time.padStart(5, '0')}:00Z`);
    if (Number.isNaN(at)) continue;
    starts.add(at);
    for (const l of block) used.add(l);
    // Заголовок месяца выезда: у выезда 1 января сдвиг назад рисует «Декабрь 2026».
    const month = MONTH_NAMES[Number(day.slice(5, 7)) - 1]!;
    used.add(`${month[0]!.toUpperCase()}${month.slice(1)} ${day.slice(0, 4)}`);
  }
  return { starts, lines: used };
}

/**
 * Выезды страницы стоят на том же времени, что в прежнем снимке. 30.12 часы
 * «Лагуны» вернулись на место, а сравнение с одним вчерашним снимком назвало
 * это новым сбоем и просило уточнить у партнёра (#4894). Поэтому второй сдвиг
 * сверяется со снимком, снятым до первого. Дни, которых в прежнем календаре
 * ещё не было, не судятся: календарь на два месяца вперёд прирастает каждый день.
 */
export function sameDepartureTimes(beforeText: string, nextText: string): boolean {
  const before = departuresOf(beforeText).starts;
  const last = Math.max(...before);
  const next = [...departuresOf(nextText).starts].filter((at) => at <= last);
  return next.length >= CLOCK_MIN_DEPARTURES && next.filter((at) => before.has(at)).length >= next.length * CLOCK_MIN_SHARE;
}

interface FoundShift {
  clock: ClockShift;
  /** Разница без строк, которые объясняет сдвиг. */
  rest(d: TextDiff): TextDiff;
}

function clockShiftOf(prevText: string, nextText: string, today: string): FoundShift | null {
  const prev = departuresOf(prevText);
  const next = departuresOf(nextText);
  let best: ClockShift | null = null;
  for (const hours of CLOCK_SHIFTS) {
    const by = hours * HOUR_MS;
    const moved = [...next.starts].filter((at) => !prev.starts.has(at) && prev.starts.has(at - by)).length;
    const fresh = [...next.starts].filter((at) => !prev.starts.has(at - by));
    // Сегодняшний и прошедший выезд сайт снимает сам. Какое из двух времён
    // верное, не знаем, поэтому прошедшим зовём тот, что прошёл по обоим.
    const gone = [...prev.starts].filter((at) => !next.starts.has(at + by) && new Date(Math.max(at, at + by)).toISOString().slice(0, 10) > today);
    // Выезд, оставшийся на прежнем времени, попал в оба списка: он один.
    const unmatched = new Set([...gone, ...fresh]).size;
    if (moved < CLOCK_MIN_DEPARTURES || moved < (moved + unmatched) * CLOCK_MIN_SHARE) continue;
    if (!best || unmatched < best.unmatched) best = { hours: Math.abs(hours) as ClockShift['hours'], departures: moved, unmatched };
  }
  if (!best) return null;
  const calendar = new Set([...prev.lines, ...next.lines]);
  const { hours } = best;
  return {
    clock: best,
    rest: (d) => withoutShiftedLines(
      { removed: d.removed.filter((l) => !calendar.has(l)), added: d.added.filter((l) => !calendar.has(l)) }, hours),
  };
}

/**
 * Время выезда вне календаря: «Ближайший выезд: 30 декабря 2026 в 09:00» сдвиг
 * часов меняет вместе с календарём. Пара строк гасится, только когда слова те
 * же, а дата со временем сдвинулись ровно на те же часы. Дата без времени
 * остаётся в отчёте: часы это или правка, по ней не видно.
 */
function withoutShiftedLines(d: TextDiff, hours: ClockShift['hours']): TextDiff {
  const read = (line: string) => {
    const { days, rest } = datesOf(line);
    const times = rest.match(TIME_IN_LINE) ?? [];
    const time = times.length === 1 ? /^\D*(\d{1,2}:\d{2})$/.exec(times[0]!)?.[1] : undefined;
    const at = days.length === 1 && days[0] && time ? Date.parse(`${days[0]}T${time.padStart(5, '0')}:00Z`) : NaN;
    return { at, words: rest.replace(TIME_IN_LINE, ' ').replace(WEEKDAY_RE, ' ').replace(/\s+/g, ' ').trim() };
  };
  const added = [...d.added];
  const removed = d.removed.filter((line) => {
    const was = read(line);
    const i = added.findIndex((l) => {
      const now = read(l);
      return now.words === was.words && Math.abs(now.at - was.at) === hours * HOUR_MS;
    });
    if (i < 0) return true;
    added.splice(i, 1);
    return false;
  });
  return { removed, added };
}

/** Изменились только часы, и все выезды со сдвигом сошлись: сверять в карточке нечего. */
function onlyClock(r: PageReport): boolean {
  return r.event === 'changed' && r.diff?.clock?.unmatched === 0 && r.diff.removed.length === 0 && r.diff.added.length === 0;
}

/** Часы вернулись, и больше на странице ничего не изменилось: делать по ней нечего. */
function onlyReturned(r: PageReport): boolean {
  return onlyClock(r) && r.diff?.clock?.returned === true;
}

/** Что случилось с часами — словами. Причина — предположение, и сказана как предположение. */
function clockWords({ hours, returned }: ClockShift): string {
  if (returned) return `время выездов снова прежнее: недавний сдвиг на ${hours} часов на сайте исправлен`;
  return `время почти всех выездов сдвинулось ровно на ${hours} часов. Похоже, на сайте сменился часовой пояс`;
}

/** Выезды, которых сдвиг не объясняет, — числом на страницу; нет таких — пусто. */
function unmatchedWords(group: PageReport[]): string {
  const pages = group.filter((r) => r.diff!.clock!.unmatched > 0);
  if (pages.length === 0) return '';
  return ` Со сдвигом сходятся не все выезды, сверьте календарь: ${pages.map((r) => `${what(r.page)} — ${r.diff!.clock!.unmatched}`).join(', ')}.`;
}

/**
 * Запрещает ли robots.txt наш путь. Группа нашего имени, иначе группа `*`;
 * побеждает самое длинное совпавшее правило, Allow — при равной длине.
 * Пустой или недоступный robots.txt ничего не запрещает.
 */
export function robotsDisallows(robotsTxt: string | null, path: string, agent = 'vedarsitewatch'): boolean {
  if (!robotsTxt) return false;
  interface Group { agents: string[]; rules: Array<{ allow: boolean; prefix: string }> }
  const groups: Group[] = [];
  let cur: Group | null = null;
  let lastWasAgent = false;
  for (const raw of robotsTxt.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    const m = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(line);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const value = m[2].trim();
    if (key === 'user-agent') {
      if (!cur || !lastWasAgent) { cur = { agents: [], rules: [] }; groups.push(cur); }
      cur.agents.push(value.toLowerCase());
      lastWasAgent = true;
    } else if ((key === 'disallow' || key === 'allow') && cur) {
      lastWasAgent = false;
      if (key === 'disallow' && value === '') continue;
      cur.rules.push({ allow: key === 'allow', prefix: value });
    } else {
      lastWasAgent = false;
    }
  }
  const own = groups.filter((g) => g.agents.some((a) => a !== '*' && agent.includes(a)));
  const chosen = own.length ? own : groups.filter((g) => g.agents.includes('*'));
  let best: { allow: boolean; len: number } | null = null;
  for (const g of chosen) {
    for (const r of g.rules) {
      if (!matchesRobotsPath(r.prefix, path)) continue;
      const len = r.prefix.length;
      if (!best || len > best.len || (len === best.len && r.allow)) best = { allow: r.allow, len };
    }
  }
  return best ? !best.allow : false;
}

function matchesRobotsPath(pattern: string, path: string): boolean {
  const anchored = pattern.endsWith('$');
  const body = anchored ? pattern.slice(0, -1) : pattern;
  const re = new RegExp(`^${body.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}${anchored ? '$' : ''}`);
  return re.test(path);
}

/** Снимок страницы — то, что о ней знает история. */
export interface Snapshot { outcome: PageOutcome; hash: string | null }

/** Что случилось со страницей по сравнению с прошлыми прогонами. */
export type WatchEvent =
  | { kind: 'baseline' }
  | { kind: 'same' }
  | { kind: 'changed' }
  | { kind: 'gone' }
  | { kind: 'back' }
  | { kind: 'failing' }
  | { kind: 'quiet' };

/**
 * Вердикт по истории. `prev` — прошлый снимок, `prevOk` — последний удачный
 * с текстом (с ним сравнивается текст), `prev2` — позапрошлый.
 *
 *  - первый удачный снимок — точка отсчёта, тревоги нет;
 *  - текст другой, чем в последнем удачном, — «изменилась»;
 *  - 404/410 впервые — «пропала»; пропала и пропала — молчим, уже сказано;
 *  - снова открылась после «пропала» — «вернулась»;
 *  - не открылась второй прогон подряд — «не открывается» (один отказ сети
 *    тревогой не считается), дальше молчим;
 *  - robots.txt запретил — не читали, это не изменение.
 */
export function watchEvent(now: Snapshot, prev: Snapshot | null, prev2: Snapshot | null, prevOkHash: string | null): WatchEvent {
  if (now.outcome === 'robots') return { kind: 'quiet' };
  if (now.outcome === 'gone') return prev?.outcome === 'gone' ? { kind: 'quiet' } : { kind: 'gone' };
  if (now.outcome === 'failed') {
    return prev?.outcome === 'failed' && prev2?.outcome !== 'failed' ? { kind: 'failing' } : { kind: 'quiet' };
  }
  if (prev?.outcome === 'gone') return { kind: 'back' };
  if (prevOkHash === null) return { kind: 'baseline' };
  return now.hash === prevOkHash ? { kind: 'same' } : { kind: 'changed' };
}

/** Страница под наблюдением: чья и каким нашим турам служит источником. */
export interface WatchedPage {
  url: string;
  /** partners.id — по нему задача в GitHub одна на партнёра. Нет — ключом служит имя. */
  partnerId?: string;
  partnerName: string;
  /** Названия наших живых туров, собранных с этой страницы; пусто — главная. */
  tours: string[];
  /**
   * Главная партнёра, у которого под наблюдением есть и страницы туров: даты
   * выездов на ней — ближайшие выезды туров, свой календарь каждый наш тур
   * держит на своей странице. Строки календаря главной не сравниваются (10.12).
   * Нет поля или false — даты сравниваются.
   */
  datesOnTourPages?: boolean;
  /**
   * Сайт ведёт платформа (`partners.site_managed_by_platform`, 1312). Тогда
   * изменение — наша правка или правка того, у кого остался доступ, и правда —
   * наши карточки, а не сайт. Нет поля — сайт не наш.
   */
  managedByUs?: boolean;
}

export interface PageReport {
  page: WatchedPage;
  event: WatchEvent['kind'];
  diff?: TextDiff;
  httpStatus?: number | null;
  /** Страница открылась, но больше потолка чтения: прочитана не целиком и не сравнивалась. */
  tooBig?: boolean;
  /** Хэш прочитанного текста; не прочитана — null. По нему видно, что разные туры отдают одну страницу. */
  textHash?: string | null;
}

const SHOW_LINES = 4;
const MESSAGE_CAP = 3600;

function shortUrl(url: string): string {
  return url.replace(/^https?:\/\//, '').replace(/\/$/, '');
}

function what(page: WatchedPage): string {
  if (page.tours.length === 0) return 'главная страница сайта';
  if (page.tours.length === 1) return `тур «${page.tours[0]}»`;
  return `туры ${page.tours.map((t) => `«${t}»`).join(', ')}`;
}

/** Страницы со сбившимися часами: группа на партнёра и сдвиг. */
function clockGroups(loud: PageReport[]): PageReport[][] {
  const groups = new Map<string, PageReport[]>();
  for (const r of loud) {
    if (r.event !== 'changed' || !r.diff?.clock) continue;
    const key = `${r.page.partnerName}\u0000${r.diff.clock.hours}\u0000${r.diff.clock.returned === true}`;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  return [...groups.values()];
}

/** Больше сообщений за прогон не шлём: остаток назван числом. */
const MAX_MESSAGES = 5;

/**
 * Одна и та же строка на стольких страницах партнёра — правка сайта, а не
 * одной карточки. Баннер акции или пункт меню стоит на каждой странице:
 * партнёр поменял его — и владельцу пришло бы по блоку с одной и той же
 * строкой на каждую страницу под наблюдением (у «Лагуны» их больше тридцати).
 * Такие строки сводятся в один блок на набор страниц; у страницы остаётся
 * только её собственное.
 */
export const SITE_WIDE_MIN_PAGES = 3;
/** Сколько страниц назвать в сводном блоке; остальные — числом. */
const SHOW_PAGES = 12;

interface SiteWideBlock {
  first: WatchedPage;
  pages: WatchedPage[];
  /** Сколько страниц этого партнёра прочитано в прогоне. */
  watched: number;
  removed: string[];
  added: string[];
}

/**
 * Делит изменения на общие для нескольких страниц партнёра и собственные.
 * Строки, пропавшие (или появившиеся) на одном и том же наборе страниц,
 * идут одним блоком: цена, сменившаяся у трёх туров, не смешивается с
 * баннером, сменившимся у тридцати, — и страницы названы у каждой свои.
 */
function splitSiteWide(reports: PageReport[]): { site: SiteWideBlock[]; own: Map<PageReport, TextDiff> } {
  const own = new Map<PageReport, TextDiff>();
  const site: SiteWideBlock[] = [];
  const byPartner = new Map<string, PageReport[]>();
  for (const r of reports) {
    if (r.event !== 'changed') continue;
    own.set(r, { removed: [...(r.diff?.removed ?? [])], added: [...(r.diff?.added ?? [])] });
    byPartner.set(r.page.partnerName, [...(byPartner.get(r.page.partnerName) ?? []), r]);
  }
  for (const [partner, group] of byPartner) {
    if (group.length < SITE_WIDE_MIN_PAGES) continue;
    // «сторона + строка» → на каких страницах группы она есть.
    const where = new Map<string, number[]>();
    group.forEach((r, n) => {
      for (const side of ['removed', 'added'] as const) {
        for (const line of new Set(r.diff?.[side] ?? [])) {
          const key = `${side}\u0000${line}`;
          where.set(key, [...(where.get(key) ?? []), n]);
        }
      }
    });
    const blocks = new Map<string, SiteWideBlock>();
    for (const [key, at] of where) {
      if (at.length < SITE_WIDE_MIN_PAGES) continue;
      const [side, line] = key.split('\u0000') as ['removed' | 'added', string];
      const pagesKey = at.join(',');
      let block = blocks.get(pagesKey);
      if (!block) {
        block = {
          first: group[at[0]].page, pages: at.map((n) => group[n].page),
          watched: reports.filter((r) => r.page.partnerName === partner).length, removed: [], added: [],
        };
        blocks.set(pagesKey, block);
        site.push(block);
      }
      block[side].push(line);
      for (const n of at) {
        const mine = own.get(group[n])!;
        mine[side] = mine[side].filter((l) => l !== line);
      }
    }
  }
  return { site, own };
}

/**
 * Сообщения владельцу. Пусто — сообщать нечего: точки отсчёта, «без перемен»
 * и молчащие исходы в Telegram не идут. Текст — HTML для parse_mode, всё
 * чужое экранировано: строки с сайта партнёра — не наша разметка.
 *
 * Не влезло в одно сообщение — идёт следующим, до MAX_MESSAGES. Отчёт 08.11
 * кончался строкой «ещё изменений: 14 — полностью в partner_page_snapshots»:
 * таблицу базы владелец не читает, и 14 изменений он не увидел вовсе.
 */
export function ownerMessages(reports: PageReport[]): string[] {
  const loud = reports.filter((r) => r.event === 'changed' || r.event === 'gone' || r.event === 'back' || r.event === 'failing');
  if (loud.length === 0) return [];
  const { site, own } = splitSiteWide(reports);
  const diffLinesOf = (d: TextDiff): string[] => {
    const lines = [
      ...d.removed.slice(0, SHOW_LINES).map((l) => `было: ${escapeHtml(cut(l))}`),
      ...d.added.slice(0, SHOW_LINES).map((l) => `стало: ${escapeHtml(cut(l))}`),
    ];
    const rest = Math.max(0, d.removed.length - SHOW_LINES) + Math.max(0, d.added.length - SHOW_LINES);
    if (rest > 0) lines.push(`и ещё строк: ${rest}`);
    return lines;
  };
  const blocks: string[] = [];
  for (const b of site) {
    const named = b.pages.slice(0, SHOW_PAGES).map((p) => escapeHtml(what(p))).join(', ');
    const more = b.pages.length > SHOW_PAGES ? ` и ещё ${b.pages.length - SHOW_PAGES}` : '';
    blocks.push([
      `<b>${escapeLine(b.first.partnerName)}</b>${b.first.managedByUs ? ' (сайт ведём мы)' : ''} — одна и та же правка на ${b.pages.length} страницах из ${b.watched} под наблюдением`,
      ...diffLinesOf(b),
      `страницы: ${named}${more}`,
    ].join('\n'));
  }
  for (const group of clockGroups(loud)) {
    const { page, diff } = group[0];
    const named = group.slice(0, SHOW_PAGES).map((r) => escapeLine(what(r.page))).join(', ');
    const more = group.length > SHOW_PAGES ? ` и ещё ${group.length - SHOW_PAGES}` : '';
    blocks.push(`<b>${escapeLine(page.partnerName)}</b>${page.managedByUs ? ' (сайт ведём мы)' : ''} — ${clockWords(diff!.clock!)}. `
      + `${diff!.clock!.returned ? 'Делать ничего не нужно.' : 'Само расписание этим не меняется: время в карточках по такому сдвигу не правьте.'} Страниц: ${group.length} — ${named}${more}.${escapeLine(unmatchedWords(group))}`);
  }
  for (const r of loud) {
    // Страница, у которой изменился только календарь, уже названа выше.
    if (r.diff?.clock && r.diff.removed.length === 0 && r.diff.added.length === 0) continue;
    const head = `<b>${escapeLine(r.page.partnerName)}</b>${r.page.managedByUs ? ' (сайт ведём мы)' : ''} — ${escapeHtml(what(r.page))}`;
    const url = escapeHtml(shortUrl(r.page.url));
    if (r.event === 'gone') {
      blocks.push(`${head}\nстраница пропала с сайта партнёра (${r.httpStatus ?? 404})\n${url}`);
    } else if (r.event === 'back') {
      blocks.push(`${head}\nстраница снова открывается\n${url}`);
    } else if (r.event === 'failing' && r.tooBig) {
      // Вчерашний отказ мог быть другим (сеть): «второй день» — про то, что страница не прочитана, причина — сегодняшняя.
      blocks.push(`${head}\nстраница второй день не прочитана; сегодня она больше потолка чтения: читается не целиком, изменения на ней не видны\n${url}`);
    } else if (r.event === 'failing') {
      blocks.push(`${head}\nстраница не открывается второй день${r.httpStatus ? ` (HTTP ${r.httpStatus})` : ''}\n${url}`);
    } else {
      // Собственное страницы; всё её изменение ушло в сводный блок — отдельного блока нет.
      const d = own.get(r) ?? { removed: [], added: [] };
      const whole = r.diff ?? { removed: [], added: [] };
      if (d.removed.length === 0 && d.added.length === 0 && whole.removed.length + whole.added.length > 0) continue;
      blocks.push(`${head}\n${url}\n${diffLinesOf(d).join('\n')}`);
    }
  }
  const title = `<b>Сайты партнёров: ${blocks.length === 1 && site.length === 0 && loud.length === 1 ? 'изменилась 1 страница' : `изменений — ${blocks.length}`}</b>`;
  // Направление сверки зависит от того, чей сайт: чужой поменялся — устарели
  // наши карточки; наш поменялся — сайт сверяется с карточками.
  // Страница больше потолка названа владельцу один раз, на второй день; дальше
  // она молчит и не сравнивается. Пока так — о ней напоминает каждое сообщение.
  const blind = reports.filter((r) => r.tooBig && r.event !== 'failing').map((r) => escapeHtml(shortUrl(r.page.url)));
  const tail = [
    loud.some((r) => !r.page.managedByUs && !onlyClock(r)) ? 'Наши карточки этих туров могли устареть — сверьте и поправьте.' : null,
    loud.some((r) => r.page.managedByUs)
      ? 'Сайт с пометкой «ведём мы» правим мы сами: если правка не наша — проверьте, у кого есть доступ. Правда там — наши карточки, сайт сверяется с ними.'
      : null,
    blind.length > 0 ? `Не читаются целиком и не сравниваются (больше потолка чтения): ${blind.slice(0, 5).join(', ')}${blind.length > 5 ? ` и ещё ${blind.length - 5}` : ''}` : null,
  ].filter(Boolean).join('\n');
  const messages: string[] = [];
  let body = title;
  let inBody = 0;
  let shown = 0;
  for (const b of blocks) {
    if (inBody > 0 && body.length + b.length + tail.length + 160 > MESSAGE_CAP) {
      if (messages.length + 1 >= MAX_MESSAGES) break;
      messages.push(body);
      body = '<b>Сайты партнёров — продолжение</b>';
      inBody = 0;
    }
    body += `\n\n${b}`;
    inBody++;
    shown++;
  }
  if (shown < blocks.length) {
    body += `\n\nещё изменений: ${blocks.length - shown} — не вошли в ${MAX_MESSAGES} сообщений; они записаны в журнале наблюдения на сервере`;
  }
  messages.push(`${body}\n\n${tail}`);
  return messages;
}

function cut(line: string): string {
  return line.length > 220 ? `${line.slice(0, 219)}…` : line;
}

/** Первый прогон: кого взяли под наблюдение — одним сообщением, чтобы владелец сверил список. */
export function baselineMessage(pages: WatchedPage[]): string | null {
  if (pages.length === 0) return null;
  const byPartner = new Map<string, { n: number; ours: boolean }>();
  for (const p of pages) {
    const was = byPartner.get(p.partnerName) ?? { n: 0, ours: false };
    byPartner.set(p.partnerName, { n: was.n + 1, ours: was.ours || p.managedByUs === true });
  }
  const lines = [...byPartner.entries()].map(([name, { n, ours }]) =>
    `${escapeLine(name)} — страниц: ${n}${ours ? ' · сайт ведём мы' : ''}`);
  return [
    '<b>Сайты партнёров: наблюдение начато</b>',
    '',
    ...lines,
    '',
    'Раз в сутки сверяю видимый текст этих страниц с прошлым разом и пишу сюда, если что-то поменялось.',
  ].join('\n');
}

// ─── Задача в GitHub по партнёру (слово владельца 05.12: «го» на «наблюдение
// само заводит одну задачу в GitHub на партнёра в сутки») ──────────────────
//
// До 05.12 сводка шла только владельцу в Telegram, и в работу её приходилось
// пересылать руками: сессии Telegram не читают. Теперь прод отдаёт в ответе
// готовый текст задачи по каждому партнёру, у которого что-то случилось, а
// workflow наблюдения заводит её своим токеном (scripts/partner-site-watch-issues.mjs):
// одна открытая задача на партнёра, новые дни — комментариями.
//
// Строк с сайта партнёра в задаче НЕТ (ревью безопасности на #4174).
// Репозиторий публичный, а маска redactPII закрывает только телефоны и почты:
// имя проводника или координаты места сбора из блока контактов ушли бы в
// публичную задачу и дальше — в ночной разбор задач зарубежной моделью. Задача
// говорит, ЧТО случилось и с какими страницами, числами; сами строки —
// в сводке владельцу и в журнале наблюдения на сервере, а страница партнёра
// открыта по ссылке. Наши названия туров и имя компании — с нашей же витрины.

/** Метка задач наблюдения. */
export const PARTNER_SITE_LABEL = 'partner-site';

export interface PartnerIssue {
  /** Ключ партнёра: по метке в теле задача находится на следующий день. */
  key: string;
  partner: string;
  title: string;
  body: string;
}

/** Наш текст (имя компании, название тура, адрес) — в публичную задачу: без упоминаний и разметки. */
export function issueText(text: string): string {
  return cut(text)
    .replace(/@/g, '＠')
    .replace(/[`*_[\]<>|]/g, ' ')
    .replace(/[\u0000-\u001f\u007f]/g, ' ');
}

function issueKey(page: WatchedPage): string {
  return page.partnerId ?? `name:${page.partnerName}`;
}

/** Метка в теле задачи: по ней скрипт находит открытую задачу партнёра. */
export function partnerIssueMarker(key: string): string {
  return `<!-- partner-site-watch:${key.replace(/-->/g, '')} -->`;
}

/**
 * Страницы разных туров партнёра отдают один и тот же текст. Так выглядит
 * сайт, у которого страницы туров сломаны или переделаны и показывают общий
 * каталог (05.12, «Край Вулканов»: 53 «изменения» на 11 страницах были одной
 * этой поломкой). Сверять с такими страницами наши карточки нельзя.
 *
 * Группа считается, только если хоть одна её страница изменилась или снова
 * открылась в этом прогоне: два адреса, давно отдающие одну страницу, — не сегодняшнее событие.
 * Возвращаются только страницы группы — остальные изменения партнёра
 * (настоящая смена цены на своей странице) этим признаком не накрываются.
 */
export function toursSharingOnePage(reports: PageReport[]): PageReport[] {
  const byHash = new Map<string, PageReport[]>();
  for (const r of reports) {
    if (!r.textHash || r.page.tours.length === 0) continue;
    byHash.set(r.textHash, [...(byHash.get(r.textHash) ?? []), r]);
  }
  // Адрес в прогоне читается один раз: две записи с одним хэшем — две разные страницы.
  // Сегодняшнее событие — изменилась или снова открылась (после 404 сайт мог
  // вернуть все туры одним каталогом).
  return [...byHash.values()].filter((g) => g.length >= 2 && g.some((r) => r.event === 'changed' || r.event === 'back')).flat();
}

function pageLine(r: PageReport, tail = ''): string {
  return `- ${issueText(what(r.page))} — ${issueText(r.page.url)}${tail}`;
}

/**
 * Задачи по партнёрам за прогон: только у кого что-то случилось — изменение,
 * пропавшая, вернувшаяся или второй день не открывающаяся страница. Точки
 * отсчёта и «без перемен» задач не дают.
 */
export function partnerIssues(reports: PageReport[], today: string): PartnerIssue[] {
  const loudKinds = new Set(['changed', 'gone', 'back', 'failing']);
  const byPartner = new Map<string, PageReport[]>();
  for (const r of reports) byPartner.set(issueKey(r.page), [...(byPartner.get(issueKey(r.page)) ?? []), r]);
  const out: PartnerIssue[] = [];
  for (const [key, group] of byPartner) {
    const loud = group.filter((r) => loudKinds.has(r.event));
    // Часы сайта вернулись на место — делать нечего, задачи нет.
    if (loud.every(onlyReturned)) continue;
    const partner = issueText(group[0].page.partnerName);
    const ours = group.some((r) => r.page.managedByUs);
    const shared = toursSharingOnePage(group);
    const sharedSet = new Set(shared);
    const clock = clockGroups(loud);
    // Сбились только часы — сверять в карточке нечего.
    const tours = [...new Set(loud.filter((r) => !onlyClock(r)).flatMap((r) => r.page.tours))];
    // Туры, чья страница отдаёт общий список, сверить нельзя; остальные — можно.
    const sharedTours = new Set(shared.flatMap((r) => r.page.tours));
    const blind = tours.filter((t) => sharedTours.has(t));
    const checkable = tours.filter((t) => !sharedTours.has(t));
    // «Снова открылась» — не правка и не отказ: в пункт про главную не идёт.
    const homeLoud = loud.some((r) => !onlyClock(r) && r.page.tours.length === 0 && r.event !== 'back');
    const parts: string[] = [
      partnerIssueMarker(key),
      `**Сайт партнёра «${partner}» — ${today}.** Наблюдение прочитало страниц: ${group.length}, событий: ${loud.length}.`,
      '',
    ];
    if (shared.length > 0) {
      parts.push(
        `**Страницы разных туров отдают одну и ту же страницу (${shared.length} из ${group.length}).** `
        + 'Похоже, страницы этих туров на сайте партнёра сломаны или переделаны и показывают общий список. '
        + 'Сверять с ними наши карточки нельзя: изменения на них (пометка «одна страница на разные туры») — не правка туров. '
        + 'Остальные страницы ниже — как обычно. Стоит сказать партнёру.',
        '',
      );
    }
    for (const g of clock) {
      parts.push(
        `**${g[0].diff!.clock!.returned ? 'Время снова прежнее' : 'Сбилось время'} (страниц: ${g.length}):** ${clockWords(g[0].diff!.clock!)}. Само расписание этим не меняется: время в карточках по такому сдвигу не правится.`,
        ...g.map((r) => pageLine(r, r.diff!.clock!.unmatched > 0 ? ` (со сдвигом не сходится выездов: ${r.diff!.clock!.unmatched} — сверьте календарь)` : '')), '',
      );
    }
    const changed = loud.filter((r) => r.event === 'changed' && !onlyClock(r));
    if (changed.length > 0) {
      parts.push('**Изменился текст:**', ...changed.map((r) => pageLine(r,
        ` (строк пропало: ${r.diff?.removed.length ?? 0}, появилось: ${r.diff?.added.length ?? 0})`
        + (sharedSet.has(r) ? ' — одна страница на разные туры' : ''))), '');
    }
    const gone = loud.filter((r) => r.event === 'gone');
    const failing = loud.filter((r) => r.event === 'failing');
    const back = loud.filter((r) => r.event === 'back');
    if (gone.length > 0) parts.push('**Пропали с сайта:**', ...gone.map((r) => pageLine(r, ` (${r.httpStatus ?? 404})`)), '');
    if (failing.length > 0) parts.push('**Не открываются второй день:**', ...failing.map((r) => pageLine(r, r.tooBig ? ' (больше потолка чтения)' : r.httpStatus ? ` (HTTP ${r.httpStatus})` : '')), '');
    if (back.length > 0) parts.push('**Снова открываются:**', ...back.map((r) => pageLine(r, sharedSet.has(r) ? ' — одна страница на разные туры' : '')), '');
    parts.push(
      'Сами строки с сайта партнёра в задачу не идут: репозиторий публичный, а в них бывают имена и контакты людей. '
      + 'Они — в сводке владельцу в Telegram и в журнале наблюдения на сервере; страницу можно открыть по ссылке.'
      + (ours ? '' : ' Наши карточки по сайту автоматически не правятся (§0).'),
      '',
      '**Что сделать**',
      ...(ours
        ? ['- [ ] Сайт ведём мы: если правка не наша — выяснить, у кого есть доступ. Правда — наши карточки, сайт сверяется с ними.']
        : [
          ...(checkable.length > 0
            ? [`- [ ] Сверить наши карточки: ${checkable.map((t) => `«${issueText(t)}»`).join(', ')} — цена, дни, даты, состав.`]
            : []),
          // Главная туров не называет, но её правка (условия, цены «от», контакты)
          // касается всех карточек партнёра — отдельным пунктом, всегда.
          ...(homeLoud
            ? ['- [ ] Главная сайта изменилась или не открывается — посмотреть, не сменились ли общие условия: цены, сезон, контакты.']
            : []),
          ...(blind.length > 0
            ? [`- [ ] Сверить нельзя, пока страница отдаёт общий список: ${blind.map((t) => `«${issueText(t)}»`).join(', ')} — вернуться, когда партнёр починит.`]
            : []),
          ...(gone.length > 0 ? ['- [ ] Тур пропал с сайта партнёра — снимать ли его с витрины, решает человек.'] : []),
        ]),
      ...(!ours && clock.some((g) => !g[0].diff!.clock!.returned) ? ['- [ ] Уточнить у партнёра, верно ли время выездов на его сайте.'] : []),
      ...(shared.length > 0 ? ['- [ ] Сказать партнёру, что страницы туров на его сайте показывают одну страницу.'] : []),
    );
    out.push({ key, partner, title: `Сайт партнёра «${partner}»: сверить карточки туров`, body: parts.join('\n') });
  }
  return out;
}
