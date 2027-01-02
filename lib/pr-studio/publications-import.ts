/**
 * PR-студия: разбор ручного реестра publications-list.md.
 *
 * Файл дописывался кусками с ноября, поэтому форматы строк разные:
 *   - **Площадка** — заголовок — URL — 200
 *   - **2026-12-26 | X (@pospkam, лонгрид) | Опубликовано:** [Заголовок](URL) — UTM: …
 *   - 22.11.2026 (Камчатка) **Matters** — заголовок — URL — 200
 *   - 2026-11-15 «Заголовок» — URL                      (площадка из заголовка раздела)
 *   - 27.11.2026 (Камчатка) X: анонс … URL
 *   - vc.ru «Заголовок» (…): URL — 01.12.2026
 *   - 2026-12-20 | Ranken | URL | target: URL-с-UTM
 *   - 2026-12-26 | YouTube Shorts | Заголовок | URL | URL-с-UTM
 *   | 2026-12-21 | ВКонтакте | Пост + ВК Клип | Заголовок | URL | Опубликовано |
 *   | 2026-12-26 | VK Клипы | Заголовок | URL | слаг кампании |
 *   тред: несколько URL через « · »
 *   UTM отдельной строкой под публикацией или в заголовке раздела
 *
 * Чего в строке нет, того нет и в записи: не названный заголовок — null, а не
 * имя площадки (§4.0).
 *
 * Раздел «Что проверено и в список не вошло» — не публикации: его строки
 * возвращаются в skipped с причиной, а не теряются молча.
 *
 * Чистый разбор без базы: запись — lib/pr-studio/registry.ts и
 * scripts/import-pr-publications.ts.
 */
import { decodeHtmlEntities } from '@/lib/html/entities';
import { isRealDate, kamchatkaDate } from '@/lib/analytics/kamchatka-day';
import { platformCode } from './platforms';
import { uniqueSets, utmSetsIn, type UtmSet } from './utm-sets';

export { platformCode } from './platforms';

/** Ключ идемпотентной записи: тот же, что у разбора publications-list.md. */
export function publicationSourceKey(url: string): string {
  return `publications-list:${normalizeUrlKey(url)}`;
}

export const PUBLICATION_STATUSES = [
  'idea', 'draft', 'pending_approval', 'approved', 'scheduled', 'moderation', 'published', 'archived',
] as const;
export type PrPublicationStatus = (typeof PUBLICATION_STATUSES)[number];

export interface ImportedPublication {
  sourceKey: string;
  /** null — заголовка в строке нет. */
  title: string | null;
  platform: string;
  /** Как площадка названа в списке. */
  platformLabel: string;
  status: PrPublicationStatus;
  /** YYYY-MM-DD, если дата названа в строке или в адресе. У неопубликованной — план выхода или день подачи. */
  publishedDate: string | null;
  url: string | null;
  /** Другие адреса той же публикации (тред из нескольких постов). */
  extraUrls: string[];
  /** Ссылка на vedarai.ru из публикации, если она записана. */
  canonicalUrl: string | null;
  /** Все наборы меток публикации, без повторов. */
  utmSets: UtmSet[];
  notes: string | null;
  section: string;
  line: number;
}

export interface SkippedLine {
  line: number;
  section: string;
  reason: string;
  text: string;
}

export interface PublicationsParseResult {
  records: ImportedPublication[];
  skipped: SkippedLine[];
  /** Строки-записи, формат которых не распознан. Должно быть пусто. */
  unparsed: SkippedLine[];
  /** Повторные записи той же публикации (тот же source_key). */
  duplicates: Array<{ line: number; firstLine: number; sourceKey: string }>;
}

const EXCLUDED_SECTION = /не\s+вошло/iu;

function sectionPlatform(section: string): string | null {
  const s = section.replace(/^#+\s*/, '');
  const m = /^(WordPress\.com|Mataroa|Qiita|X)(?![\p{L}\p{N}])/u.exec(s);
  return m ? m[1] : null;
}

const URL_RE = /https?:\/\/[^\s<>"'«»|`]+/giu;

function cleanUrl(u: string): string {
  let s = u.replace(/[.,;:!?*]+$/u, '');
  while (s.endsWith(')') && s.split('(').length < s.split(')').length) s = s.slice(0, -1);
  return s;
}

function urlsIn(text: string): Array<{ url: string; index: number }> {
  return [...text.matchAll(URL_RE)].map((m) => ({ url: cleanUrl(m[0]), index: m.index }));
}

function isVedar(url: string): boolean {
  if (!URL.canParse(url)) return false;
  return new URL(url).hostname.toLowerCase().replace(/^www\./, '') === 'vedarai.ru';
}

/** Убирает markdown-разметку и лишние пробелы. */
function plain(s: string): string {
  return s
    .replace(/\*\*/g, '')
    .replace(/`/g, '')
    .replace(/\s+/g, ' ')
    .replace(/^[\s—–:;,-]+|[\s—–:;,]+$/gu, '')
    .trim();
}

const real = (iso: string): string | null => (isRealDate(iso) ? iso : null);
const dmy = (d: string, m: string, y: string) => real(`${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`);
/** Год к «2.12»: реестр ведётся с ноября 2026, поэтому январь–октябрь без года — уже 2027. */
const listYear = (month: string) => (Number(month) >= 11 ? '2026' : '2027');

/** Дата публикации из текста строки: ISO в начале, ДД.ММ.ГГГГ, «(2.12)», «опубликовано 2.12». */
function dateFromText(text: string): string | null {
  let m = /^\s*(\d{4}-\d{2}-\d{2})/u.exec(text);
  if (m) return real(m[1]);
  m = /(?:^|\s|\()(\d{1,2})\.(\d{1,2})\.(\d{4})/u.exec(text);
  if (m) return dmy(m[1], m[2], m[3]);
  m = /(?:\(|опубликовано\s+)(\d{1,2})\.(\d{1,2})(?=[,)\s]|$)/iu.exec(text);
  if (m) return dmy(m[1], m[2], listYear(m[2]));
  return null;
}

/** Номер поста X: старшие биты — миллисекунды от этой точки, их ставит сам X. */
const X_EPOCH_MS = 1288834974657;
const X_STATUS = /^https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/[^/?#]+(?:\/[^/?#]+)?\/status\/([12]\d{18})(?![0-9])/iu;
/** Ведара до этого дня не было: более ранняя дата значит, что номер не тот. */
const FIRST_DAY = '2025-01-01';

/**
 * Дата из адреса, только когда адрес называет её сам (#5056): день в пути
 * WordPress (/2026/11/15/) и номер поста X. Время пересчитано в камчатский
 * день. У прочих площадок адрес даты не несёт — null, а не догадка. Старые
 * записи тем же правилом заполнила миграция 1673.
 */
export function dateFromUrl(url: string | null): string | null {
  if (!url) return null;
  const x = X_STATUS.exec(url);
  if (x) {
    const ms = Math.floor(Number(x[1]) / 2 ** 22) + X_EPOCH_MS;
    const day = kamchatkaDate(new Date(ms));
    return day >= FIRST_DAY && ms <= Date.now() ? day : null;
  }
  // Первый настоящий день в пути, как и в 1673: «31 февраля» впереди не мешает.
  for (const m of url.matchAll(/\/(20\d{2})\/(\d{2})\/(\d{2})(?=\/)/gu)) {
    const day = real(`${m[1]}-${m[2]}-${m[3]}`);
    if (day) return day;
  }
  return null;
}

/** Модерация уже позади или её нет: «прошло модерацию», «без модерации». */
const MODERATION_PASSED = /(?:без|прош[её]?л\p{L}*|пройден\p{L}*|после|одобрен\p{L}*)\s+модераци|модераци\p{L}*\s+(?:прой|прош|не\s+(?:нуж|треб)|одобр)/iu;
const MODERATION = /модераци|модерир|ожидает\s+(?:проверки|одобрения\s+площадк)|жд[её]т\s+проверки|заявк\p{L}*\s+(?:отправлен|подан)|(?:отправлен|подан)\p{L}*\s+заявк|(?:pending|under|in)\s+(?:review|moderation)|awaiting\s+(?:review|moderation|approval)/iu;
// Левая граница слова — захватом, не lookbehind: Safari до 16.4 падает на нём при загрузке модуля.
const DRAFT = /черновик|(?:^|\P{L})draft(?!\p{L})/iu;
const SCHEDULED = /запланирован|отложенн|по\s+таймеру|(?:^|\P{L})(?:выйдет|scheduled)(?!\p{L})/iu;
const PUBLISHED = /(?:^|\P{L})(?:опубликован|(?:published|вышл[ао])(?!\p{L}))/iu;
const NOT_PUBLISHED = /не\sопубликован/giu;
const ARCHIVED = /пропущен|не отправлял|бросаем/iu;

/**
 * Статус публикации.
 * - about — строка без заголовка: слова модерации, черновика и плана ищутся здесь;
 * - tail — хвост после адреса («— опубликовано», «— 200»): в описании бывает
 *   «пропущен» про другой пост, поэтому архив читается только из хвоста.
 */
function statusFrom(about: string, url: string | null, tail: string): PrPublicationStatus {
  if (MODERATION.test(about) && !MODERATION_PASSED.test(about)) return 'moderation';
  if (ARCHIVED.test(tail.trim() ? tail : about)) return 'archived';
  const published = PUBLISHED.test(about.replace(NOT_PUBLISHED, ' '));
  if (!published && SCHEDULED.test(about)) return 'scheduled';
  if (!published && DRAFT.test(about)) return 'draft';
  return published || url ? 'published' : 'idea';
}

export function normalizeUrlKey(url: string): string {
  if (!URL.canParse(url)) return url.toLowerCase();
  const u = new URL(url);
  const host = u.hostname.toLowerCase().replace(/^www\./, '').replace(/^vk\.ru$/, 'vk.com');
  return `${host}${u.pathname.replace(/\/+$/, '')}${u.search}`;
}

function slugKey(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9а-яё]+/giu, '-').replace(/^-+|-+$/g, '').slice(0, 120);
}

/**
 * Отпечаток строки списка. Лежит в начале pr_publications.notes с первой
 * загрузки, поэтому запись узнаётся по нему и тогда, когда новый разбор дал ей
 * другой ключ. Менять правило нельзя: прежние записи перестанут узнаваться.
 */
export const lineMark = (raw: string): string => plain(raw.trim().slice(0, 2000));
export const EXTRA_URLS_MARK = ' | ещё адреса: ';

interface Draft {
  platformLabel: string;
  title: string | null;
  urls: string[];
  target: string | null;
  /** Строка без заголовка — по ней судится статус. */
  about: string;
  /** Хвост строки после адреса публикации. */
  tail: string;
  dateText: string;
}

/** Строка, где markdown-ссылки заменены адресами, а их текст сохранён отдельно. */
interface Normalized {
  text: string;
  titles: Map<string, string>;
}

const MD_LINK = /(!?)\[((?:[^[\]]|\[[^[\]]*\])*)\]\(\s*<?(https?:\/\/[^\s()<>]*(?:\([^\s()<>]*\)[^\s()<>]*)*)>?(?:\s+"[^"]*")?\s*\)/giu;
/** Слово «ссылка» вместо заголовка — не заголовок. */
const EMPTY_LINK_TEXT = /^(?:https?:\/\/\S+|ссылка|пост|статья|публикация|открыть|читать|тут|здесь|link|post|url|видео|клип)$/iu;

function normalize(raw: string): Normalized {
  const titles = new Map<string, string>();
  const text = decodeHtmlEntities(raw).replace(/\\([_&?=[\]()*])/gu, '$1')
    .replace(MD_LINK, (_all, image: string, label: string, url: string) => {
      if (image) return ' ';
      const t = plain(label);
      if (t && !EMPTY_LINK_TEXT.test(t) && !titles.has(cleanUrl(url))) titles.set(cleanUrl(url), t);
      return ` ${url} `;
    })
    .replace(/`/g, ' ');
  return { text: text.trim(), titles };
}

function splitDash(s: string): string[] {
  return s.split(/\s+—\s+/u).map((p) => p.trim()).filter(Boolean);
}

function insideParens(text: string, index: number): boolean {
  let depth = 0;
  for (let i = 0; i < index; i += 1) {
    if (text[i] === '(') depth += 1;
    else if (text[i] === ')' && depth > 0) depth -= 1;
  }
  return depth > 0;
}

/** Адреса публикации и цели на vedarai.ru: первый внешний адрес вне скобок, затем любой внешний, затем свой без меток. */
function pickUrls(text: string): { pub: string | null; at: number; extra: string[]; target: string | null } {
  const urls = urlsIn(text);
  const outside = urls.filter((u) => !insideParens(text, u.index));
  const external = outside.filter((u) => !isVedar(u.url));
  const pub = external[0]
    ?? urls.find((u) => !isVedar(u.url))
    ?? outside.find((u) => !/[?&]utm_/iu.test(u.url)) ?? null;
  const targets = urls.filter((u) => isVedar(u.url) && u.url !== pub?.url).map((u) => u.url);
  return {
    pub: pub?.url ?? null,
    at: pub?.index ?? -1,
    extra: [...new Set(external.map((u) => u.url))].filter((u) => u !== pub?.url),
    target: targets.find((u) => /utm_/iu.test(u)) ?? targets[0] ?? null,
  };
}

const afterUrl = (text: string, url: string | null) => (url ? text.slice(text.indexOf(url) + url.length) : text);

const DATE_CELL = /^(?:\d{4}-\d{2}-\d{2}|\d{1,2}\.\d{1,2}\.\d{4})(?!\d)/u;
/** Ячейка только о состоянии: «Опубликовано», «На модерации», «200». */
const STATUS_CELL = /^(?:опубликован\p{L}*|на модерации|ожидает[^—:]*|жд[её]т[^—:]*|черновик|запланирован\p{L}*|отложен\p{L}*|published|draft|scheduled|pending\p{L}*|\d{3})(?:\s+\d{1,2}\.\d{1,2}(?:\.\d{4})?)?(?=\s*(?:[:—–-]|$))/iu;
const SLUG_CELL = /^[a-z0-9]+(?:[-_][a-z0-9]+)+$/u;

/** Слова о состоянии публикации, а не её заголовок: «Заявка отправлена, ожидает модерации». */
const isState = (words: string): boolean => STATUS_CELL.test(words)
  || (!/[«"“]/u.test(words) && [MODERATION, ARCHIVED, SCHEDULED, DRAFT].some((re) => re.test(words)));

/** Состояние перед двоеточием: «Черновик: Маршрут на январь» → «Маршрут на январь». */
const withoutState = (cell: string): string => {
  const m = /^([^:«"]{1,80}):\s*(.*)$/u.exec(cell);
  return m && isState(m[1]) ? m[2] : cell;
};

/**
 * Заголовок без служебных слов списка: «пост: «Экскурсии» (28.11.2026; utm_…)» → «Экскурсии».
 * Скобки в конце снимаются, только когда в них дата, адрес или метка.
 */
function tidyTitle(raw: string): string | null {
  const t = plain(raw.replace(/\s*\([^()]*(?:\d{1,2}\.\d{1,2}|https?:\/\/|utm_)[^()]*\)\s*$/iu, ''));
  const quoted = /^(?:[\p{L} ]{1,30}:\s*)?«(.+)»$/u.exec(t);
  // «А» и «Б» — два названия, внешней пары кавычек тут нет.
  if (quoted && !/^[^«]*»/u.test(quoted[1])) return quoted[1].trim() || null;
  return t || null;
}

/** «дата | площадка | …» — строкой списка или строкой таблицы. Дата — первая ячейка, площадка — вторая. */
function parseCells(cells: string[], titles: Normalized['titles']): Draft | null {
  if (cells.length < 3 || !DATE_CELL.test(cells[0])) return null;
  const [date, platformLabel, ...rest] = cells;
  const text = rest.join(' | ');
  const { pub, extra, target } = pickUrls(text);
  const urlAt = pub ? rest.findIndex((c) => c.includes(pub)) : rest.length;

  // Заголовок — текст ссылки; иначе последняя текстовая ячейка перед адресом
  // («вид» публикации стоит раньше); иначе слова в одной ячейке с адресом.
  const isWords = (c: string) => c !== '' && !isState(c) && !SLUG_CELL.test(c) && !/^(?:target|цель|utm|метки)\s*:/iu.test(c) && urlsIn(c).length === 0;
  let title: string | null = (pub && titles.get(pub)) || rest.slice(0, urlAt).map(withoutState).filter(isWords).pop() || null;
  if (!title && pub) {
    const before = plain(withoutState(rest[urlAt].slice(0, rest[urlAt].indexOf(pub))));
    title = before && isWords(before) && !/^(?:target|цель|utm|метки)(?!\p{L})/iu.test(before) ? before : null;
  }
  return {
    platformLabel, title, urls: pub ? [pub, ...extra] : [], target,
    about: `${platformLabel} | ${title ? text.replace(title, ' ') : text}`,
    tail: afterUrl(text, pub), dateText: date,
  };
}

/** Слаг кампании отдельной ячейкой: «| avachinsky-sukhaya |» в конце таблицы. */
function campaignCell(cells: string[]): UtmSet[] {
  const last = cells[cells.length - 1];
  return cells.length >= 5 && SLUG_CELL.test(last) ? [{ source: null, medium: null, campaign: last }] : [];
}

const cellsOf = (line: string) => line.replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());

/** Разбор одной строки-записи. null — формат не распознан. */
function parseRecord({ text: line, titles }: Normalized, section: string): Draft | null {
  if (line.startsWith('|')) return parseCells(cellsOf(line.replace(/\*\*/g, '')), titles);
  if (!line.startsWith('- ')) return null;
  const body = line.slice(2).trim();

  // «- 2026-12-26 | …» и «- **2026-12-26 | … | Опубликовано:** …»
  const bare = body.replace(/\*\*/g, '').trim();
  if (/^(?:\d{4}-\d{2}-\d{2}|\d{1,2}\.\d{1,2}\.\d{4})\s*\|/u.test(bare)) return parseCells(cellsOf(bare), titles);

  // «- **Площадка** — …» или «- дата (Камчатка) **Площадка** — …»
  const bold = /^(?:(\d{1,2}\.\d{1,2}\.\d{4}|\d{4}-\d{2}-\d{2})\s*(?:\([^)]*\))?\s*(?:—\s*)?)?\*\*(.+?)\*\*\s*(\([^)]*\)\s*)?(.*)$/u.exec(body);
  if (bold) {
    const label = plain(bold[2]);
    const rest = bold[4].trim();
    const { pub, extra, target } = pickUrls(rest);
    // Заголовок — части до части с адресом публикации.
    const titleParts: string[] = [];
    for (const p of splitDash(rest)) {
      if (pub && p.includes(pub)) break;
      titleParts.push(p);
    }
    let title: string | null = plain(titleParts.join(' — ')) || null;
    // «**Ranken** блог …: «Заголовок» (…) URL» — без тире; берём заголовок в «».
    const quoted = /«(.+?)»/u.exec(rest);
    if (quoted && (!title || /^(?:блог|канал)(?!\p{L})/iu.test(title)) && quoted.index < (pub ? rest.indexOf(pub) : rest.length)) {
      title = quoted[1].trim();
    }
    title = (pub && titles.get(pub)) || (title && !isState(title) ? title : null);
    const tail = afterUrl(rest, pub);
    return {
      platformLabel: label, title, urls: pub ? [pub, ...extra] : [], target,
      // Без адреса строка и есть описание состояния («заявка отправлена …»), вырезать из неё нечего.
      about: `${label} ${bold[3] ?? ''} ${title && pub ? rest.replace(title, ' ') : rest}`,
      tail, dateText: bold[1] ?? `${titleParts.join(' — ')} ${tail}`,
    };
  }

  const fromSection = sectionPlatform(section);

  // «- 2026-11-15 «Заголовок» — URL»
  let m = /^(\d{4}-\d{2}-\d{2})\s+«(.+?)»\s*(?:\([^)]*\))?\s*—\s*(https?:\/\/\S+)(.*)$/u.exec(body);
  if (m) {
    return {
      platformLabel: fromSection ?? 'other', title: m[2].trim(), urls: [cleanUrl(m[3])], target: pickUrls(m[4]).target,
      about: m[4], tail: m[4], dateText: m[1],
    };
  }

  // «- 27.11.2026 (Камчатка) X: анонс … URL» / «- Hatena: …» / «- Vava8 (…): URL — дата»
  m = /^(?:(\d{1,2}\.\d{1,2}\.\d{4}|\d{4}-\d{2}-\d{2})\s*(?:\([^)]*\))?\s*(?:—\s*)?)?([\p{L}\p{N}.]+(?: [\p{L}\p{N}.]+){0,2}(?:\s\([^)]*\))?)\s*:\s+(.+)$/u.exec(body);
  if (m) {
    const [, date, label, rest] = m;
    const { pub, at, extra, target } = pickUrls(rest);
    const words = plain((pub ? rest.slice(0, at) : rest).replace(/\s+—\s*$/u, '')) || null;
    const title = (pub && titles.get(pub)) || (words && !isState(words) ? words : null);
    return {
      platformLabel: label.trim(), title, urls: pub ? [pub, ...extra] : [], target,
      about: `${label} ${title && pub ? rest.replace(title, ' ') : rest}`, tail: afterUrl(rest, pub), dateText: date ?? rest,
    };
  }

  // «- vc.ru «Заголовок» (…): URL — 01.12.2026»
  m = /^(\S+)\s+«(.+?)»\s*(?:\([^)]*\))?\s*:\s*(https?:\/\/\S+)(.*)$/u.exec(body);
  if (m) {
    return {
      platformLabel: m[1], title: m[2].trim(), urls: [cleanUrl(m[3])], target: pickUrls(m[4]).target,
      about: m[4], tail: m[4], dateText: m[4],
    };
  }

  // «- Future Tools — заявка отправлена …» без адреса: это состояние заявки, а не заголовок.
  m = /^([\p{L}\p{N}. ]+?)\s+—\s+(.+)$/u.exec(body);
  if (m && urlsIn(body).length === 0) {
    const about = plain(m[2]);
    const state = [MODERATION, ARCHIVED, STATUS_CELL].some((re) => re.test(about));
    return { platformLabel: m[1].trim(), title: state ? null : about, urls: [], target: null, about, tail: '', dateText: '' };
  }

  return null;
}

/** Строка только с метками под публикацией: «UTM: ?utm_source=…», с маркером списка или без него. */
const UTM_LINE = /^(?:[-*]\s+)?(?:\*\*)?(?:utm|метки|ссылка с метками|ссылки с метками)[^:]*:|^(?:[-*]\s+)?`?(?:https?:\/\/(?:www\.)?vedarai\.ru\/\S*)?\??utm_/iu;

export function parsePublicationsList(markdown: string): PublicationsParseResult {
  const records: ImportedPublication[] = [];
  const skipped: SkippedLine[] = [];
  const unparsed: SkippedLine[] = [];
  const duplicates: PublicationsParseResult['duplicates'] = [];
  const seen = new Map<string, number>();
  const byKey = new Map<string, ImportedPublication>();

  let section = '';
  /** Метки раздела: стоят в его заголовке или строкой до первой публикации. */
  let sectionSets: UtmSet[] = [];
  let last: ImportedPublication | null = null;
  const own = new Set<ImportedPublication>();

  const lines = markdown.replace(/^\uFEFF/u, '').split(/\r?\n/u);
  lines.forEach((raw, i) => {
    const lineNo = i + 1;
    const line = raw.trim();
    if (!line) return;
    if (line.startsWith('#')) { section = line; sectionSets = utmSetsIn(line); last = null; return; }

    if (UTM_LINE.test(line)) {
      const sets = utmSetsIn(line);
      if (sets.length > 0) {
        if (!last) sectionSets = uniqueSets([...sectionSets, ...sets]);
        else {
          last.utmSets = own.has(last) ? uniqueSets([...last.utmSets, ...sets]) : sets;
          own.add(last);
        }
        return;
      }
    }

    if (!line.startsWith('- ') && !line.startsWith('|')) return;
    if (/^\|[\s:-]+\|/u.test(line)) return; // разделитель таблицы
    if (line.startsWith('|') && /^\|[\s:-]+\|/u.test((lines[i + 1] ?? '').trim())) return; // её заголовок

    if (EXCLUDED_SECTION.test(section)) {
      skipped.push({ line: lineNo, section, reason: 'раздел «Что проверено и в список не вошло»', text: line });
      return;
    }

    const norm = normalize(line);
    const d = parseRecord(norm, section);
    if (!d) {
      unparsed.push({ line: lineNo, section, reason: 'формат строки не распознан', text: line });
      return;
    }

    const url = d.urls[0] ?? null;
    const platform = platformCode(d.platformLabel, url);
    const title = d.title ? tidyTitle(d.title) : null;
    const sourceKey = url
      ? publicationSourceKey(url)
      : `publications-list:nourl:${platform}:${slugKey(title ?? `${d.platformLabel} ${dateFromText(d.dateText) ?? ''}`)}`;

    const ownSets = uniqueSets([...utmSetsIn(line), ...(line.startsWith('|') ? campaignCell(cellsOf(norm.text)) : [])]);

    const first = seen.get(sourceKey);
    if (first !== undefined) {
      duplicates.push({ line: lineNo, firstLine: first, sourceKey });
      // Повтор строки не теряет меток: в одном месте списка их могли не записать.
      const kept = byKey.get(sourceKey);
      if (kept && ownSets.length > 0) {
        kept.utmSets = own.has(kept) ? uniqueSets([...kept.utmSets, ...ownSets]) : ownSets;
        own.add(kept);
      }
      last = kept ?? null;
      return;
    }
    seen.set(sourceKey, lineNo);

    const rec: ImportedPublication = {
      sourceKey,
      title,
      platform,
      platformLabel: d.platformLabel,
      status: statusFrom(d.about, url, d.tail),
      publishedDate: dateFromText(d.dateText) ?? dateFromUrl(url),
      url,
      extraUrls: d.urls.slice(1),
      canonicalUrl: d.target,
      utmSets: ownSets.length > 0 ? ownSets : sectionSets,
      notes: lineMark(line) + (d.urls.length > 1 ? `${EXTRA_URLS_MARK}${d.urls.slice(1).join(' · ')}` : ''),
      section: section.replace(/^#+\s*/, ''),
      line: lineNo,
    };
    if (ownSets.length > 0) own.add(rec);
    records.push(rec);
    byKey.set(sourceKey, rec);
    last = rec;
  });

  return { records, skipped, unparsed, duplicates };
}
