/**
 * JSON-LD для страниц туров. Раньше отдавался только `TouristTrip` — семантически
 * верно, но Google рисует rich-сниппет (звёзды рейтинга + цена) для типа
 * `Product`, а `TouristTrip` в список eligible-типов не входит. Поэтому отдаём
 * `@graph` с ДВУМЯ узлами: `Product` (под сниппет Google — бронируемый тур =
 * продукт) + `TouristTrip` (точная туристическая семантика). Общий билдер, чтобы
 * страницы /catalog/tours/[id] и /marketplace/tours/[id] не расходились.
 */

import { stripHtmlTags } from '@/lib/text/strip-html';
import { metaDescription } from '@/lib/seo/meta-description';
import type { OfferAvailability } from '@/lib/tours/open-dates';
import { seasonAhead, seasonDates } from '@/lib/tours/season';
import { kamchatkaToday } from '@/lib/planner/calendar-days';
import { PRICE_UNIT_LABELS } from '@/lib/tours/labels';

export interface TourSeoInput {
  id: string | number;
  title: string;
  description?: string | null;
  /** Короткое описание тура — текст под H1 на карточке. Запас для description в JSON-LD, если полного нет. */
  short_description?: string | null;
  base_price: string | number;
  /**
   * За что цена (`operator_tours.price_unit`): за человека, за группу, за
   * человека в день. Идёт в Offer.priceSpecification.unitText — иначе цена
   * рыбалки «за группу» читалась бы в выдаче ценой с человека. Не записано —
   * единицы в разметке нет, и она не выдумывается.
   */
  price_unit?: string | null;
  rating?: string | number | null;
  review_count?: number | null;
  operator_name: string;
  activity_type?: string | null;
  tour_image?: string | null;
  photos?: string[] | null;
  duration_hours?: string | number | null;
  multi_day_count?: number | null;
  location_name?: string | null;
  latitude?: string | number | null;
  longitude?: string | number | null;
  /**
   * Сезон для Offer.availabilityStarts/Ends. В БД `operator_tours.season_start`
   * — ДАТА (`2027-07-19`); node-postgres отдаёт её объектом `Date`. Разбор —
   * `seasonDates()` (lib/tours/season): даты идут в разметку как есть, номер
   * месяца без года и битое значение сезона не дают, страница не падает.
   */
  season_start?: string | number | Date | null;
  season_end?: string | number | Date | null;
  /** Что входит в тур — для amenityFeature (ответы Алисы «что входит»). */
  included?: string[] | null;
  /**
   * Программа тура (operator_tours.program, JSONB [{title,text}], §11) —
   * источник itinerary: AI-ответы пересказывают именно последовательность
   * этапов. Выдуманных этапов-заглушек не строим: нет программы — нет
   * itinerary.
   */
  program?: unknown;
  /** Точка сбора (operator_tours.meeting_point) — первая позиция itinerary. */
  meeting_point?: string | null;
  /** Сложность тура — гейт для тега «Семья» в touristType (hard — не семейный). */
  difficulty?: string | null;
  /** Адрес страницы оператора и открыта ли она — см. operatorOrganization. */
  operator_slug?: string | null;
  operator_public?: boolean | null;
}

export interface TourReviewSeoInput {
  author_name: string;
  author_city?: string | null;
  rating: number;
  comment?: string | null;
  trip_date?: string | Date | null;
}

export interface TourSeoOpts {
  /** Канонический URL страницы тура (для @id, offers.url). */
  canonicalUrl: string;
  /** Базовый URL сайта (для provider.url). */
  siteUrl: string;
  /** Человекочитаемая метка активности (touristType/category). */
  activityLabel: string;
  /**
   * Offer.availability по датам тура (lib/tours/open-dates). `null` — дат не
   * записано или их не удалось сосчитать: тогда поля нет вовсе. Прежде здесь
   * стояло `InStock` всегда — и у тура, все даты которого разобраны.
   */
  availability: OfferAvailability | null;
  /** Сегодня по Камчатке (YYYY-MM-DD) — для сезона; по умолчанию текущий день. */
  today?: string;
}

/** @id организации оператора — один для карточки тура и страницы оператора. */
export function operatorOrgId(siteUrl: string, slug: string): string {
  return `${siteUrl}/operators/${slug}#organization`;
}

/**
 * Оператор тура в разметке (аудит vedarai.ru 01.10).
 *
 * Прежде provider был `TouristInformationCenter` с именем оператора и адресом
 * НАШЕГО сайта: поисковик связывал тур не с тем, кто его проводит, а с
 * витриной. Теперь это организация оператора: открыта его страница — с её
 * адресом и `@id`, который та же страница объявляет у себя; не открыта —
 * только имя, без чужого адреса.
 */
export function operatorOrganization(
  siteUrl: string,
  tour: Pick<TourSeoInput, 'operator_name' | 'operator_slug' | 'operator_public'>,
): Record<string, unknown> {
  if (tour.operator_slug && tour.operator_public) {
    const url = `${siteUrl}/operators/${tour.operator_slug}`;
    return { '@type': 'Organization', '@id': operatorOrgId(siteUrl, tour.operator_slug), name: tour.operator_name, url };
  }
  return { '@type': 'Organization', name: tour.operator_name };
}

function isoDate(d: string | Date): string {
  if (typeof d === 'string') return d.slice(0, 10);
  return d.toISOString().slice(0, 10);
}

/**
 * touristType — теги аудитории и формата, НЕ локация (SEO-аудит 08.08:
 * «Река Быстрая» — это location, AI-модели читают touristType как теги
 * аудитории). Маппинг детерминированный, по типу активности; ярлык «Семья»
 * дополнительно гейтится сложностью: категорийный сплав (difficulty=hard)
 * семейным не объявляем — это было бы утверждение, которого нет в данных.
 */
export function buildTouristType(
  activityLabel: string,
  activityType?: string | null,
  difficulty?: string | null,
): string[] {
  const tags = new Set<string>();
  if (activityLabel) tags.add(activityLabel);

  const t = (activityType || activityLabel || '').toLowerCase();
  const familyOk = difficulty !== 'hard';
  if (/сплав|rafting|рафт/.test(t)) {
    if (familyOk) tags.add('Семья');
    // Камчатская реальность: сплав по Быстрой — это и рыбалка по пути.
    tags.add('Рыбалка');
  } else if (/вулкан|восхожд|trek|трек|volcano/.test(t)) {
    tags.add('Активный отдых');
  } else if (/рыбал|fishing/.test(t)) {
    tags.add('Рыбалка');
  } else if (/терм|источник|купан|hot_spring|thermal/.test(t)) {
    if (familyOk) tags.add('Семья');
    tags.add('Релакс');
  }

  return Array.from(tags).slice(0, 4);
}

/**
 * Itinerary тура из РЕАЛЬНЫХ данных: точка сбора + этапы программы
 * (operator_tours.program). AI-ответы пересказывают именно последовательность
 * этапов, поэтому это одно из самых сильных полей TouristTrip — но выдуманных
 * заглушек («сбор группы и выезд») здесь сознательно нет: нет программы —
 * нет itinerary, схема описывает действительность.
 */
function buildItinerary(tour: TourSeoInput): Record<string, unknown> {
  const steps: Array<{ name: string; description?: string }> = [];

  if (tour.meeting_point) {
    const mp = stripHtmlTags(String(tour.meeting_point)).slice(0, 120).trim();
    if (mp) steps.push({ name: 'Место сбора', description: mp });
  }

  if (Array.isArray(tour.program)) {
    for (const raw of tour.program.slice(0, 12)) {
      if (!raw || typeof raw !== 'object') continue;
      const p = raw as { title?: unknown; text?: unknown };
      const title = typeof p.title === 'string' ? stripHtmlTags(p.title).slice(0, 120).trim() : '';
      const text = typeof p.text === 'string' ? stripHtmlTags(p.text).slice(0, 200).trim() : '';
      if (!title && !text) continue;
      steps.push({ name: title || text.slice(0, 80), ...(title && text ? { description: text } : {}) });
    }
  }

  if (steps.length === 0) return {};

  // Geo на ключевых точках (старт / середина / финиш) — координаты САМОГО
  // тура: весь тур идёт в одном районе, это реальность, а не выдумка
  // по-этапных координат. Сущность с geo — сильный сигнал места для AI-ответов.
  const hasGeo = tour.latitude != null && tour.longitude != null;
  const geo = hasGeo
    ? { '@type': 'GeoCoordinates', latitude: Number(tour.latitude), longitude: Number(tour.longitude) }
    : null;
  const geoPositions = new Set<number>();
  if (geo) {
    geoPositions.add(0);
    if (steps.length > 1) geoPositions.add(steps.length - 1);
    if (steps.length >= 4) geoPositions.add(Math.floor(steps.length / 2));
  }

  return {
    itinerary: {
      '@type': 'ItemList',
      numberOfItems: steps.length,
      itemListElement: steps.map((s, i) => ({
        '@type': 'ListItem',
        position: i + 1,
        name: s.name,
        item: {
          '@type': i === 0 && tour.meeting_point ? 'Place' : 'TouristAttraction',
          name: s.name,
          ...(s.description ? { description: s.description } : {}),
          ...(geo && geoPositions.has(i) ? { geo } : {}),
        },
      })),
    },
  };
}

/**
 * description для Product и TouristTrip (GSC «Merchant listings», нет поля
 * description, WNC-10030322).
 *
 * Есть полное описание — как прежде: чистый текст, обрезанный по лимиту.
 * Полного нет — короткое описание того же тура, которое карточка показывает
 * под H1. Только текст тура: если пусты оба поля, description не пишется и
 * ничего не сочиняется. Цены по датам, наличие, места и размер группы сюда
 * не добавляются.
 */
function tourSchemaDescription(tour: TourSeoInput, max: number): string | undefined {
  const full = tour.description ? stripHtmlTags(tour.description).slice(0, max) : '';
  if (full) return full;
  const short = stripHtmlTags(tour.short_description ?? '');
  if (!short) return undefined;
  return short.length <= max ? short : metaDescription(short, max) || undefined;
}

export function buildTourStructuredData(
  tour: TourSeoInput,
  reviews: TourReviewSeoInput[],
  opts: TourSeoOpts,
): Record<string, unknown> {
  const { canonicalUrl, siteUrl, activityLabel, availability } = opts;
  const price = parseFloat(String(tour.base_price));
  // Абсолютные URL картинок — требование Google для rich results: проверка
  // прода 08.08 показала относительные пути («/images/...») в @graph, из-за
  // которых звёзды и цена в выдаче могут не появиться.
  const toAbsolute = (u: string) =>
    u.startsWith('http') ? u : `${siteUrl}${u.startsWith('/') ? '' : '/'}${u}`;
  const images = (tour.tour_image
    ? [tour.tour_image, ...(tour.photos ?? [])]
    : (tour.photos ?? []))
    .filter(Boolean)
    .map(toAbsolute);
  const hasRating = tour.rating != null && Number(tour.rating) > 0;

  const aggregateRating = hasRating
    ? {
        '@type': 'AggregateRating',
        ratingValue: Number(tour.rating),
        reviewCount: tour.review_count ?? 0,
        bestRating: 5,
        worstRating: 1,
      }
    : undefined;

  const operator = operatorOrganization(siteUrl, tour);
  // Сезон — настоящими датами из базы (lib/tours/season, 08.11). Прежде здесь
  // стояли текущий год и дни 1 и 28: сезон 19.07–29.09.2027 уходил в разметку
  // как 01.07–28.09.2026 — для поисковика предложение уже кончилось. Сезон
  // прошёл — дат в разметке нет: прошедшие объявлять незачем, будущих мы не
  // знаем.
  const season = seasonDates(tour.season_start, tour.season_end);
  const today = opts.today ?? kamchatkaToday();
  // Только известная единица: чужая строка из базы подписью не становится.
  const unitText = tour.price_unit && Object.prototype.hasOwnProperty.call(PRICE_UNIT_LABELS, tour.price_unit)
    ? PRICE_UNIT_LABELS[tour.price_unit]
    : undefined;
  const offer = {
    '@type': 'Offer',
    price,
    priceCurrency: 'RUB',
    ...(unitText
      ? { priceSpecification: { '@type': 'UnitPriceSpecification', price, priceCurrency: 'RUB', unitText } }
      : {}),
    ...(availability ? { availability } : {}),
    url: canonicalUrl,
    seller: operator,
    ...(season && seasonAhead(season, today)
      ? { availabilityStarts: season.start, availabilityEnds: season.end }
      : {}),
  };

  const reviewNodes = reviews.slice(0, 5).map((r) => ({
    '@type': 'Review',
    author: {
      '@type': 'Person',
      name: r.author_name,
      ...(r.author_city
        ? { address: { '@type': 'PostalAddress', addressLocality: r.author_city } }
        : {}),
    },
    ...(r.comment ? { reviewBody: r.comment } : {}),
    reviewRating: { '@type': 'Rating', ratingValue: r.rating, bestRating: 5, worstRating: 1 },
    ...(r.trip_date ? { datePublished: isoDate(r.trip_date) } : {}),
  }));

  const productDescription = tourSchemaDescription(tour, 400);
  const tripDescription = tourSchemaDescription(tour, 500);

  // Product — тип, под который Google реально показывает звёзды+цену в выдаче.
  const product: Record<string, unknown> = {
    '@type': 'Product',
    '@id': `${canonicalUrl}#product`,
    // Адрес страницы — тот же канонический URL, что в @id и offers.url.
    url: canonicalUrl,
    name: tour.title,
    ...(productDescription ? { description: productDescription } : {}),
    ...(images.length ? { image: images } : {}),
    brand: { '@type': 'Organization', name: tour.operator_name },
    ...(activityLabel ? { category: activityLabel } : {}),
    offers: offer,
    ...(aggregateRating ? { aggregateRating } : {}),
    ...(reviewNodes.length ? { review: reviewNodes } : {}),
  };

  // TouristTrip — точная туристическая семантика (сохраняем как было).
  const touristTrip: Record<string, unknown> = {
    '@type': 'TouristTrip',
    '@id': `${canonicalUrl}#trip`,
    url: canonicalUrl,
    name: tour.title,
    // Чистый текст до 500 символов: сырой HTML в разметке — мусор для
    // поисковиков, а сверхдлинное описание модели всё равно режут.
    ...(tripDescription ? { description: tripDescription } : {}),
    inLanguage: 'ru',
    // touristType — теги аудитории/формата (buildTouristType); локация здесь
    // не живёт — её место в location/keywords (SEO-аудит 08.08).
    ...(activityLabel
      ? { touristType: buildTouristType(activityLabel, tour.activity_type, tour.difficulty) }
      : {}),
    keywords: [tour.title, activityLabel, tour.location_name ?? 'Камчатка', 'туры Камчатка', 'Камчатский край']
      .filter(Boolean)
      .join(', '),
    // Speakable — для голосовых ответов Алисы AI
    speakable: {
      '@type': 'SpeakableSpecification',
      cssSelector: ['h1', '.tour-description', 'article p:first-of-type', '[data-speakable]'],
    },
    ...(images.length ? { image: images } : {}),
    ...(tour.multi_day_count
      ? { duration: `P${tour.multi_day_count}D` }
      : tour.duration_hours
        ? { duration: `PT${Math.round(Number(tour.duration_hours))}H` }
        : {}),
    provider: operator,
    offers: offer,
    ...(aggregateRating ? { aggregateRating } : {}),
    location: {
      '@type': 'Place',
      name: tour.location_name ?? 'Камчатка',
      address: {
        '@type': 'PostalAddress',
        addressLocality: tour.location_name ?? 'Камчатка',
        addressRegion: 'Камчатский край',
        addressCountry: 'RU',
      },
      ...(tour.latitude && tour.longitude
        ? {
            geo: { '@type': 'GeoCoordinates', latitude: Number(tour.latitude), longitude: Number(tour.longitude) },
            hasMap: `https://maps.yandex.ru/?ll=${tour.longitude},${tour.latitude}&z=12`,
          }
        : {}),
    },
    ...(Array.isArray(tour.included) && tour.included.length > 0
      ? {
          amenityFeature: tour.included.map((item) => ({
            '@type': 'LocationFeatureSpecification',
            name: item,
            value: true,
          })),
        }
      : {}),
    ...buildItinerary(tour),
  };

  // BreadcrumbList — хлебные крошки в выдаче (Главная → Туры → активность → тур).
  const hasActivity = Boolean(activityLabel && tour.activity_type);
  const breadcrumb = {
    '@type': 'BreadcrumbList',
    '@id': `${canonicalUrl}#breadcrumb`,
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Главная', item: siteUrl },
      { '@type': 'ListItem', position: 2, name: 'Туры', item: `${siteUrl}/catalog` },
      ...(hasActivity
        ? [{ '@type': 'ListItem', position: 3, name: activityLabel, item: `${siteUrl}/catalog?activity_type=${tour.activity_type}` }]
        : []),
      { '@type': 'ListItem', position: hasActivity ? 4 : 3, name: tour.title, item: canonicalUrl },
    ],
  };

  return { '@context': 'https://schema.org', '@graph': [product, touristTrip, breadcrumb] };
}
