/**
 * PR-студия: разбор ручного реестра publications-list.md.
 *
 * Файл дописывался кусками с ноября, поэтому форматы строк разные:
 *   - **Площадка** — заголовок — URL — 200
 *   - 22.11.2026 (Камчатка) **Matters** — заголовок — URL — 200
 *   - 2026-11-15 «Заголовок» — URL                      (площадка из заголовка раздела)
 *   - 27.11.2026 (Камчатка) X: анонс … URL
 *   - vc.ru «Заголовок» (…): URL — 01.12.2026
 *   - 2026-12-20 | Ranken | URL | target: URL-с-UTM
 *   - 2026-12-26 | YouTube Shorts | Заголовок | URL | URL-с-UTM
 *   | 2026-12-21 | ВКонтакте | Пост + ВК Клип | Заголовок | URL | Опубликовано |
 *   | 2026-12-26 | VK Клипы | Заголовок | URL | слаг |
 *   тред: несколько URL через « · »
 *
 * Раздел «Что проверено и в список не вошло» — не публикации: его строки
 * возвращаются в skipped с причиной, а не теряются молча.
 *
 * Чистый разбор без базы: запись в БД делает scripts/import-pr-publications.ts.
 */

export type PrPublicationStatus = 'idea' | 'draft' | 'pending_approval' | 'approved' | 'published' | 'archived';

export interface ImportedPublication {
  sourceKey: string;
  title: string;
  platform: string;
  platformLabel: string;
  status: PrPublicationStatus;
  /** YYYY-MM-DD, если дата названа в строке или в адресе. */
  publishedDate: string | null;
  url: string | null;
  /** Другие адреса той же публикации (тред из нескольких постов). */
  extraUrls: string[];
  /** Ссылка на vedarai.ru из публикации, если она записана. */
  canonicalUrl: string | null;
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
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

const PLATFORM_CODES: Array<[RegExp, string]> = [
  [/^vk\s*клип|вконтакте\s*\(клип\)|vk\s*clips/iu, 'vk'],
  [/^вконтакте|^вк$/iu, 'vk'],
  [/^x\b|^x \(|^x \(article\)/iu, 'x'],
  [/^max$/iu, 'max'],
  [/^дзен/iu, 'dzen'],
  [/^vc\.ru/iu, 'vc'],
  [/^dev\.to/iu, 'devto'],
  [/^youtube/iu, 'youtube_shorts'],
  [/каталог|directory|registry|^glama|^mcp|smithery|future tools|insidr|ai tools|tourist\.com|ai agent pages|маркетплейс|lobehub|agentpeering|dsh plugin|nerdlyst/iu, 'catalog'],
];

export function platformCode(label: string): string {
  const l = label.trim();
  for (const [re, code] of PLATFORM_CODES) if (re.test(l)) return code;
  const slug = l.toLowerCase()
    .replace(/\(.*?\)/g, '')
    .replace(/[^a-z0-9а-яё]+/giu, '_')
    .replace(/^_+|_+$/g, '');
  return slug || 'other';
}

function sectionPlatform(section: string): string | null {
  const s = section.replace(/^#+\s*/, '');
  const m = /^(WordPress\.com|Mataroa|Qiita|X)\b/u.exec(s);
  return m ? m[1] : null;
}

const URL_RE = /https?:\/\/[^\s<>"'«»|]+/giu;

function cleanUrl(u: string): string {
  let s = u.replace(/[.,;:!?]+$/u, '');
  while (s.endsWith(')') && s.split('(').length < s.split(')').length) s = s.slice(0, -1);
  return s;
}

function urlsIn(text: string): Array<{ url: string; index: number }> {
  const out: Array<{ url: string; index: number }> = [];
  const re = new RegExp(URL_RE.source, 'giu');
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) out.push({ url: cleanUrl(m[0]), index: m.index });
  return out;
}

function hostOf(url: string): string {
  try { return new URL(url).hostname.toLowerCase().replace(/^www\./, ''); } catch { return ''; }
}

function isVedar(url: string): boolean {
  const h = hostOf(url);
  return h === 'vedarai.ru';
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

function stripOuterQuotes(s: string): string {
  const t = s.trim();
  const m = /^«([\s\S]*)»$/u.exec(t);
  return m ? m[1].trim() : t;
}

function isoFromDmy(d: string, m: string, y: string): string {
  return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
}

/** Дата публикации из текста строки: ISO в начале, ДД.ММ.ГГГГ, «(2.12)». */
function dateFromText(text: string): string | null {
  let m = /^\s*(\d{4})-(\d{2})-(\d{2})/u.exec(text);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /(?:^|\s|\()(\d{1,2})\.(\d{1,2})\.(\d{4})/u.exec(text);
  if (m) return isoFromDmy(m[1], m[2], m[3]);
  m = /\((\d{1,2})\.(\d{1,2})(?:,|\)|\s)/u.exec(text);
  if (m) return isoFromDmy(m[1], m[2], '2026');
  return null;
}

/** Дата из адреса WordPress: /2026/11/15/. */
function dateFromUrl(url: string | null): string | null {
  if (!url) return null;
  const m = /\/(20\d{2})\/(\d{2})\/(\d{2})\//u.exec(url);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

function statusFrom(text: string, url: string | null, tail?: string): PrPublicationStatus {
  // Статус читается из хвоста после адреса («— опубликовано», «— 200»):
  // в самом описании бывает «пропущен» про другой пост.
  const source = tail !== undefined && tail.trim() ? tail : text;
  const t = source.toLowerCase();
  if (/на модерации|ждёт модерации|ждет модерации|заявка отправлена|подана заявка/u.test(t)) return 'pending_approval';
  if (/пропущен|не отправлял|бросаем/u.test(t)) return 'archived';
  if (/черновик/u.test(t) && !/опубликован/u.test(t)) return 'draft';
  if (url) return 'published';
  return 'idea';
}

function normalizeUrlKey(url: string): string {
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase().replace(/^www\./, '').replace(/^vk\.ru$/, 'vk.com');
    const path = u.pathname.replace(/\/+$/, '');
    return `${host}${path}${u.search}`;
  } catch {
    return url.toLowerCase();
  }
}

function slugKey(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9а-яё]+/giu, '-').replace(/^-+|-+$/g, '').slice(0, 120);
}

interface Draft {
  platformLabel: string;
  title: string;
  urls: string[];
  target: string | null;
  statusText: string;
  /** Хвост строки после адреса публикации — там пишут статус проверки. */
  tail?: string;
  dateText: string;
}

function splitDash(s: string): string[] {
  return s.split(/\s+—\s+/u).map((p) => p.trim()).filter(Boolean);
}

/** Разбор одной строки-записи. null — формат не распознан. */
function parseRecord(raw: string, section: string): Draft | null {
  const line = raw.trim();

  // Таблица markdown: | дата | площадка | … |
  if (line.startsWith('|')) {
    const cells = line.replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
    if (cells.length < 4) return null;
    const [date, platform] = cells;
    if (cells.length >= 6) {
      // дата | площадка | вид | заголовок | URL | статус
      return {
        platformLabel: platform, title: cells[3], urls: urlsIn(cells[4]).map((u) => u.url),
        target: null, statusText: cells[5] ?? '', dateText: date,
      };
    }
    // дата | площадка | заголовок | URL | слаг кампании
    return {
      platformLabel: platform, title: cells[2], urls: urlsIn(cells[3]).map((u) => u.url),
      target: null, statusText: 'опубликовано', dateText: date,
    };
  }

  if (!line.startsWith('- ')) return null;
  const body = line.slice(2).trim();

  // Список через « | »: дата | площадка | …
  if (/^\d{4}-\d{2}-\d{2}\s*\|/u.test(body)) {
    const cells = body.split('|').map((c) => c.trim());
    const [date, platform] = cells;
    const targetCell = cells.find((c) => /^target:/iu.test(c));
    const target = targetCell ? (urlsIn(targetCell)[0]?.url ?? null) : null;
    if (cells.length >= 5 && !/^https?:/u.test(cells[2])) {
      // дата | площадка | заголовок | URL | цель
      const tgt = target ?? (urlsIn(cells[4]).find((u) => isVedar(u.url))?.url ?? null);
      return {
        platformLabel: platform, title: cells[2], urls: urlsIn(cells[3]).map((u) => u.url),
        target: tgt, statusText: /модерации/iu.test(platform) ? 'на модерации' : 'опубликовано', dateText: date,
      };
    }
    // дата | площадка | URL | target: …
    const url = urlsIn(cells[2] ?? '')[0]?.url ?? null;
    const title = url ? decodeURIComponent(new URL(url).pathname.split('/').filter(Boolean).pop() ?? url).replace(/-/g, ' ') : platform;
    return {
      platformLabel: platform, title, urls: url ? [url] : [], target,
      statusText: 'опубликовано', dateText: date,
    };
  }

  // «- **Площадка** — …» или «- дата (Камчатка) **Площадка** — …»
  const bold = /^(?:(\d{1,2}\.\d{1,2}\.\d{4})\s*(?:\([^)]*\))?\s*)?\*\*(.+?)\*\*\s*(?:\([^)]*\)\s*)?(.*)$/u.exec(body);
  if (bold) {
    const label = bold[2].trim();
    const rest = bold[3].trim();
    const parts = splitDash(rest);
    const urls = urlsIn(rest);
    // Адрес публикации — первый URL вне скобок; если все в скобках — первый.
    const outside = urls.filter((u) => !insideParens(rest, u.index));
    const pub = (outside[0] ?? urls[0])?.url ?? null;
    const extra = outside.slice(1).filter((u) => !isVedar(u.url) || !pub || hostOf(pub) === 'vedarai.ru').map((u) => u.url);
    // Заголовок — части до части с адресом публикации.
    const titleParts: string[] = [];
    for (const p of parts) {
      if (pub && p.includes(pub)) break;
      titleParts.push(p);
    }
    let title = plain(titleParts.join(' — '));
    // «**Ranken** блог …: «Заголовок» (…) URL» — без тире; берём заголовок в «».
    const quoted = /«(.+?)»/u.exec(rest);
    if (quoted && (!title || /^(?:блог|канал)\b/iu.test(title))) {
      const pubAt = pub ? rest.indexOf(pub) : rest.length;
      if (rest.indexOf('«') < pubAt) title = quoted[1].trim();
    }
    if (!title) title = label;
    const tail = pub ? rest.slice(rest.indexOf(pub) + pub.length) : rest;
    const vedarTargets = urls.filter((u) => isVedar(u.url) && u.url !== pub).map((u) => u.url);
    return {
      platformLabel: label,
      title,
      urls: pub ? [pub, ...extra.filter((u) => u !== pub)] : [],
      target: vedarTargets.find((u) => /utm_/.test(u)) ?? vedarTargets[0] ?? null,
      statusText: `${tail} ${rest}`,
      tail,
      dateText: bold[1] ? bold[1] : `${title} ${tail}`,
    };
  }

  const urls = urlsIn(body).map((u) => u.url);
  const fromSection = sectionPlatform(section);

  // «- 2026-11-15 «Заголовок» — URL»
  let m = /^(\d{4}-\d{2}-\d{2})\s+«(.+?)»\s*(?:\([^)]*\))?\s*—\s*(https?:\/\/\S+)(.*)$/u.exec(body);
  if (m) {
    return {
      platformLabel: fromSection ?? 'other', title: m[2].trim(), urls: [cleanUrl(m[3])], target: null,
      statusText: m[4] || 'опубликовано', dateText: m[1],
    };
  }

  // «- 27.11.2026 (Камчатка) X: анонс … URL» / «- Hatena: …» / «- Vava8 (…): URL — дата»
  m = /^(?:(\d{1,2}\.\d{1,2}\.\d{4})\s*(?:\([^)]*\))?\s*)?([A-Za-zА-Яа-яЁё0-9.]+(?:\s\([^)]*\))?)\s*:\s*(.+)$/u.exec(body);
  if (m) {
    const label = m[2].trim();
    const rest = m[3].trim();
    const first = urlsIn(rest)[0];
    let title = first ? rest.slice(0, first.index) : rest;
    title = plain(title.replace(/\s+—\s*$/u, '')) || label;
    return {
      platformLabel: label, title, urls: urlsIn(rest).map((u) => u.url), target: null,
      statusText: rest, dateText: m[1] ?? rest,
    };
  }

  // «- vc.ru «Заголовок» (…): URL — 01.12.2026»
  m = /^(\S+)\s+«(.+?)»\s*(?:\([^)]*\))?\s*:\s*(https?:\/\/\S+)(.*)$/u.exec(body);
  if (m) {
    return {
      platformLabel: m[1], title: m[2].trim(), urls: [cleanUrl(m[3])], target: null,
      statusText: m[4] || 'опубликовано', dateText: m[4],
    };
  }

  // «- Future Tools — заявка отправлена …» без адреса
  m = /^([A-Za-zА-Яа-яЁё0-9. ]+?)\s+—\s+(.+)$/u.exec(body);
  if (m && urls.length === 0) {
    return {
      platformLabel: m[1].trim(), title: plain(m[2]), urls: [], target: null,
      statusText: m[2], dateText: '',
    };
  }

  return null;
}

function insideParens(text: string, index: number): boolean {
  let depth = 0;
  for (let i = 0; i < index; i += 1) {
    const ch = text[i];
    if (ch === '(') depth += 1;
    else if (ch === ')' && depth > 0) depth -= 1;
  }
  return depth > 0;
}

function utmOf(target: string | null): { source: string | null; medium: string | null; campaign: string | null } {
  if (!target) return { source: null, medium: null, campaign: null };
  // Без try/catch: неразбираемый адрес — это «меток нет», и это видно по
  // URL.canParse, а не спрятано в catch, который возвращает ту же пустую форму.
  if (!URL.canParse(target)) return { source: null, medium: null, campaign: null };
  const params = new URL(target).searchParams;
  return {
    source: params.get('utm_source'),
    medium: params.get('utm_medium'),
    campaign: params.get('utm_campaign'),
  };
}

export function parsePublicationsList(markdown: string): PublicationsParseResult {
  const records: ImportedPublication[] = [];
  const skipped: SkippedLine[] = [];
  const unparsed: SkippedLine[] = [];
  const duplicates: PublicationsParseResult['duplicates'] = [];
  const seen = new Map<string, number>();

  let section = '';
  const lines = markdown.split(/\r?\n/u);
  lines.forEach((raw, i) => {
    const lineNo = i + 1;
    const line = raw.trim();
    if (!line) return;
    if (line.startsWith('#')) { section = line; return; }
    const isRecord = line.startsWith('- ') || line.startsWith('|');
    if (!isRecord) return;
    if (/^\|[\s:-]+\|/u.test(line)) return; // разделитель таблицы

    if (EXCLUDED_SECTION.test(section)) {
      skipped.push({ line: lineNo, section, reason: 'раздел «Что проверено и в список не вошло»', text: line });
      return;
    }

    const d = parseRecord(line, section);
    if (!d) {
      unparsed.push({ line: lineNo, section, reason: 'формат строки не распознан', text: line });
      return;
    }

    const url = d.urls[0] ?? null;
    const platform = platformCode(d.platformLabel);
    const title = stripOuterQuotes(plain(d.title)) || d.platformLabel;
    const sourceKey = url
      ? `publications-list:${normalizeUrlKey(url)}`
      : `publications-list:nourl:${platform}:${slugKey(title)}`;

    const first = seen.get(sourceKey);
    if (first !== undefined) {
      duplicates.push({ line: lineNo, firstLine: first, sourceKey });
      return;
    }
    seen.set(sourceKey, lineNo);

    const utm = utmOf(d.target);
    const notesParts = [plain(line.slice(0, 2000))];
    if (d.urls.length > 1) notesParts.push(`ещё адреса: ${d.urls.slice(1).join(' · ')}`);

    records.push({
      sourceKey,
      title,
      platform,
      platformLabel: d.platformLabel,
      status: statusFrom(d.statusText, url, d.tail),
      publishedDate: dateFromText(d.dateText) ?? dateFromUrl(url),
      url,
      extraUrls: d.urls.slice(1),
      canonicalUrl: d.target,
      utmSource: utm.source,
      utmMedium: utm.medium,
      utmCampaign: utm.campaign,
      notes: notesParts.join(' | '),
      section: section.replace(/^#+\s*/, ''),
      line: lineNo,
    });
  });

  return { records, skipped, unparsed, duplicates };
}

/**
 * Запись публикации в реестр. Одна на скрипт переноса и на загрузку списка в
 * студии: повтор по source_key ничего не меняет и правок в студии не затирает.
 */
export const PUBLICATION_INSERT_SQL = `
INSERT INTO pr_publications
  (title, platform, status, published_at, url, canonical_url,
   utm_source, utm_medium, utm_campaign, notes, source_key)
VALUES ($1, $2, $3, $4::timestamptz, $5, $6, $7, $8, $9, $10, $11)
ON CONFLICT (source_key) DO NOTHING
RETURNING id`;

export function publicationInsertParams(r: ImportedPublication): unknown[] {
  return [
    r.title,
    r.platform,
    r.status,
    // Дата в реестре — камчатский день.
    r.publishedDate ? `${r.publishedDate}T00:00:00+12:00` : null,
    r.url,
    r.canonicalUrl,
    r.utmSource,
    r.utmMedium,
    r.utmCampaign,
    r.notes,
    r.sourceKey,
  ];
}

