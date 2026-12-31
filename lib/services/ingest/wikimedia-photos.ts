/**
 * Wikimedia Commons real-photo lookup for places.
 *
 * Ищет свободно-лицензированные (CC / public domain) фото рядом с координатами
 * места через Commons API (geosearch по File-namespace + imageinfo с extmetadata),
 * фильтрует по лицензии и собирает атрибуцию (автор + лицензия + ссылки).
 *
 * Кандидаты НЕ сохраняются автоматически — админ выбирает нужный кадр в ревью
 * (чтобы не приклеить неверное фото), после чего оно скачивается и кладётся в
 * ai_route_images с атрибуцией. Требует сетевого доступа (работает на проде).
 */
import { decodeHtmlEntities } from '@/lib/html/entities';
import { stripTags } from '@/lib/html/text';

const COMMONS_API = 'https://commons.wikimedia.org/w/api.php';
// Wikimedia требует осмысленный User-Agent с контактом.
const USER_AGENT = 'TourHab/1.0 (+https://vedarai.ru; photos@vedarai.ru)';

export interface WikiCandidate {
  title: string; // File:Xxx.jpg
  pageId: number;
  distanceM: number | null;
  imageUrl: string; // полноразмерный оригинал
  thumbUrl: string; // превью запрошенной ширины (рендерит сам Commons)
  thumbWidth: number; // размеры ПРЕВЬЮ, как их назвал Commons, а не вычисленные
  thumbHeight: number; // из соотношения сторон: вычисленное было бы догадкой
  width: number; // размеры оригинала
  height: number;
  mime: string;
  author: string; // очищенный от HTML автор ('' если неизвестно)
  license: string; // короткое имя лицензии
  licenseUrl: string; // ссылка на лицензию ('' если нет)
  descriptionUrl: string; // страница файла на Commons
}

// ── Pure helpers (тестируемы без сети) ──────────────────────────

/**
 * Свободна ли лицензия для повторного использования. Опираемся на
 * машиночитаемое extmetadata.License (cc-by-sa-4.0, cc0, pd, ...) и
 * fallback на LicenseShortName. Отсекаем fair use / non-free / all rights.
 */
export function isFreeLicense(machineCode: string | null, shortName: string | null): boolean {
  const code = (machineCode ?? '').trim().toLowerCase();
  const short = (shortName ?? '').trim().toLowerCase();

  const blocked = /fair\s*use|non[-\s]?free|all rights reserved|copyright|©/i;
  if (blocked.test(short) && !short.includes('cc')) return false;

  if (code) {
    if (code === 'pd' || code === 'cc0') return true;
    if (code.startsWith('cc-') || code.startsWith('cc0') || code.startsWith('pd-')) return true;
    if (code.includes('public domain')) return true;
    return false;
  }

  // Нет машинного кода — судим по короткому имени.
  return /(^|\s)cc[\s0-]|creative commons|public domain|cc0/i.test(short);
}

/** Снимает HTML-теги и схлопывает пробелы — extmetadata.Artist часто HTML. */
export function stripHtml(raw: string | null | undefined): string {
  if (!raw) return '';
  // Разворот сущностей — один проход (lib/html/entities): цепочка
  // разворачивала имя автора дважды, и `&amp;lt;` становилось `<`.
  return decodeHtmlEntities(stripTags(raw, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

interface ExtMetaField { value?: string }
interface ExtMetadata {
  Artist?: ExtMetaField;
  LicenseShortName?: ExtMetaField;
  License?: ExtMetaField;
  LicenseUrl?: ExtMetaField;
}
interface ImageInfoEntry {
  url?: string;
  thumburl?: string;
  thumbwidth?: number;
  thumbheight?: number;
  descriptionurl?: string;
  width?: number;
  height?: number;
  mime?: string;
  extmetadata?: ExtMetadata;
}
interface ImageInfoPage {
  pageid?: number;
  title?: string;
  imageinfo?: ImageInfoEntry[];
}
interface GeosearchHit {
  pageid: number;
  title: string;
  dist?: number;
}

/**
 * Собирает кандидата из imageinfo-страницы, если лицензия свободна, тип —
 * растровое изображение и размер достаточен. Иначе null.
 */
export function buildCandidate(
  page: ImageInfoPage,
  distanceM: number | null,
  minWidth = 800,
): WikiCandidate | null {
  const info = page.imageinfo?.[0];
  if (!info?.url) return null;

  const mime = info.mime ?? '';
  if (!/^image\/(jpeg|png|webp)$/.test(mime)) return null; // без svg/tiff/gif

  const width = info.width ?? 0;
  const height = info.height ?? 0;
  if (width < minWidth) return null;

  const ext = info.extmetadata ?? {};
  const license = stripHtml(ext.LicenseShortName?.value) || stripHtml(ext.License?.value);
  if (!isFreeLicense(ext.License?.value ?? null, ext.LicenseShortName?.value ?? null)) return null;

  return {
    title: page.title ?? '',
    pageId: page.pageid ?? 0,
    distanceM,
    imageUrl: info.url,
    thumbUrl: info.thumburl ?? info.url,
    // Нет превью — значит отдан оригинал, и размеры у него оригинальные.
    thumbWidth: info.thumbwidth ?? width,
    thumbHeight: info.thumbheight ?? height,
    width,
    height,
    mime,
    author: stripHtml(ext.Artist?.value),
    license: license || 'CC',
    licenseUrl: stripHtml(ext.LicenseUrl?.value),
    descriptionUrl: info.descriptionurl ?? '',
  };
}

async function commonsFetch(params: Record<string, string>): Promise<unknown> {
  const url = `${COMMONS_API}?${new URLSearchParams({ format: 'json', origin: '*', ...params }).toString()}`;
  const res = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`Commons HTTP ${res.status}`);
  return res.json();
}

// ── Public: поиск кандидатов ────────────────────────────────────

export interface SearchOpts {
  radiusM?: number; // радиус geosearch (макс. 10000 по API)
  limit?: number; // сколько кандидатов вернуть
  minWidth?: number;
  /**
   * Ширина превью, которое отрендерит Commons. 480 — размер витрины ревью.
   *
   * Пакетный сбор (`/api/cron/place-photos-commons`) просит 1280 и кладёт в
   * базу ИМЕННО превью, а не оригинал: у оригиналов Commons бывают десятки
   * мегабайт, а уменьшать их нам нечем — `sharp` в `package.json` не объявлен
   * и лежит на диске только транзитивно от next. Превью рендерит чужой
   * сервер, и это честнее, чем зависеть от пакета, которого мы не просили.
   */
  thumbWidth?: number;
}

/** Ищет свободные фото рядом с координатой. Возвращает кандидатов для ревью. */
export async function searchCommonsPhotos(
  lat: number,
  lng: number,
  opts: SearchOpts = {},
): Promise<WikiCandidate[]> {
  const radiusM = Math.min(opts.radiusM ?? 3000, 10_000);
  const limit = opts.limit ?? 12;
  const minWidth = opts.minWidth ?? 800;
  const thumbWidth = Math.min(Math.max(opts.thumbWidth ?? 480, 120), 2000);

  const geo = (await commonsFetch({
    action: 'query',
    list: 'geosearch',
    gscoord: `${lat}|${lng}`,
    gsradius: String(radiusM),
    gslimit: '40',
    gsnamespace: '6', // File:
  })) as { query?: { geosearch?: GeosearchHit[] } };

  const hits = geo.query?.geosearch ?? [];
  if (hits.length === 0) return [];

  const distByTitle = new Map<string, number>();
  for (const h of hits) distByTitle.set(h.title, Math.round(h.dist ?? 0));

  const candidates = await candidatesOf(hits.map((h) => h.title), distByTitle, thumbWidth, minWidth);
  candidates.sort((a, b) => (a.distanceM ?? 1e9) - (b.distanceM ?? 1e9));
  return candidates.slice(0, limit);
}

/** Имена файлов → свободные снимки с автором и лицензией (imageinfo, до 50 за раз). */
async function candidatesOf(
  titles: readonly string[], distByTitle: ReadonlyMap<string, number>, thumbWidth: number, minWidth: number,
): Promise<WikiCandidate[]> {
  const info = (await commonsFetch({
    action: 'query',
    prop: 'imageinfo',
    iiprop: 'url|extmetadata|size|mime',
    iiurlwidth: String(thumbWidth),
    titles: titles.slice(0, 50).join('|'),
  })) as { query?: { pages?: Record<string, ImageInfoPage> } };
  return Object.values(info.query?.pages ?? {})
    .map((page) => buildCandidate(page, page.title ? distByTitle.get(page.title) ?? null : null, minWidth))
    .filter((c): c is WikiCandidate => c !== null);
}

/**
 * Слова поиска по имени места: без уточнений в скобках и кавычек, с привязкой к краю.
 * Запроса два: группу «(Камчатка OR Kamchatka)» поиск Commons не понимает и
 * отвечал общими снимками края на любое имя (прогон 31.12: 9 файлов у 106 мест).
 */
export function commonsNameQueries(placeName: string): string[] {
  const name = placeName.replace(/\([^)]*\)/g, ' ').replace(/[«»"—–]/g, ' ').replace(/\s+/g, ' ').trim();
  return [`${name} Камчатка`, `${name} Kamchatka`];
}

/**
 * Свободные фото по ИМЕНИ места: у многих снимков Commons координат нет, и
 * поиск рядом с точкой их не видит. Имя — не доказательство места (тёзки),
 * поэтому расстояние — null, а выбор только глазами.
 */
export async function searchCommonsByName(placeName: string, opts: Omit<SearchOpts, 'radiusM'> = {}): Promise<WikiCandidate[]> {
  const found = new Set<string>();
  for (const srsearch of commonsNameQueries(placeName)) {
    const page = (await commonsFetch({
      action: 'query', list: 'search', srnamespace: '6', srlimit: '15', srsearch,
    })) as { query?: { search?: Array<{ title: string }> } };
    (page.query?.search ?? []).forEach((h) => found.add(h.title));
  }
  const titles = [...found];
  if (titles.length === 0) return [];
  const out = await candidatesOf(titles, new Map(), Math.min(Math.max(opts.thumbWidth ?? 480, 120), 2000), opts.minWidth ?? 800);
  // Ответ imageinfo идёт по номеру страницы, а не по порядку поиска.
  out.sort((a, b) => titles.indexOf(a.title) - titles.indexOf(b.title));
  return out.slice(0, opts.limit ?? 12);
}

/** Скачивает байты выбранного фото (для последующей обработки sharp). */
export async function downloadPhotoBytes(imageUrl: string): Promise<Buffer> {
  const res = await fetch(imageUrl, {
    headers: { 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`Download HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length === 0) throw new Error('Пустой файл');
  return buf;
}
