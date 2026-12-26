/**
 * PR-студия: площадки публикаций и их правила — одна таблица на сервер и экран.
 *
 * Здесь только то, что студия исполняет сама: метка utm_medium, оговорка,
 * запреты линтера и формат ссылок. Лимитов знаков и «правил модерации»
 * площадок таблица не называет: источника для них в проекте нет, а
 * выдуманный лимит помощник принял бы за факт (§4.0).
 *
 * Модуль без базы и без node-зависимостей: его читает и браузер.
 */
import type { VedarUtmMedium } from './utm';

export const PR_PLATFORMS = [
  'articles', 'dzen', 'vc', 'dtf', 'tenchat', 'max', 'x', 'habr', 'devto', 'iaiforum',
] as const;
export type PrPlatform = (typeof PR_PLATFORMS)[number];

export interface PrPlatformRule {
  code: PrPlatform;
  label: string;
  /** utm_medium ссылок на vedarai.ru; null — статья на самом сайте, меток нет. */
  medium: VedarUtmMedium | null;
  /** Язык публикации. */
  lang: 'ru' | 'en';
  /** Правила площадки словами: их видит редактор и получает помощник адаптации. */
  rules: readonly string[];
}

/** Короткая оговорка внешних постов — дословно, как её ждёт линтер. */
export const SHORT_DISCLAIMER = 'Заявка — не бронь: Ведар не берёт оплату, подтверждает партнёр.';
export const SHORT_DISCLAIMER_EN = 'A request is not a booking: Vedar takes no payment, the partner confirms.';
/** Полная оговорка — для статьи на самом сайте. */
export const FULL_DISCLAIMER = 'Ведар — информационная система, не туроператор и не турагент, оплату не принимает.';

const EXTERNAL_RU = [
  'Ссылки на vedarai.ru — только с метками utm_source, utm_medium и utm_campaign; utm_content и utm_term не ставятся.',
  `В конце — оговорка: «${SHORT_DISCLAIMER}»`,
] as const;

export const PR_PLATFORM_RULES: Readonly<Record<PrPlatform, PrPlatformRule>> = {
  articles: {
    code: 'articles', label: 'Статья на vedarai.ru', medium: null, lang: 'ru',
    rules: [
      'Ссылки на страницы сайта — без UTM.',
      `В конце — полная оговорка: «${FULL_DISCLAIMER}»`,
    ],
  },
  dzen: { code: 'dzen', label: 'Дзен', medium: 'article', lang: 'ru', rules: EXTERNAL_RU },
  vc: { code: 'vc', label: 'vc.ru', medium: 'article', lang: 'ru', rules: EXTERNAL_RU },
  dtf: { code: 'dtf', label: 'DTF', medium: 'article', lang: 'ru', rules: EXTERNAL_RU },
  tenchat: { code: 'tenchat', label: 'TenChat', medium: 'social', lang: 'ru', rules: EXTERNAL_RU },
  max: {
    code: 'max', label: 'MAX', medium: 'social', lang: 'ru',
    rules: [
      ...EXTERNAL_RU,
      'Ссылки — только в виде markdown: [текст](адрес).',
      'Строку «Текст подготовлен с помощью ИИ.» не ставить.',
      'Нужен диплинк мини-приложения: https://max.ru/id4101147649_bot?startapp=<слаг>.',
    ],
  },
  x: { code: 'x', label: 'X', medium: 'social', lang: 'ru', rules: EXTERNAL_RU },
  habr: { code: 'habr', label: 'Хабр', medium: 'article', lang: 'ru', rules: EXTERNAL_RU },
  devto: {
    code: 'devto', label: 'dev.to', medium: 'article', lang: 'en',
    rules: [
      'Текст на английском.',
      'Ссылки на vedarai.ru — только с метками utm_source, utm_medium и utm_campaign; utm_content и utm_term не ставятся.',
      `В конце — оговорка: «${SHORT_DISCLAIMER_EN}»`,
    ],
  },
  iaiforum: { code: 'iaiforum', label: 'IAI Forum', medium: 'forum', lang: 'ru', rules: EXTERNAL_RU },
};

/** Короткая оговорка на языке площадки; статье на сайте — полная. */
export function disclaimerFor(platform: PrPlatform): string {
  if (platform === 'articles') return FULL_DISCLAIMER;
  return PR_PLATFORM_RULES[platform].lang === 'en' ? SHORT_DISCLAIMER_EN : SHORT_DISCLAIMER;
}

export function isPrPlatform(v: unknown): v is PrPlatform {
  return typeof v === 'string' && (PR_PLATFORMS as readonly string[]).includes(v);
}

/** Имя площадки для человека; код вне таблицы (импорт реестра) показывается как есть. */
export function platformLabel(code: string): string {
  return isPrPlatform(code) ? PR_PLATFORM_RULES[code].label : code;
}
