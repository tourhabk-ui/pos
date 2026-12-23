/**
 * lib/media/place-videos.ts — ролики мест: какой ролик снят на каком месте и
 * чей он. Ключ — слаг места. Файл — либо путь `/video/...` из манифеста
 * (lib/media/video-manifest), либо ключ хранилища `videos/...` из маркера
 * media-to-s3; адрес из обоих собирает videoSrc (lib/media/video-url).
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
  /** Когда ролик встал на страницу (ГГГГ-ММ-ДД) — uploadDate в VideoObject. */
  addedOn: string;
  /** Кадр горизонтальный (16:9). Нет отметки — вертикальный, как с телефона. */
  wide?: true;
}

const PLACE_VIDEOS: Readonly<Record<string, PlaceVideo>> = {
  // Слово владельца 23.12: «видео моё… оставить шум прибоя крики чаек»,
  // «да, поставь на страницу мыса Маячного».
  'mys-mayachnyj': {
    url: '/video/places/mys-mayachnyj.mp4',
    poster: '/video/places/mys-mayachnyj.poster.jpg',
    label: 'Обрыв и океан, слышны прибой и чайки',
    author: 'владелец платформы',
    addedOn: '2026-12-23',
  },
  // Слово владельца 23.12: «халатырские скалы мое видео первые 6 секунд можно
  // оставить». Без звука; залит прогоном 33 media-to-s3.
  'skaly-halaktyrskie': {
    url: 'videos/places/clip-khalaktyrskie-skaly.mp4',
    poster: 'videos/places/clip-khalaktyrskie-skaly.poster.jpg',
    label: 'Вид с вершины скал: лес и домашние вулканы',
    author: 'владелец платформы',
    addedOn: '2026-12-23',
    wide: true,
  },
  // Слово владельца 23.12: «Мое видео халатырского пляжа», «все равно ставим на
  // место халатырского пляжа». Снят в августе — так и сказано в подписи, страница
  // живёт и зимой. Без звука, 540×960, H.264, метаданные сняты; людей и машин в
  // кадре нет. Залит прогоном 34 media-to-s3.
  'halaktyrskij-plyazh': {
    url: 'videos/places/clip-khalaktyrskij-plyazh.mp4',
    poster: 'videos/places/clip-khalaktyrskij-plyazh.poster.jpg',
    label: 'Конь бежит по чёрному песку к прибою, за океаном горы. Снято в августе',
    author: 'владелец платформы',
    addedOn: '2026-12-23',
  },
};

export function placeVideo(slug: string | null | undefined): PlaceVideo | null {
  return slug && Object.prototype.hasOwnProperty.call(PLACE_VIDEOS, slug) ? PLACE_VIDEOS[slug]! : null;
}
