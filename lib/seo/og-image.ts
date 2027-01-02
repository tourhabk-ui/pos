/**
 * Картинка превью по умолчанию — для страниц, у которых своей нет.
 *
 * Next.js заменяет `openGraph` страницы ЦЕЛИКОМ, а не сливает с layout:
 * страница, объявившая свой `openGraph` без `images`, теряет картинку из
 * app/layout.tsx. Проверено сборкой 01.10: у /guides, /faq, /about в
 * пререндере нет og:image, у /tools (своего openGraph нет) — есть. Аудит
 * того же дня: 464 страницы из 897 без картинки превью — маршруты, статьи,
 * рыбы, справка, — и ссылка на них в мессенджере раскрывалась голым текстом.
 *
 * Своя картинка страницы (снимок места, фото маршрута) всегда первее этой.
 * Новый массив на каждый вызов: метаданные разных страниц не делят объект.
 *
 * Сторож: tests/unit/og-image-everywhere.test.ts.
 */
export interface OgImage {
  url: string;
  width: number;
  height: number;
  alt: string;
}

/**
 * Кадр 1200×630 (срез 02.10: квадрат 1024×1024 героя в сниппете мессенджеров
 * и соцсетей обрезался по бокам). Сделан из того же снимка героя:
 * `sharp(hero-light.jpeg).resize(1200, 630, { fit: 'cover' })`.
 */
export const DEFAULT_OG_IMAGE = '/images/og/vedar-1200x630.jpg';

export function defaultOgImages(): OgImage[] {
  return [
    {
      url: DEFAULT_OG_IMAGE,
      width: 1200,
      height: 630,
      alt: 'Ведар — Туры на Камчатку',
    },
  ];
}

/** Свои превью 1200×630. Общая картинка и defaultOgImages() не меняются. */
const SITE_OG = 'https://vedarai.ru';

const TOPIC_OG_SPECS = {
  fish: {
    url: '/images/og/fish-1200x630.jpg',
    alt: 'Река среди сопок, вдали вулканы. Фото: Камчатка Семейный Рафтинг',
  },
  zima: {
    url: '/images/og/zima-1200x630.jpg',
    alt: 'Два вулкана зимой, Авачинский перевал. Тур и фото: Лагуна Экспедиция',
  },
  routes: {
    url: '/images/og/routes-1200x630.jpg',
    alt: 'Восхождение на Авачинский вулкан. Фото: владелец платформы',
  },
  'goryachie-istochniki': {
    url: '/images/og/goryachie-istochniki-1200x630.jpg',
    alt: 'Карымшинские термальные источники. Тур и фото: Лагуна Экспедиция',
  },
  'ozera-kamchatki': {
    url: '/images/og/ozera-kamchatki-1200x630.jpg',
    alt: 'Курильское озеро. Фото: владелец платформы',
  },
  safety: {
    url: '/images/og/safety-1200x630.jpg',
    alt: 'Спокойная горная тропа, туристы вдали. Фото: Андрей Запорожец, тур «Вачкажец»',
  },
  map: {
    url: '/images/og/map-1200x630.jpg',
    alt: 'Панорама Вачкажеца. Фото: владелец платформы',
  },
  rasteniya: {
    url: '/images/og/rasteniya-1200x630.jpg',
    alt: 'Цветущие рододендроны у Вилючинского вулкана. Фото: Андрей Запорожец',
  },
  'derevya-kamchatki': {
    url: '/images/og/derevya-kamchatki-1200x630.jpg',
    alt: 'Осенний лес на фоне вулкана. Фото: Андрей Запорожец',
  },
  weather: {
    url: '/images/og/weather-1200x630.jpg',
    alt: 'Розовые облака на закате над горами. Фото: владелец платформы',
  },
} as const;

export type TopicOgKey = keyof typeof TOPIC_OG_SPECS;

const ARTICLE_OG_SLUGS = new Set<string>(['zima', 'goryachie-istochniki', 'rasteniya', 'derevya-kamchatki']);

/** Новый объект на каждый вызов: страницы не делят одну картинку. */
export function topicOgImage(key: TopicOgKey): OgImage {
  const spec = TOPIC_OG_SPECS[key];
  return {
    url: `${SITE_OG}${spec.url}`,
    width: 1200,
    height: 630,
    alt: spec.alt,
  };
}

export function topicOgImages(key: TopicOgKey): OgImage[] {
  return [topicOgImage(key)];
}

/** Своё превью статьи или null — тогда страница оставляет картинку по умолчанию. */
export function articleTopicOgImages(slug: string): OgImage[] | null {
  if (!ARTICLE_OG_SLUGS.has(slug)) return null;
  return topicOgImages(slug as TopicOgKey);
}

/** Картинка страницы в JSON-LD, тот же адрес, что og:image. */
export function topicPageJsonLd(key: TopicOgKey, page: { url: string; name: string }): Record<string, unknown> {
  const image = topicOgImage(key);
  return {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    url: page.url,
    name: page.name,
    image: {
      '@type': 'ImageObject',
      url: image.url,
      width: image.width,
      height: image.height,
      caption: image.alt,
    },
  };
}
