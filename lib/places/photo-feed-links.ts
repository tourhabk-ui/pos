/**
 * Подпись автора кадра на карточке места → его фотолента `/foto/<slug>`
 * (слово владельца 02.12: «переход на новую страницу фотоленты по подписи
 * автора»; ленту сделал #3618, на маршрутах подпись ведёт туда с 21.11).
 *
 * Ссылка ставится ТОЛЬКО когда у автора лента реально есть по действующему
 * правилу (lib/media/author-feed): имя — в наборе `feedSlugs`. Поэтому у
 * «владельца платформы», у партнёра (его имя ведёт на его страницу) и у
 * автора Викисклада без ленты ссылки нет. Флаг `AUTHOR_PHOTO_FEED=off`
 * выключает ссылку вместе с лентой (lib/media/author-credit).
 *
 * Кадр, у которого уже записана ссылка (страница файла Викисклада, страница
 * партнёра), её не теряет: файл с лицензией — первоисточник подписи.
 *
 * Адрес кладётся в `sourceUrl` — карточка (components/places/PhotoCredit)
 * уже рисует локальный `/…` как обычную ссылку в той же вкладке, поэтому
 * вёрстка карточки не меняется.
 */
import { authorFeedSlug, photoCreditFor } from '@/lib/media/author-credit';
import type { PlacePhotoAttribution, PlacePhotoRights } from '@/components/places/types';

/** Адрес ленты автора по имени из подписи; нет ленты, флаг off, пустое имя — null. */
export function feedHrefFor(
  author: string | null | undefined,
  feedSlugs: ReadonlySet<string>,
  feedEnabled?: boolean,
): string | null {
  const name = (author ?? '').trim();
  if (!name) return null;
  const slug = authorFeedSlug(name);
  const credit = photoCreditFor({
    author: name,
    feedEligible: slug !== null && feedSlugs.has(slug),
    ...(feedEnabled === undefined ? {} : { feedEnabled }),
  });
  return credit?.kind === 'author_feed' ? credit.href : null;
}

/** Главный кадр: к записанной подписи добавляется ссылка на ленту, если своей ссылки нет. */
export function attributionWithFeed(
  attribution: PlacePhotoAttribution | null,
  feedSlugs: ReadonlySet<string>,
): PlacePhotoAttribution | null {
  if (!attribution || attribution.sourceUrl) return attribution;
  const href = feedHrefFor(attribution.author, feedSlugs);
  return href ? { ...attribution, sourceUrl: href } : attribution;
}

/** Кадры: каждому, чей автор имеет ленту и у кого нет своей ссылки, — ссылка на ленту. */
export function rightsWithFeed(
  credits: Record<string, string | null>,
  rights: Record<string, PlacePhotoRights>,
  feedSlugs: ReadonlySet<string>,
): Record<string, PlacePhotoRights> {
  const out: Record<string, PlacePhotoRights> = { ...rights };
  for (const [url, author] of Object.entries(credits)) {
    const own = out[url];
    if (own?.sourceUrl) continue;
    const href = feedHrefFor(author, feedSlugs);
    if (href) out[url] = { license: own?.license ?? null, licenseUrl: own?.licenseUrl ?? null, sourceUrl: href };
  }
  return out;
}
