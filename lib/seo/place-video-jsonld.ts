/**
 * lib/seo/place-video-jsonld.ts — VideoObject для ролика места
 * (lib/media/place-videos). Узел отдельный, как WebPage и крошки: у
 * TouristAttraction нет свойства для видео, а `about` связывает ролик с местом.
 *
 * Адреса в разметке — только абсолютные: `videoSrc` отдаёт путь как есть,
 * когда хранилище не настроено, и такой путь дополняется адресом сайта.
 * Длительности нет в записи ролика — нет и поля (§4.0), выдумывать её незачем.
 */
import type { PlaceVideo } from '@/lib/media/place-videos';

function absolute(url: string, base: string): string {
  return /^https?:\/\//.test(url) ? url : `${base}${url.startsWith('/') ? '' : '/'}${url}`;
}

/** `video` — с уже собранными адресами (videoSrc), как его получает карточка. */
export function placeVideoJsonLd(
  video: PlaceVideo,
  place: { name: string; url: string },
  base: string,
): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'VideoObject',
    name: `${place.name}: видео с места`,
    description: `${video.label}. Видео: ${video.author}`,
    thumbnailUrl: [absolute(video.poster, base)],
    contentUrl: absolute(video.url, base),
    uploadDate: video.addedOn,
    inLanguage: 'ru',
    about: { '@id': place.url },
  };
}
