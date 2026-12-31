/**
 * Обложка плитки места, у которого нет главного кадра, — первый показываемый
 * кадр его галереи.
 *
 * До 31.12 место без своего фото получало кадр из тура автоматически: первый
 * снимок тура, у которого место записано главным, точкой пути или в программе.
 * Что на снимке, правило не знало, и у десяти мест стояло другое место: кратер
 * Малого Семячика — на вулкане Академии Наук, Ключевская сопка — на Камне
 * Амбоне. Владелец 31.12: «да, подбери снимки операторов» — кадры партнёров
 * подобраны глазами и лежат в галерее места (миграция 1655). Записанная связь
 * тура с местом говорит, куда едут, а не что в кадре, поэтому по ней снимок
 * месту больше не ставится: у места без подобранного кадра фото нет.
 * Маршрутов это не касается (lib/routes/tour-photos).
 *
 * Сторожа: tests/unit/place-card-photos.test.tsx,
 * tests/integration/route-tour-photos.pg.test.ts.
 */
import { shownPhotoSql } from '@/lib/images/origin';
import { galleryShownSql } from '@/lib/places/gallery-shown';
import { authorFeedSlug, photoCreditFor, feedSlugSet, type FeedSlugInput } from '@/lib/media/author-credit';
import { operatorPausedOnTourBlocks } from '@/lib/operators/site-pause';
import type { RouteTourPhoto, TourPhotoRow } from '@/lib/routes/tour-photos';

/** Подпись — партнёр или автор, как на странице. `$1` — places.ark_id карточек, текстом. */
export const PLACE_CARD_GALLERY_PHOTOS_SQL = `
  SELECT DISTINCT ON (c.aid)
         c.aid AS place_view_id,
         '/api/images/place-gallery/' || g.ark_id || '/' || g.position
           || '?v=' || EXTRACT(EPOCH FROM g.created_at)::bigint AS url,
         COALESCE(NULLIF(btrim(pa.name), ''), NULLIF(btrim(g.author), '')) AS author,
         COALESCE(pa.name, '') AS partner_name, pa.slug AS partner_slug, pa.is_public AS partner_public,
         NULL::text AS tour_title, NULL::text AS tour_slug, p.name AS place_name
    FROM unnest($1::text[]) AS c(aid)
    JOIN places p ON p.ark_id::text = c.aid AND p.merged_into_id IS NULL
    JOIN place_gallery_photos g ON g.ark_id = p.ark_id AND ${galleryShownSql('g')}
    LEFT JOIN partners pa ON pa.id = g.partner_id
   WHERE NOT EXISTS (SELECT 1 FROM ai_route_images ai WHERE ai.route_id = p.ark_id AND ${shownPhotoSql('ai.model')})
   ORDER BY c.aid, g.position`;

type FeedOpts = { feedSlugs?: FeedSlugInput; feedEnabled?: boolean };

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** Строка галереи → обложка: подпись — партнёр со ссылкой на его страницу или автор; автора нет — без подписи. */
export function toGalleryCardPhoto(r: TourPhotoRow, opts: FeedOpts = {}): RouteTourPhoto | null {
  const url = str(r.url);
  if (!url || operatorPausedOnTourBlocks(str(r.partner_slug))) return null;
  const author = str(r.author);
  const partnerName = str(r.partner_name);
  const credit = photoCreditFor({
    author,
    partner: partnerName ? { name: partnerName, slug: str(r.partner_slug), isPublic: r.partner_public === true } : null,
    feedEligible: author ? feedSlugSet(opts.feedSlugs).has(authorFeedSlug(author) ?? '') : false,
    feedEnabled: opts.feedEnabled,
  });
  return { url, credit: credit ?? { name: '', href: null, kind: 'text' }, tourTitle: '', tourSlug: null, placeName: str(r.place_name) };
}

/** Обложки карточек мест одним запросом. Сбой — пустая карта: плитки остаются без фото. */
export async function loadPlaceCardPhotos(placeViewIds: string[], opts: FeedOpts = {}): Promise<Map<string, RouteTourPhoto>> {
  const photos = new Map<string, RouteTourPhoto>();
  if (placeViewIds.length === 0) return photos;
  try {
    const { pool } = await import('@/lib/db-pool');
    const { rows } = await pool.query<TourPhotoRow & { place_view_id: string }>(PLACE_CARD_GALLERY_PHOTOS_SQL, [placeViewIds]);
    for (const r of rows) {
      const p = toGalleryCardPhoto(r, opts);
      if (p) photos.set(String(r.place_view_id), p);
    }
  } catch (err) {
    const code = (err as { code?: unknown })?.code;
    console.error('[place-card-photos] обложки карточек мест не прочитаны', {
      n: placeViewIds.length,
      sqlstate: typeof code === 'string' ? code.slice(0, 10) : null,
      message: (err instanceof Error ? err.message : String(err)).slice(0, 200),
    });
  }
  return photos;
}
