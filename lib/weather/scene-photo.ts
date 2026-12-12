/**
 * Кадры шапки /weather на телефоне (< 768 px).
 *
 * Светлая тема — собственный снимок владельца (Google Photos, 25.08.2025): подписи
 * нет, название вулкана не пишем, кадр декоративный (alt пустой, а на странице он
 * вообще CSS-фон шапки: см. «Светлая тема» у .wx6-hero в app/globals.css, грузится
 * только в светлой теме и только на телефоне).
 *
 * Ночной кадр Commons (Giorgio Galeotti, CC BY-SA 4.0) оставлен как был: файл и
 * подпись не менялись. Сейчас тёмную шапку на странице рисует CSS-фон
 * hero-avachinsky-dark.webp (v6, #4195), поэтому этот кадр в разметке не выводится.
 */
export type ScenePeriod = 'light' | 'night';

export interface SceneCredit {
  subject: string;
  author: string;
  license: string;
  licenseUrl: string;
  /** Страница файла на Commons. */
  pageUrl: string;
}

export interface ScenePhoto {
  src: string;
  width: number;
  height: number;
  /** Подпись автора; null — снимок владельца, подписи нет. */
  credit: SceneCredit | null;
}

export const SCENE_PHOTOS: Record<ScenePeriod, ScenePhoto> = {
  night: {
    src: '/images/weather/hero-dark-m.webp',
    width: 800,
    height: 1000,
    credit: {
      subject: 'Авачинский вулкан в утренних сумерках',
      author: 'Giorgio Galeotti',
      license: 'CC BY-SA 4.0',
      licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
      pageUrl:
        'https://commons.wikimedia.org/wiki/File:Avachinsky_Volcano_in_morning_twilight_-_Kamchatka,_Russian_Federation_-_Summer_1993.jpg',
    },
  },
  light: {
    src: '/images/weather/hero-light-m.webp',
    width: 900,
    height: 424,
    credit: null,
  },
};

export function scenePhoto(period: ScenePeriod): ScenePhoto {
  return SCENE_PHOTOS[period];
}
