/**
 * Фото сцены /weather на телефоне (v4 C): настоящие кадры с Wikimedia Commons,
 * автор и лицензия — на экране, не в коде для виду. Файлы в public/images/weather
 * обрезаны и затемнены в зоне текста героя (контраст белого текста ≥4.5:1 по
 * готовому WebP). Не ИИ-картинки. Кадр один на период суток — в страницу
 * попадает только он.
 */
export type ScenePeriod = 'day' | 'night';

export interface ScenePhoto {
  src: string;
  /** Размер файла в пикселях: нужен для width/height у <img> (без сдвига вёрстки). */
  width: number;
  height: number;
  /** Что на кадре — в подписи. */
  subject: string;
  author: string;
  license: string;
  licenseUrl: string;
  /** Страница файла на Commons. */
  pageUrl: string;
}

export const SCENE_PHOTOS: Record<ScenePeriod, ScenePhoto> = {
  night: {
    /* Осветлённый кадр Эскиза (now-panel-dark.webp, тот же Galeotti), затемнение
       только в зоне текста героя (до строки «Ветер…», ≈ y 230 на 390). */
    src: '/images/weather/hero-dark-m.webp',
    width: 800,
    height: 1000,
    subject: 'Авачинский вулкан в утренних сумерках',
    author: 'Giorgio Galeotti',
    license: 'CC BY-SA 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
    pageUrl:
      'https://commons.wikimedia.org/wiki/File:Avachinsky_Volcano_in_morning_twilight_-_Kamchatka,_Russian_Federation_-_Summer_1993.jpg',
  },
  day: {
    src: '/images/weather/hero-light-m.webp',
    width: 900,
    height: 1200,
    subject: 'Авачинский вулкан',
    author: 'Nikita Zhuravlev',
    license: 'CC BY-SA 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
    pageUrl: 'https://commons.wikimedia.org/wiki/File:Avachinsky_volcano_-_54749943768.jpg',
  },
};

/** Однопиксельный прозрачный GIF: источник для ширин ≥768 px, чтобы <img> там ничего не качал. */
export const BLANK_GIF =
  'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

export function scenePhoto(period: ScenePeriod): ScenePhoto {
  return SCENE_PHOTOS[period];
}
