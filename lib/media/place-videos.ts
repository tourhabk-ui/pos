/**
 * lib/media/place-videos.ts — ролики мест: какой ролик снят на каком месте и
 * чей он. Ключ — слаг места; файлы и их отпечатки — lib/media/video-manifest.
 *
 * Ролик ставится только с автором (правило мест: у снимка есть подпись) и
 * только снятый на самом месте. Нет записи — нет блока на странице.
 */
export interface PlaceVideo {
  url: string;
  poster: string;
  /** Что видно и слышно — для скринридера и подписи. */
  label: string;
  author: string;
}

const PLACE_VIDEOS: Readonly<Record<string, PlaceVideo>> = {
  // Слово владельца 23.12: «видео моё… оставить шум прибоя крики чаек»,
  // «да, поставь на страницу мыса Маячного».
  'mys-mayachnyj': {
    url: '/video/places/mys-mayachnyj.mp4',
    poster: '/video/places/mys-mayachnyj.poster.jpg',
    label: 'Обрыв и океан, слышны прибой и чайки',
    author: 'владелец платформы',
  },
};

export function placeVideo(slug: string | null | undefined): PlaceVideo | null {
  return slug && Object.prototype.hasOwnProperty.call(PLACE_VIDEOS, slug) ? PLACE_VIDEOS[slug]! : null;
}
