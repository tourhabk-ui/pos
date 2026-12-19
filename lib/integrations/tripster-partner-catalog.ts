/**
 * Партнёрский каталог экскурсий Tripster (Tripster API 2.0, партнёр vedarai).
 *
 * Зачем: 15.12 владелец согласился переносить туры Tripster в планер и на
 * страницы мест по одному, в своём дизайне без виджетов, с пометкой
 * «Реклама» и erid и без персональных данных туриста. Этот модуль только
 * получает данные на сервере. Ни одна страница, компонент или маршрут API
 * его не вызывает: публичного блока нет до одобрения владельцем.
 *
 * Не путать с lib/channels/tripster.ts — это адаптер канала оператора
 * (передача броней Ведара в Tripster, TRIPSTER_TOKEN и
 * TRIPSTER_PARTNER_NAME). Здесь другие переменные:
 *   TRIPSTER_AFFILIATE_PARTNER — партнёрский ID (по умолчанию vedarai);
 *   TRIPSTER_AFFILIATE_SECRET  — секретный ключ партнёрского API.
 * Ключ меняется на токен: POST /api/auth/obtain_token/partner/,
 * дальше запросы с заголовком Authorization: Bearer <токен>.
 *
 * Маркировка: GET /api/partners/{partner}/ отдаёт ad_info.erir_token
 * (добавляется к ссылке как erid=...) и ad_info.about (рядом с «Реклама»).
 * В самих экскурсиях erid нет.
 *
 * Персональные данные: из ответа берётся только белый список полей.
 * Данные гида (имя, аватар, ссылка) не читаются вовсе.
 *
 * Сторож: tests/unit/tripster-partner-catalog.test.ts.
 */

const API_ORIGIN = 'https://experience.tripster.ru';
const DEFAULT_PARTNER = 'vedarai';
/** Регион Tripster «Камчатка» (slug Kamchatka_Krai): Петропавловск-Камчатский, Паратунка, Елизово. */
export const TRIPSTER_KAMCHATKA_REGION_ID = 27;
const PAGE_SIZE = 100;
const MAX_PAGES = 10;
const TIMEOUT_MS = 15_000;
const TOKEN_TTL_MS = 30 * 60_000;
const MARKING_TTL_MS = 6 * 60 * 60_000;
const CATALOG_TTL_MS = 60 * 60_000;

type Env = Record<string, string | undefined>;
type FetchLike = typeof fetch;

export interface TripsterAffiliateConfig {
  partner: string;
  secret: string;
}

export interface TripsterMarking {
  erid: string;
  about: string;
}

export interface TripsterExcursion {
  id: number;
  title: string;
  tagline: string | null;
  city: string | null;
  type: string | null;
  format: string | null;
  durationHours: number | null;
  priceValue: number | null;
  priceText: string | null;
  priceFrom: boolean;
  currency: string | null;
  rating: number | null;
  reviewCount: number | null;
  /** Безопасный HTTPS URL превью-фото экскурсии (только CDN Tripster, без аватара гида). */
  photoUrl: string | null;
  /** Партнёрская ссылка с метками учёта и erid. */
  url: string;
}

export interface TripsterCatalogResult {
  ok: boolean;
  reason?: 'not_configured' | 'auth_failed' | 'marking_missing' | 'request_failed';
  items: TripsterExcursion[];
  marking: TripsterMarking | null;
  /** «Реклама. <about>. erid: <erid>» — подпись рядом с размещением. */
  disclosure: string | null;
}

export function readTripsterAffiliateConfig(env: Env = process.env): TripsterAffiliateConfig | null {
  const secret = (env.TRIPSTER_AFFILIATE_SECRET ?? '').trim();
  const partner = (env.TRIPSTER_AFFILIATE_PARTNER ?? DEFAULT_PARTNER).trim();
  if (!/^[0-9a-f]{32,128}$/i.test(secret)) return null;
  if (!/^[a-z0-9_-]{2,64}$/i.test(partner)) return null;
  return { partner, secret };
}

/**
 * Показ на публичных страницах выключен, пока владелец не одобрит блок:
 * нужен TRIPSTER_AFFILIATE_PUBLIC_ENABLED=true (или 1). Сейчас эту функцию
 * не вызывает ни одна страница.
 */
export function tripsterAffiliatePublicGate(env: Env = process.env): boolean {
  const flag = (env.TRIPSTER_AFFILIATE_PUBLIC_ENABLED ?? '').trim().toLowerCase();
  return (flag === 'true' || flag === '1') && readTripsterAffiliateConfig(env) !== null;
}

/**
 * Партнёрская ссылка по правилам Tripster (раздел «Формирование ссылок»):
 * exp_partner, utm_source = партнёр, utm_campaign=affiliates, utm_medium=api,
 * плюс erid для маркировки. Данных туриста в ссылке нет.
 */
export function buildTripsterPartnerLink(
  experienceUrl: string,
  partner: string,
  erid: string,
  term?: string,
): string | null {
  let u: URL;
  try {
    u = new URL(experienceUrl);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || !/(^|\.)tripster\.ru$/.test(u.hostname)) return null;
  if (!/^[A-Za-z0-9_-]{4,64}$/.test(erid)) return null;
  u.search = '';
  u.searchParams.set('exp_partner', partner);
  u.searchParams.set('utm_source', partner);
  u.searchParams.set('utm_campaign', 'affiliates');
  u.searchParams.set('utm_medium', 'api');
  if (term && /^[A-Za-z0-9_-]{1,64}$/.test(term)) u.searchParams.set('utm_term', term);
  u.searchParams.set('erid', erid);
  return u.toString();
}

export function tripsterDisclosure(marking: TripsterMarking): string {
  return 'Реклама. ' + marking.about + '. erid: ' + marking.erid;
}

// ── Кэш в памяти процесса ────────────────────────────────────────────────

interface Cached<T> { value: T; until: number }
let tokenCache: Cached<string> | null = null;
let markingCache: Cached<TripsterMarking> | null = null;
const catalogCache = new Map<string, Cached<TripsterCatalogResult>>();

export function resetTripsterAffiliateCache(): void {
  tokenCache = null;
  markingCache = null;
  catalogCache.clear();
  scheduleCache.clear();
}

class HttpError extends Error {
  constructor(public status: number) { super('HTTP ' + status); }
}

async function requestJson(
  fetchImpl: FetchLike,
  url: string,
  init: RequestInit,
): Promise<unknown> {
  const res = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new HttpError(res.status);
  return res.json();
}

async function obtainToken(cfg: TripsterAffiliateConfig, fetchImpl: FetchLike, now: number): Promise<string> {
  if (tokenCache && tokenCache.until > now) return tokenCache.value;
  const data = await requestJson(fetchImpl, API_ORIGIN + '/api/auth/obtain_token/partner/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ partner: cfg.partner, secret: cfg.secret }),
  }) as { token?: unknown };
  const token = typeof data?.token === 'string' ? data.token.trim() : '';
  if (!token) throw new HttpError(401);
  tokenCache = { value: token, until: now + TOKEN_TTL_MS };
  return token;
}

async function authedGet(
  cfg: TripsterAffiliateConfig,
  fetchImpl: FetchLike,
  path: string,
  now: number,
): Promise<unknown> {
  const url = path.startsWith('http') ? path : API_ORIGIN + path;
  const call = (token: string) => requestJson(fetchImpl, url, {
    method: 'GET',
    headers: { Accept: 'application/json', Authorization: 'Bearer ' + token },
  });
  const token = await obtainToken(cfg, fetchImpl, now);
  try {
    return await call(token);
  } catch (e) {
    if (e instanceof HttpError && e.status === 401) {
      tokenCache = null;
      return call(await obtainToken(cfg, fetchImpl, now));
    }
    throw e;
  }
}

/** Следующая страница: только тот же https-хост Tripster. */
function nextPagePath(next: unknown): string | null {
  if (typeof next !== 'string' || !next) return null;
  try {
    const u = new URL(next, API_ORIGIN);
    if (u.hostname !== 'experience.tripster.ru') return null;
    return API_ORIGIN + u.pathname + u.search;
  } catch {
    return null;
  }
}

export async function fetchTripsterMarking(
  cfg: TripsterAffiliateConfig,
  fetchImpl: FetchLike = fetch,
  now: number = Date.now(),
): Promise<TripsterMarking | null> {
  if (markingCache && markingCache.until > now) return markingCache.value;
  const data = await authedGet(cfg, fetchImpl, '/api/partners/' + encodeURIComponent(cfg.partner) + '/', now) as {
    ad_info?: { erir_token?: unknown; about?: unknown };
  };
  const erid = typeof data?.ad_info?.erir_token === 'string' ? data.ad_info.erir_token.trim() : '';
  const about = typeof data?.ad_info?.about === 'string' ? data.ad_info.about.trim() : '';
  if (!/^[A-Za-z0-9_-]{4,64}$/.test(erid) || !about) return null;
  const marking = { erid, about };
  markingCache = { value: marking, until: now + MARKING_TTL_MS };
  return marking;
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}
function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** Разрешённые хосты превью-фото экскурсий из API Tripster 2.0. */
const TRIPSTER_PHOTO_HOST = /(?:^|\.)tripster\.ru$|(?:^|\.)selcdn\.net$|^experience-ireland\.s3\.amazonaws\.com$/i;

/**
 * Безопасный HTTPS URL фото экскурсии Tripster.
 * Принимает только https: без логина/пароля и только известные CDN-хосты Tripster.
 */
export function normalizeTripsterPhotoUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  let u: URL;
  try {
    u = new URL(trimmed);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.username || u.password) return null;
  if (!TRIPSTER_PHOTO_HOST.test(u.hostname)) return null;
  return u.toString();
}

function photoCandidateFromObject(obj: unknown): string | null {
  if (typeof obj === 'string') return normalizeTripsterPhotoUrl(obj);
  if (!obj || typeof obj !== 'object') return null;
  const p = obj as Record<string, unknown>;
  for (const key of ['thumbnail', 'medium', 'small', 'url'] as const) {
    const valid = normalizeTripsterPhotoUrl(p[key]);
    if (valid) return valid;
  }
  return null;
}

/** Превью-фото самой экскурсии (photos[0], cover_image, main_photo, photo). Аватар гида не читается. */
function extractTripsterPhotoUrl(r: Record<string, unknown>): string | null {
  if (Array.isArray(r.photos)) {
    for (const entry of r.photos) {
      const valid = photoCandidateFromObject(entry);
      if (valid) return valid;
    }
  }
  for (const key of ['cover_image', 'main_photo', 'photo'] as const) {
    const valid = photoCandidateFromObject(r[key]);
    if (valid) return valid;
  }
  return null;
}

/** Белый список полей. Гид и прочие данные людей не переносятся. */
export function normalizeTripsterExperience(
  raw: unknown,
  partner: string,
  erid: string,
  term?: string,
): TripsterExcursion | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const id = num(r.id);
  const title = str(r.title);
  const url = str(r.url);
  if (id === null || !title || !url) return null;
  if (r.status !== undefined && r.status !== 'active') return null;
  if (r.is_visible === false) return null;
  const link = buildTripsterPartnerLink(url, partner, erid, term);
  if (!link) return null;
  const price = (r.price && typeof r.price === 'object' ? r.price : {}) as Record<string, unknown>;
  const city = (r.city && typeof r.city === 'object' ? r.city : {}) as Record<string, unknown>;
  return {
    id,
    title,
    tagline: str(r.tagline),
    city: str(city.name_ru),
    type: str(r.type),
    format: str(r.format),
    durationHours: num(r.duration),
    priceValue: num(price.value),
    priceText: str(price.value_string),
    priceFrom: price.price_from === true,
    currency: str(price.currency),
    rating: num(r.rating),
    reviewCount: num(r.review_count),
    photoUrl: extractTripsterPhotoUrl(r),
    url: link,
  };
}

/**
 * Экскурсии и туры Tripster по Камчатке (регион 27), постранично.
 * Без ключа возвращает not_configured и в сеть не ходит.
 */
export async function fetchKamchatkaTripsterExcursions(opts: {
  env?: Env;
  fetchImpl?: FetchLike;
  now?: number;
  term?: string;
} = {}): Promise<TripsterCatalogResult> {
  const cfg = readTripsterAffiliateConfig(opts.env ?? process.env);
  if (!cfg) return { ok: false, reason: 'not_configured', items: [], marking: null, disclosure: null };
  const fetchImpl = opts.fetchImpl ?? fetch;
  const now = opts.now ?? Date.now();
  const cacheKey = cfg.partner + '|' + (opts.term ?? '');
  const cached = catalogCache.get(cacheKey);
  if (cached && cached.until > now) return cached.value;

  let marking: TripsterMarking | null;
  try {
    marking = await fetchTripsterMarking(cfg, fetchImpl, now);
  } catch (e) {
    const auth = e instanceof HttpError && (e.status === 401 || e.status === 403);
    return { ok: false, reason: auth ? 'auth_failed' : 'request_failed', items: [], marking: null, disclosure: null };
  }
  if (!marking) return { ok: false, reason: 'marking_missing', items: [], marking: null, disclosure: null };

  const items: TripsterExcursion[] = [];
  const seen = new Set<number>();
  let path: string | null =
    '/api/partners/' + encodeURIComponent(cfg.partner) + '/search/experiences/' +
    '?region=' + TRIPSTER_KAMCHATKA_REGION_ID + '&page_size=' + PAGE_SIZE + '&price_format=detailed';
  try {
    for (let page = 0; path && page < MAX_PAGES; page++) {
      const data = await authedGet(cfg, fetchImpl, path, now) as { results?: unknown; next?: unknown };
      const results = Array.isArray(data?.results) ? data.results : [];
      for (const raw of results) {
        const item = normalizeTripsterExperience(raw, cfg.partner, marking.erid, opts.term);
        if (item && !seen.has(item.id)) {
          seen.add(item.id);
          items.push(item);
        }
      }
      path = nextPagePath(data?.next);
    }
  } catch {
    return { ok: false, reason: 'request_failed', items: [], marking, disclosure: tripsterDisclosure(marking) };
  }

  const result: TripsterCatalogResult = {
    ok: true,
    items,
    marking,
    disclosure: tripsterDisclosure(marking),
  };
  catalogCache.set(cacheKey, { value: result, until: now + CATALOG_TTL_MS });
  return result;
}

// ── Расписание экскурсии ─────────────────────────────────────────────────

export interface TripsterScheduleWindow {
  /** Первая и последняя дата с выездами, 'YYYY-MM-DD', как отдал Tripster. */
  firstDate: string;
  lastDate: string;
  /** Сколько дат с выездами в ответе. */
  daysCount: number;
}

const scheduleCache = new Map<number, Cached<TripsterScheduleWindow | null>>();
const SCHEDULE_TTL_MS = 6 * 60 * 60_000;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Окно дат экскурсии: GET /api/experiences/{id}/schedule/.
 * Берутся только даты, на которые в ответе есть выезды. Нет дат или отказ — null,
 * тогда даты у экскурсии не показываются. Даты не выдумываются.
 */
export async function fetchTripsterScheduleWindow(
  id: number,
  opts: { env?: Env; fetchImpl?: FetchLike; now?: number } = {},
): Promise<TripsterScheduleWindow | null> {
  const cfg = readTripsterAffiliateConfig(opts.env ?? process.env);
  if (!cfg || !Number.isInteger(id) || id <= 0) return null;
  const fetchImpl = opts.fetchImpl ?? fetch;
  const now = opts.now ?? Date.now();
  const cached = scheduleCache.get(id);
  if (cached && cached.until > now) return cached.value;
  let value: TripsterScheduleWindow | null = null;
  try {
    const data = await authedGet(cfg, fetchImpl, '/api/experiences/' + id + '/schedule/', now) as { schedule?: unknown };
    const sched = data?.schedule && typeof data.schedule === 'object' ? data.schedule as Record<string, unknown> : {};
    const days = Object.keys(sched)
      .filter(k => ISO_DAY.test(k) && Array.isArray(sched[k]) && (sched[k] as unknown[]).length > 0)
      .sort();
    if (days.length > 0) value = { firstDate: days[0], lastDate: days[days.length - 1], daysCount: days.length };
  } catch {
    return null;
  }
  scheduleCache.set(id, { value, until: now + SCHEDULE_TTL_MS });
  return value;
}
