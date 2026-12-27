/**
 * Прямой ответ в начале /routes: какие вулканы выбрать для первой поездки.
 * Факты те же, что на /voshozhdeniya-na-vulkany-kamchatki; новый адрес не
 * заводим. Высоты — KVERT. «Лучшие» не пишем: это не рейтинг.
 *
 * Что действует сейчас, руками не пишется: до 27.12 здесь стояло «по сводке
 * минтуризма на 12 ноября» (слово владельца 27.12 «исправь старые даты и на
 * странице маршрутов»). Обстановку вулканов ROUTES_VOLCANO_NOW страница берёт
 * из живой сводки (lib/safety/access-now).
 */

export const ROUTES_VOLCANO_LEAD =
  'Для первой поездки обычно выбирают Авачинский вулкан (2751 м по KVERT) или Горелый (1828 м): оба близко к Петропавловску-Камчатскому. Летний сезон восхождений — июль–сентябрь.';

/** Вулканы ответа и Мутновский рядом с Горелым: у каждого — живая строка. */
export const ROUTES_VOLCANO_NOW: readonly { slug: string; label: string }[] = [
  { slug: 'vulkan-avachinskij', label: 'Авачинский' },
  { slug: 'vulkan-gorelyj', label: 'Горелый' },
  { slug: 'vulkan-mutnovskij', label: 'Мутновский' },
];

export const ROUTES_VOLCANO_MORE = {
  href: '/voshozhdeniya-na-vulkany-kamchatki',
  label: 'Подробнее о восхождениях',
} as const;

/**
 * Внутренние ссылки под ответом (Сыщик 13.12): на карточку главного вулкана
 * ответа и на каталог мест. Рисуются в серверном HTML, текст виден.
 */
export const ROUTES_VOLCANO_LINKS: readonly { href: string; label: string }[] = [
  { href: '/voshozhdenie-na-avachinskij-vulkan', label: 'Восхождение на Авачинский вулкан' },
  { href: '/places', label: 'Места Камчатки' },
] as const;

export const ROUTES_VOLCANO_SOURCES: readonly { label: string; href?: string }[] = [
  {
    label: 'KVERT, ИВиС ДВО РАН, «Авачинский»',
  },
  {
    label: 'KVERT, ИВиС ДВО РАН, «Горелый»',
  },
  {
    label: 'Visit Kamchatka, «Восхождения»',
    href: 'https://visitkamchatka.ru/activities/voskhozhdeniya/',
  },
] as const;
