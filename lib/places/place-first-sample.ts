/**
 * Образец страницы «место → сравнение туров» для Авачинского перевала
 * (план оживления Ведара, владелец 15.12.2026: «согласен»).
 *
 * Только один slug — /places/avachinskij-pereval. Остальные карточки мест не
 * меняются. PR не сливается, пока владелец не одобрит экран.
 *
 * Все факты — из уже опубликованного на Ведаре или из официальных источников
 * с датой. Цифр толпы и нагрузки нет: таких данных нет.
 */

export const PLACE_FIRST_SAMPLE_SLUG = 'avachinskij-pereval';

export function isPlaceFirstSample(slug: string | null | undefined): boolean {
  return slug === PLACE_FIRST_SAMPLE_SLUG;
}

export interface SampleSource {
  label: string;
  url: string;
}

/** «Когда ехать» — текст посадочной /avachinskij-pereval-i-verblyud, источник [1] там же. */
export const AVACH_WHEN_TO_GO = {
  text:
    'Для пешего выхода без глубокого снега региональный портал ориентирует на июль — сентябрь. ' +
    'Снег на перевале, по тому же тексту, лежит с конца ноября до середины июля.',
  source: {
    label: 'Visit Kamchatka, «Хайкинг»',
    url: 'https://visitkamchatka.ru/activities/khayking/',
  } satisfies SampleSource,
};

/** Как добраться — грунтовая дорога; состояние дороги на 19.11.2026. */
export const AVACH_ROAD = {
  text:
    'К перевалу ведёт грунтовая дорога. 19 ноября 2026 года Минтуризм края сообщал, что после дождей её размыло, ' +
    'появился овраг, и проезд был затруднён и опасен.',
  source: {
    label: 'Минтуризм Камчатского края, сводка 19.11.2026',
    url: 'https://visitkamchatka.ru/news/ezhenedelnaya-svodka-o-dostupnosti-turisticheskikh-obektov-19-11/',
  } satisfies SampleSource,
  laterNote:
    'В сводке Минтуризма от 3 декабря 2026 года проезд к Авачинскому перевалу не упомянут.',
  laterSource: {
    label: 'Минтуризм Камчатского края, сводка 03.12.2026',
    url: 'https://visitkamchatka.ru/news/ezhenedelnaya-svodka-o-dostupnosti-turisticheskikh-obektov-3-12/',
  } satisfies SampleSource,
};

/**
 * Что взять — списки из карточек туров наших операторов к этому месту
 * (блок «Что взять с собой» на карточке тура). Ничего не добавлено от себя.
 */
export const AVACH_WHAT_TO_BRING: ReadonlyArray<{ tour: string; operator: string; href: string; items: readonly string[] }> = [
  {
    tour: 'Авачинский перевал, «Верблюд»',
    operator: 'Андрей Запорожец',
    href: '/catalog/tours/zaporozhets-avachinskiy-pereval-verblyud',
    items: [
      'удобные трекинговые ботинки с нескользящей подошвой',
      'тёплая куртка или флисовая кофта и ветровка или дождевик',
      'головной убор и солнцезащитный крем',
      'солнцезащитные очки, перчатки',
      'вода — минимум 1–1,5 л на человека',
      'небольшой рюкзак',
    ],
  },
  {
    tour: 'Авачинский перевал',
    operator: 'Местечко Камчатка',
    href: '/catalog/tours/mestechko-avachinskiy-pereval',
    items: ['удобная обувь', 'ветровка', 'перчатки', 'солнцезащитные средства', 'вода', 'средство от насекомых', 'рюкзак'],
  },
  {
    tour: 'Два вулкана (Авачинский перевал) в снегоходной нарте',
    operator: 'Лагуна Экспедиция',
    href: '/catalog/tours/lagexp-dva-vulkana-avachinskij-pereval',
    items: ['трекинговая обувь', 'тёплая одежда', 'шапка', 'перчатки', 'солнечные очки'],
  },
  {
    tour: 'К Домашним вулканам на вездеходе Sever Truck',
    operator: 'Лагуна Экспедиция',
    href: '/catalog/tours/lagexp-k-domashnim-vulkanam-na-vezdekhode-sever-truck',
    items: ['термобельё', 'тёплая кофта (флис)', 'тёплая куртка и обувь', 'солнцезащитные очки и крем'],
  },
];

export const MCHS_REGISTRATION = {
  text:
    'Если вы идёте в поход самостоятельно, группа регистрируется в МЧС — это отдельная обязанность, не разрешение парка. ' +
    'Как подать заявку — на странице регистрации.',
  href: '/register',
  sourceNote:
    'Посадочная «Авачинский перевал и Верблюд»: регистрация группы в МЧС — отдельная обязанность, если вы идёте в поход.',
};

/**
 * «Похожее, но спокойнее» — редкие места из списка 20 операторов (1–3 оператора
 * из 20), у которых есть своя страница /places. Число операторов — из
 * operator-places.md от 15.12.2026. Цифр посещаемости нет и не пишем.
 */
export const AVACH_QUIETER: ReadonlyArray<{ slug: string; name: string; note: string }> = [
  { slug: 'vilyuchinskij-pereval', name: 'Вилючинский перевал', note: 'горный перевал' },
  { slug: 'ganalskie-vostryaki', name: 'Ганальские востряки', note: 'горный массив' },
  { slug: 'golubye-ozyora', name: 'Голубые озёра', note: 'озёра, экологическая тропа' },
];
