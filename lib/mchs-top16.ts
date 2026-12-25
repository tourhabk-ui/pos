/**
 * Топ-16 популярных маршрутов Камчатки по данным ГУ МЧС России по
 * Камчатскому краю за 2026 год — единый список для фильтра /places,
 * списка на /map, строки на карточках мест и /llms.txt (T-346, 22.12).
 *
 * Источник: отчёт ГУ МЧС России по Камчатскому краю от 21.12.2026
 * (https://kamchatka-news.ru/incident/2026/12/21/91569.html).
 * В отчёте 16 пунктов, но пункт «Авачинская и Русская бухты» объединяет
 * две бухты — поэтому мест в списке 17.
 */

export const MCHS_TOP16_SOURCE_URL = 'https://kamchatka-news.ru/incident/2026/12/21/91569.html';
export const MCHS_TOP16_SOURCE_DATE = '21.12.2026';
/** Имя источника на карточке места — его адрес, без выдуманного названия издания. */
export const MCHS_TOP16_SOURCE_HOST = new URL(MCHS_TOP16_SOURCE_URL).hostname;

/** Зарегистрировано в ЦУКС с 1 января 2026 года. */
export const MCHS_2026_STATS = {
  groups: 2293,
  people: 22563,
  children: 4582,
  foreigners: 644,
} as const;

export interface MchsTop16Place {
  /** places.slug — адрес карточки /places/<slug>. */
  slug: string;
  /** Короткое имя из отчёта МЧС. */
  label: string;
}

export const MCHS_TOP16_PLACES: readonly MchsTop16Place[] = [
  { slug: 'vulkan-gorelyj', label: 'Вулкан Горелый' },
  { slug: 'vulkan-avachinskij', label: 'Вулкан Авачинский' },
  { slug: 'vilyuchinskij-pereval', label: 'Вилючинский перевал' },
  { slug: 'vachkazhets', label: 'Вачкажец' },
  { slug: 'dachnye-goryachie-istochniki', label: 'Дачные горячие источники' },
  { slug: 'ekstruziya-verblyud', label: 'Экструзия Верблюд' },
  { slug: 'golubye-ozyora', label: 'Голубые озёра' },
  { slug: 'vulkan-mutnovskij', label: 'Вулкан Мутновский' },
  { slug: 'kanon-opasnyj', label: 'Каньон Опасный' },
  { slug: 'vulkan-tolbachik', label: 'Вулкан Толбачик' },
  { slug: 'mertvyj-les', label: 'Мёртвый лес' },
  { slug: 'halaktyrskij-plyazh', label: 'Халактырский пляж' },
  { slug: 'mys-mayachnyj', label: 'Мыс Маячный' },
  { slug: 'avachinskaya-buhta', label: 'Авачинская бухта' },
  { slug: 'buhta-russkaya', label: 'Бухта Русская' },
  { slug: 'kurilskoe-ozero', label: 'Курильское озеро' },
  { slug: 'dolina-gejzerov', label: 'Долина гейзеров' },
];

export const MCHS_TOP16_SLUGS: readonly string[] = MCHS_TOP16_PLACES.map((p) => p.slug);

const SLUG_SET: ReadonlySet<string> = new Set(MCHS_TOP16_SLUGS);

/** Параметр адреса /places для фильтра: /places?top16=1. */
export const MCHS_TOP16_PARAM = 'top16';

/** Подпись фильтра в поиске мест. */
export const MCHS_TOP16_FILTER_LABEL = 'Популярные (Топ-16 МЧС)';

export function isMchsTop16Slug(slug: string | null | undefined): boolean {
  return typeof slug === 'string' && SLUG_SET.has(slug.trim());
}

function fmt(n: number): string {
  return n.toLocaleString('ru-RU').replace(/\u00a0/g, ' ');
}

/** «2 293 группы, 22 563 туриста» — цифры отчёта словами для строки. */
export function mchs2026StatsWords(): string {
  return fmt(MCHS_2026_STATS.groups) + ' группы, ' + fmt(MCHS_2026_STATS.people) + ' туриста';
}

/** Короткая строка для карточки места из Топ-16. */
export function mchsTop16PlaceLine(): string {
  return 'Входит в Топ-16 популярных маршрутов Камчатки по данным МЧС за 2026 год (' + mchs2026StatsWords() + ').';
}

/** Абзац для /llms.txt. */
export function mchsTop16LlmsParagraph(base = 'https://vedarai.ru'): string {
  const list = MCHS_TOP16_PLACES.map((p) => '[' + p.label + '](' + base + '/places/' + p.slug + ')').join(', ');
  return [
    '## Топ-16 популярных маршрутов Камчатки по данным МЧС (2026)',
    '',
    'По отчёту ГУ МЧС России по Камчатскому краю от ' + MCHS_TOP16_SOURCE_DATE + ' (' + MCHS_TOP16_SOURCE_URL + '), с 1 января 2026 года зарегистрировано ' + fmt(MCHS_2026_STATS.groups) + ' туристические группы — ' + fmt(MCHS_2026_STATS.people) + ' человека, из них ' + fmt(MCHS_2026_STATS.children) + ' детей и ' + fmt(MCHS_2026_STATS.foreigners) + ' иностранцев. Самые популярные маршруты (16 пунктов отчёта, «Авачинская и Русская бухты» — две бухты): ' + list + '. Все 17 мест одним списком: ' + base + '/places?' + MCHS_TOP16_PARAM + '=1 и на карте ' + base + '/map. Перед выходом на маршрут группу регистрируют в МЧС: ' + base + '/safety#mchs.',
  ].join('\n');
}
