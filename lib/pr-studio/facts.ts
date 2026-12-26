/**
 * PR-студия: сборщик фактов. Только SQL, модель не зовётся.
 *
 * По выбранным карточкам туров и мест отдаёт то, что записано в базе: точную
 * цену, сезон датами, ссылку, свои снимки с автором — и обстановку с временем
 * проверки. Чего в базе нет, названо словами («цена не записана»), а не
 * заполнено догадкой (§4.0).
 *
 * Снимки партнёра — только с записанным согласием (§0, 23.10): согласия нет
 * или оно по прежней редакции — адрес не отдаётся, и сказано почему. Текст
 * согласия называет публикации Ведара в Telegram и MAX; про остальные площадки
 * в нём не сказано, и сборщик это называет, а не решает за владельца.
 */
import { pool } from '@/lib/db-pool';
import { publicTourSql } from '@/lib/tours/public-visibility';
import { tourPath } from '@/lib/tours/tour-url';
import { priceWithUnitWords } from '@/lib/tours/price-label';
import { seasonDates, seasonAhead, seasonLabel } from '@/lib/tours/season';
import { imageUrlMadeByAi } from '@/lib/notifications/ai-image-label';
import { shownPhotoSql } from '@/lib/images/origin';
import { galleryShownSql } from '@/lib/places/gallery-shown';
import { consentCoversPlaceCards } from '@/lib/legal/partner-materials-consent';
import { getCurrentSafetyStatus } from '@/lib/safety/current-status';
import { logSwallowedFailure } from '@/lib/observability/swallowed';
import { PR_FORBIDDEN_TOUR_IDS } from './linter';
import { PR_PLATFORM_RULES, type PrPlatform } from './platforms';
import { buildVedarUtmUrl, normalizeUtmSlug } from './utm';

export const SITE = 'https://vedarai.ru';
export const FACTS_MAX_CARDS = 8;
const PHOTOS_PER_CARD = 6;

/** Площадки, которые текст согласия партнёра называет прямо. */
const CONSENT_NAMES_PLATFORM: readonly PrPlatform[] = ['articles', 'max'];

export type Block<T> = { ok: true; data: T } | { ok: false };

export type PhotoConsent =
  /** Свой снимок Ведара или снимок с автором из каталога мест — согласие партнёра не нужно. */
  | { state: 'not_needed' }
  /** Согласие записано, и его текст называет эту площадку. */
  | { state: 'covers'; grantedOn: string }
  /** Согласие записано, но эту площадку его текст не называет. */
  | { state: 'platform_not_named'; grantedOn: string };

export interface PhotoFact {
  url: string;
  /** Автор снимка; null — в базе не записан. */
  credit: string | null;
  consent: PhotoConsent;
}

export interface TourFact {
  id: number;
  title: string;
  operator: string;
  url: string;
  /** Ссылка несёт три метки UTM выбранной площадки. */
  urlHasUtm: boolean;
  /** «15 000 ₽ за человека»; null — цена не записана. */
  price: string | null;
  /** «19 июл — 29 сен 2027»; null — сезон датами не записан. */
  season: string | null;
  seasonEnded: boolean;
  duration: string | null;
  photos: PhotoFact[];
  /** Почему снимков нет или их меньше, чем в карточке. */
  photosNote: string | null;
}

export interface PlaceFact {
  id: string;
  name: string;
  url: string;
  urlHasUtm: boolean;
  photos: PhotoFact[];
  photosNote: string | null;
}

export type SafetyFact =
  | { state: 'not_requested' }
  | { state: 'unavailable' }
  | { state: 'ok'; checkedAt: string; activeCount: number; feedCount: number | null; titles: string[] | null; url: string };

export interface PrFacts {
  builtAt: string;
  tours: Block<TourFact[]>;
  places: Block<PlaceFact[]>;
  safety: SafetyFact;
  /** Карточки, которых на витрине нет: сняты, скрыты или номер неверный. */
  notFound: { tours: number[]; places: string[] };
  /** Туры из списка запрещённых к упоминанию (линтер, §2.6). */
  forbidden: number[];
  /** Те же факты одним текстом — для редактора и помощника. */
  text: string;
}

export interface FactsInput {
  tourIds: number[];
  placeIds: string[];
  includeSafety: boolean;
  platform: PrPlatform;
  /** Слаг кампании для UTM; пусто — ссылки без меток. */
  campaign?: string;
}

interface ConsentJson { grantedOn?: unknown; version?: unknown }

const CONSENT_SQL = (partnerExpr: string) => `(
  SELECT jsonb_build_object(
           'grantedOn', to_char(c.granted_at AT TIME ZONE 'Asia/Kamchatka', 'YYYY-MM-DD'),
           'version', c.text_version)
    FROM partner_material_consents c
   WHERE c.partner_id = ${partnerExpr} AND c.revoked_at IS NULL
   ORDER BY c.granted_at DESC
   LIMIT 1)`;

const TOURS_SQL = `
  SELECT ot.id::text AS id, ot.title, ot.slug, ot.base_price::text AS base_price, ot.price_unit,
         to_char(ot.season_start, 'YYYY-MM-DD') AS season_start, to_char(ot.season_end, 'YYYY-MM-DD') AS season_end,
         ot.duration_hours::text AS duration_hours, ot.multi_day_count, ot.photos, ot.tour_image,
         p.name AS operator_name, p.gallery_credits,
         ${CONSENT_SQL('p.id')} AS consent
    FROM operator_tours ot
    JOIN partners p ON p.id = ot.operator_id
   WHERE ot.id = ANY($1::bigint[]) AND ${publicTourSql('ot')}`;

const PLACES_SQL = `
  SELECT p.ark_id::text AS ark_id, p.id, p.slug, p.name,
         hero.author AS hero_author, hero.version AS hero_version,
         (SELECT COALESCE(json_agg(json_build_object(
                   'position', g.position,
                   'version', EXTRACT(EPOCH FROM g.created_at)::bigint,
                   'author', COALESCE(NULLIF(btrim(pa.name), ''), NULLIF(btrim(g.author), '')),
                   'partner', g.partner_id IS NOT NULL,
                   'consent', ${CONSENT_SQL('g.partner_id')}) ORDER BY g.position), '[]'::json)
            FROM place_gallery_photos g
            LEFT JOIN partners pa ON pa.id = g.partner_id
           WHERE g.ark_id = p.ark_id AND ${galleryShownSql('g')}) AS gallery
    FROM places p
    LEFT JOIN LATERAL (
      SELECT ai.author, EXTRACT(EPOCH FROM ai.created_at)::bigint::text AS version
        FROM ai_route_images ai
       WHERE ai.route_id = p.ark_id AND ${shownPhotoSql('ai.model')}
       ORDER BY ai.created_at DESC
       LIMIT 1) hero ON TRUE
   WHERE (p.ark_id::text = ANY($1::text[]) OR p.id = ANY($1::text[]) OR p.slug = ANY($1::text[]))
     AND p.is_visible = TRUE AND p.merged_into_id IS NULL`;

interface TourRow {
  id: string; title: string; slug: string | null; base_price: string | null; price_unit: string | null;
  season_start: string | null; season_end: string | null; duration_hours: string | null; multi_day_count: number | null;
  photos: (string | null)[] | null; tour_image: string | null; operator_name: string | null; gallery_credits: unknown; consent: unknown;
}
interface GalleryJson { position?: unknown; version?: unknown; author?: unknown; partner?: unknown; consent?: unknown }
interface PlaceRow {
  ark_id: string | null; id: string; slug: string | null; name: string;
  hero_author: string | null; hero_version: string | null; gallery: unknown;
}

function absolute(url: string): string {
  return /^https?:\/\//i.test(url) ? url : `${SITE}${url.startsWith('/') ? '' : '/'}${url}`;
}

/** Ссылка на страницу сайта: с метками площадки, если названа кампания. */
function pageLink(path: string, input: FactsInput): { url: string; urlHasUtm: boolean } {
  const url = `${SITE}${path}`;
  const medium = PR_PLATFORM_RULES[input.platform].medium;
  const campaign = normalizeUtmSlug(input.campaign ?? '');
  if (!medium || !campaign) return { url, urlHasUtm: false };
  return { url: buildVedarUtmUrl({ url, platform: input.platform, medium, campaign }), urlHasUtm: true };
}

type PartnerConsent = { state: 'none' } | { state: 'old_text' } | PhotoConsent;

/** Согласие партнёра на снимок для выбранной площадки. */
export function partnerPhotoConsent(raw: unknown, platform: PrPlatform): PartnerConsent {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { state: 'none' };
  const c = raw as ConsentJson;
  if (typeof c.grantedOn !== 'string' || typeof c.version !== 'string') return { state: 'none' };
  // Прежняя редакция публикаций Ведара не называла (lib/legal/partner-materials-consent).
  if (!consentCoversPlaceCards(c.version)) return { state: 'old_text' };
  return CONSENT_NAMES_PLATFORM.includes(platform)
    ? { state: 'covers', grantedOn: c.grantedOn }
    : { state: 'platform_not_named', grantedOn: c.grantedOn };
}

const NO_CONSENT_NOTE = 'согласие партнёра на использование снимков не записано — адреса не отданы';
const OLD_CONSENT_NOTE = 'согласие партнёра подписано по прежней редакции, публикаций она не называет — адреса не отданы';

function creditOf(credits: unknown, url: string): string | null {
  if (!credits || typeof credits !== 'object' || Array.isArray(credits)) return null;
  const v = (credits as Record<string, unknown>)[url];
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

function durationWords(r: TourRow): string | null {
  const days = Number(r.multi_day_count);
  if (Number.isFinite(days) && days > 1) return `${days} дн.`;
  const h = Number(r.duration_hours);
  return r.duration_hours !== null && Number.isFinite(h) && h > 0 ? `${String(h).replace('.', ',')} ч` : null;
}

function tourFact(r: TourRow, input: FactsInput, today: string): TourFact {
  const raw = [...(r.photos ?? []), r.tour_image].filter((u): u is string => typeof u === 'string' && u.trim().length > 0);
  const own = [...new Set(raw.map((u) => u.trim()))].filter((u) => !imageUrlMadeByAi(u));
  const consent = partnerPhotoConsent(r.consent, input.platform);
  let photos: PhotoFact[] = [];
  let photosNote: string | null = null;
  if (own.length === 0) photosNote = raw.length > 0 ? 'в карточке только картинки модели — своих снимков нет' : 'снимков в карточке нет';
  else if (consent.state === 'none') photosNote = NO_CONSENT_NOTE;
  else if (consent.state === 'old_text') photosNote = OLD_CONSENT_NOTE;
  else {
    const shown: PhotoConsent = consent;
    photos = own.slice(0, PHOTOS_PER_CARD).map((u) => ({ url: absolute(u), credit: creditOf(r.gallery_credits, u), consent: shown }));
    if (own.length > PHOTOS_PER_CARD) photosNote = `показаны первые ${PHOTOS_PER_CARD} из ${own.length}`;
  }
  const season = seasonDates(r.season_start, r.season_end);
  return {
    id: Number(r.id),
    title: r.title,
    operator: (r.operator_name ?? '').trim(),
    ...pageLink(tourPath({ id: r.id, slug: r.slug }), input),
    price: priceWithUnitWords(r.base_price, r.price_unit),
    season: seasonLabel(r.season_start, r.season_end),
    seasonEnded: season ? !seasonAhead(season, today) : false,
    duration: durationWords(r),
    photos,
    photosNote,
  };
}

function placeFact(r: PlaceRow, input: FactsInput): PlaceFact {
  const key = r.ark_id ?? r.id;
  const photos: PhotoFact[] = [];
  let withheld = 0;
  if (r.ark_id && r.hero_version !== null) {
    photos.push({
      url: `${SITE}/api/images/route/${r.ark_id}?v=${r.hero_version}`,
      credit: r.hero_author?.trim() || null,
      consent: { state: 'not_needed' },
    });
  }
  for (const g of Array.isArray(r.gallery) ? (r.gallery as GalleryJson[]) : []) {
    if (typeof g.position !== 'number' || !r.ark_id) continue;
    let consent: PhotoConsent = { state: 'not_needed' };
    if (g.partner === true) {
      const c = partnerPhotoConsent(g.consent, input.platform);
      if (c.state === 'none' || c.state === 'old_text') { withheld += 1; continue; }
      consent = c;
    }
    photos.push({
      url: `${SITE}/api/images/place-gallery/${r.ark_id}/${g.position}?v=${String(g.version ?? '')}`,
      credit: typeof g.author === 'string' && g.author.trim() ? g.author.trim() : null,
      consent,
    });
  }
  const notes: string[] = [];
  if (photos.length === 0 && withheld === 0) notes.push('снимков у места нет');
  if (withheld > 0) notes.push(`снимков партнёров без действующего согласия: ${withheld} — адреса не отданы`);
  if (photos.length > PHOTOS_PER_CARD) notes.push(`показаны первые ${PHOTOS_PER_CARD} из ${photos.length}`);
  return {
    id: key,
    name: r.name,
    ...pageLink(`/places/${r.slug?.trim() || key}`, input),
    photos: photos.slice(0, PHOTOS_PER_CARD),
    photosNote: notes.length ? notes.join('; ') : null,
  };
}

function kamchatkaStamp(d: Date): { day: string; words: string } {
  const p = new Intl.DateTimeFormat('ru-RU', {
    timeZone: 'Asia/Kamchatka', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
  }).formatToParts(d);
  const v = (t: string) => p.find((x) => x.type === t)?.value ?? '';
  return { day: `${v('year')}-${v('month')}-${v('day')}`, words: `${v('day')}.${v('month')}.${v('year')} ${v('hour')}:${v('minute')}` };
}

function photoLine(p: PhotoFact): string {
  const credit = p.credit ? `Фото: ${p.credit}` : 'автор снимка не записан';
  const consent = p.consent.state === 'covers' ? `, согласие партнёра от ${p.consent.grantedOn}`
    : p.consent.state === 'platform_not_named'
      ? `, согласие партнёра от ${p.consent.grantedOn} называет публикации Ведара в Telegram и MAX — про эту площадку в нём не сказано`
      : '';
  return `  ${p.url} — ${credit}${consent}`;
}

/** Факты одним текстом. Размера группы и числа мест здесь нет намеренно: их не публикуют. */
export function factsText(f: Omit<PrFacts, 'text'>, stamp: string): string {
  const out: string[] = [`Факты из базы Ведара на ${stamp} (Камчатка).`];
  if (!f.tours.ok) out.push('', 'Туры не прочитались — фактов о турах нет.');
  else for (const t of f.tours.data) {
    out.push('', `Тур: ${t.title}${t.operator ? ` — ${t.operator}` : ''}`,
      `Цена: ${t.price ?? 'не записана'}`,
      `Сезон: ${t.season ? `${t.season}${t.seasonEnded ? ' (записанный сезон кончился)' : ''}` : 'датами не записан'}`,
      `Длительность: ${t.duration ?? 'не записана'}`,
      `Ссылка: ${t.url}`);
    if (t.photos.length) out.push('Снимки:', ...t.photos.map(photoLine));
    if (t.photosNote) out.push(`Снимки: ${t.photosNote}`);
  }
  if (!f.places.ok) out.push('', 'Места не прочитались — фактов о местах нет.');
  else for (const p of f.places.data) {
    out.push('', `Место: ${p.name}`, `Ссылка: ${p.url}`);
    if (p.photos.length) out.push('Снимки:', ...p.photos.map(photoLine));
    if (p.photosNote) out.push(`Снимки: ${p.photosNote}`);
  }
  if (f.safety.state === 'unavailable') out.push('', 'Обстановка не прочиталась — о ней в тексте не писать.');
  if (f.safety.state === 'ok') {
    out.push('', `Обстановка, проверено ${f.safety.checkedAt} (Камчатка): действующих предупреждений — ${f.safety.activeCount}`
      + (f.safety.feedCount === null ? '' : `, из них меняют планы туриста — ${f.safety.feedCount}`) + '.');
    if (f.safety.titles?.length) out.push(...f.safety.titles.map((t) => `  — ${t}`));
    out.push(`Источник: ${f.safety.url}`);
  }
  if (f.notFound.tours.length) out.push('', `Туров нет на витрине: ${f.notFound.tours.join(', ')}.`);
  if (f.notFound.places.length) out.push(`Мест нет на сайте: ${f.notFound.places.join(', ')}.`);
  if (f.forbidden.length) out.push(`Туры ${f.forbidden.join(', ')} в публикациях не упоминаются — факты по ним не собраны.`);
  return out.join('\n');
}

async function block<T>(name: string, load: () => Promise<T>): Promise<Block<T>> {
  try {
    return { ok: true, data: await load() };
  } catch (err) {
    logSwallowedFailure('pr-studio/facts', name, err);
    return { ok: false };
  }
}

export async function buildFacts(input: FactsInput, now: Date = new Date()): Promise<PrFacts> {
  const stamp = kamchatkaStamp(now);
  const banned = new Set<number>(PR_FORBIDDEN_TOUR_IDS);
  const forbidden = input.tourIds.filter((id) => banned.has(id));
  const tourIds = [...new Set(input.tourIds.filter((id) => !banned.has(id)))];
  const placeIds = [...new Set(input.placeIds.map((s) => s.trim()).filter(Boolean))];

  const tours = tourIds.length === 0 ? { ok: true as const, data: [] as TourFact[] } : await block('туры', async () => {
    const r = await pool.query<TourRow>(TOURS_SQL, [tourIds]);
    const byId = new Map(r.rows.map((row) => [Number(row.id), row]));
    return tourIds.flatMap((id) => { const row = byId.get(id); return row ? [tourFact(row, input, stamp.day)] : []; });
  });
  let missingPlaces: string[] = [];
  const places = placeIds.length === 0 ? { ok: true as const, data: [] as PlaceFact[] } : await block('места', async () => {
    const r = await pool.query<PlaceRow>(PLACES_SQL, [placeIds]);
    // Спросить место можно по ark_id, id или слагу — сверка по всем трём именам.
    missingPlaces = placeIds.filter((id) => !r.rows.some((row) => row.ark_id === id || row.id === id || row.slug === id));
    return r.rows.map((row) => placeFact(row, input));
  });

  let safety: SafetyFact = { state: 'not_requested' };
  if (input.includeSafety) {
    const s = await getCurrentSafetyStatus();
    safety = s === null ? { state: 'unavailable' } : {
      state: 'ok', checkedAt: stamp.words, activeCount: s.activeCount, feedCount: s.feedCount, titles: s.feedTitles,
      url: pageLink('/safety', input).url,
    };
  }

  const facts = {
    builtAt: now.toISOString(),
    tours, places, safety,
    notFound: {
      tours: tours.ok ? tourIds.filter((id) => !tours.data.some((t) => t.id === id)) : [],
      places: missingPlaces,
    },
    forbidden,
  };
  return { ...facts, text: factsText(facts, stamp.words) };
}

export interface CardHit { kind: 'tour' | 'place'; id: string; title: string; note: string | null }

const SEARCH_TOURS_SQL = `
  SELECT ot.id::text AS id, ot.title, p.name AS note
    FROM operator_tours ot
    JOIN partners p ON p.id = ot.operator_id
   WHERE ${publicTourSql('ot')} AND position(lower($1::text) in lower(ot.title)) > 0
     AND NOT (ot.id = ANY($2::bigint[]))
   ORDER BY ot.title, ot.id
   LIMIT 12`;

const SEARCH_PLACES_SQL = `
  SELECT p.ark_id::text AS id, p.name AS title, NULL::text AS note
    FROM places p
   WHERE p.is_visible = TRUE AND p.merged_into_id IS NULL AND p.ark_id IS NOT NULL
     AND position(lower($1::text) in lower(p.name)) > 0
   ORDER BY p.name, p.ark_id
   LIMIT 12`;

/** Поиск карточек по названию для привязки к материалу. Порядок — по алфавиту. */
export async function searchCards(q: string): Promise<CardHit[]> {
  const needle = q.trim();
  if (needle.length < 2) return [];
  const tours = await pool.query<{ id: string; title: string; note: string | null }>(SEARCH_TOURS_SQL, [needle, [...PR_FORBIDDEN_TOUR_IDS]]);
  const places = await pool.query<{ id: string; title: string; note: string | null }>(SEARCH_PLACES_SQL, [needle]);
  return [
    ...tours.rows.map((r) => ({ kind: 'tour' as const, ...r })),
    ...places.rows.map((r) => ({ kind: 'place' as const, ...r })),
  ];
}
