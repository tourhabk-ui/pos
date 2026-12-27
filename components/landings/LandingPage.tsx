/**
 * Страница посадочной целиком: шапка, главный кадр с H1 и хлебными крошками
 * (lib/landings/design, ТЗ Сыщика 21.11), тело (LandingContent).
 */
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { Header } from '@/components/layout/Header';
import { JsonLd } from '@/components/seo/JsonLd';
import { LandingContent } from '@/components/landings/LandingContent';
import type { LandingLiveData } from '@/lib/landings/live-data-note';
import { LandingHero } from '@/components/landings/LandingMedia';
import { landingDesign, landingOgImagePath } from '@/lib/landings/design';
import { landingBySlug, landingByPath, monthLinks, type Landing } from '@/lib/landings/landings';
import { loadToursFor, loadPublicTours, type LandingBlockTour } from '@/lib/landings/tours';
import { tourPath } from '@/lib/tours/tour-url';
import { landingWithLiveText } from '@/lib/landings/live-text';
import { landingWithAccessNow } from '@/lib/safety/access-now-load';
import { liveDataNote } from '@/lib/landings/live-data-note';
import { landingWithActiveTourLinks } from '@/lib/landings/inactive-tour-links';
import { brandedTitle } from '@/lib/seo/title-fit';
import { defaultOgImages } from '@/lib/seo/og-image';

const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://vedarai.ru';

/**
 * Картинка превью: свой кадр 1200×630 (`design.og`), иначе главный кадр
 * страницы (крупнейший готовый вариант); у страницы без кадра — общая картинка сайта.
 */
export function landingOgImages(landing: Landing): Array<{ url: string; width: number; height: number; alt: string }> {
  const d = landingDesign(landing.slug);
  if (d.og) return [{ url: `${SITE}${d.og.src}`, width: d.og.width, height: d.og.height, alt: d.og.alt }];
  const hero = d.hero ?? d.afterLeadPhoto ?? null;
  if (!hero) return defaultOgImages();
  const path = landingOgImagePath(hero);
  const w = /\.(\d+)\.webp$/.exec(path);
  const width = w ? Math.min(Number(w[1]), hero.width) : hero.width;
  const height = Math.round((width * hero.height) / hero.width);
  return [{ url: `${SITE}${path}`, width, height, alt: hero.alt }];
}

export function landingPageMetadata(landing: Landing): Metadata {
  const url = `${SITE}${landing.path}`;
  const images = landingOgImages(landing);
  return {
    title: brandedTitle(landing.title),
    description: landing.description,
    alternates: { canonical: url },
    openGraph: { title: landing.title, description: landing.description, url, type: 'article', images },
    twitter: { card: 'summary_large_image', title: landing.title, description: landing.description, images: images.map((i) => i.url) },
  };
}

export function landingBreadcrumbJsonLd(landing: Landing): Record<string, unknown> {
  const parent = landingDesign(landing.slug).breadcrumbParent;
  const items = parent
    ? [
      { '@type': 'ListItem', position: 1, name: 'Главная', item: SITE },
      { '@type': 'ListItem', position: 2, name: parent.name, item: `${SITE}${parent.path}` },
      { '@type': 'ListItem', position: 3, name: landing.h1, item: `${SITE}${landing.path}` },
    ]
    : [
      { '@type': 'ListItem', position: 1, name: 'Главная', item: SITE },
      { '@type': 'ListItem', position: 2, name: landing.h1, item: `${SITE}${landing.path}` },
    ];
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items,
  };
}

/**
 * ItemList подборки (спецификация разметки Сыщика §4.4–4.5, повторный аудит
 * 21.11): у страницы с блоком туров — те же туры и в том же порядке, что на
 * экране (из базы на запросе, без кэша); у хаба «Когда ехать» — двенадцать
 * месяцев. Пустой блок — узла нет: список без элементов не размечается.
 */
export function landingItemListJsonLd(landing: Landing, tours: LandingBlockTour[] | null): Record<string, unknown> | null {
  const withOffers = landingDesign(landing.slug).itemListOffers === true;
  const items: Array<{ name: string; url: string; tour?: LandingBlockTour }> =
    landing.slug === 'kogda-ehat-na-kamchatku'
      ? monthLinks().map((m) => ({ name: landingByPath(m.href)?.h1 ?? m.label, url: `${SITE}${m.href}` }))
      : landing.tours.kind !== 'none' && tours && tours.length > 0
        ? tours.map((t) => ({ name: t.title, url: `${SITE}${tourPath(t)}`, tour: t }))
        : [];
  if (items.length === 0) return null;
  return {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    '@id': `${SITE}${landing.path}#list`,
    name: landing.h1,
    numberOfItems: items.length,
    itemListElement: items.map((it, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: it.name,
      url: it.url,
      // Сезонные страницы (design.itemListOffers): тур с ценой из базы — как у QueryLanding.
      ...(withOffers && it.tour ? { item: tourTripJsonLd(it.tour, it.url) } : {}),
    })),
  };
}

/** TouristTrip с Offer: цена — `base_price` тура из базы; нет цены — без offers. */
export function tourTripJsonLd(t: LandingBlockTour, url: string): Record<string, unknown> {
  const price = Number(t.base_price);
  return {
    '@type': 'TouristTrip',
    name: t.title,
    url,
    provider: { '@type': 'Organization', name: t.operator_name },
    ...(Number.isFinite(price) && price > 0
      ? { offers: { '@type': 'Offer', price: String(price), priceCurrency: 'RUB', url } }
      : {}),
  };
}

export async function LandingPage({ slug, beforeLead, afterLead, middle, footer, liveModifiedAt, factsCheckedAt, liveData }: {
  slug: string;
  /** Свой блок сразу под строкой свежести, до «Коротко.». */
  beforeLead?: ReactNode;
  /** Свой блок сразу после «Коротко.», до блока туров (например, сетка параметров маршрута). */
  afterLead?: ReactNode;
  /** Свой блок на месте блока туров (у /kogda-ehat-na-kamchatku — «По месяцам»). */
  middle?: ReactNode;
  /** Блок под текстом (у хаба месяцев — навигация по месяцам). */
  footer?: ReactNode;
  /** Время свежего снимка живых данных — для dateModified в разметке. */
  liveModifiedAt?: string | null;
  /** День ручной сверки фактов, если он позже даты текста. */
  factsCheckedAt?: string | null;
  /** Подпись живых данных рядом с датой сверки. */
  liveData?: LandingLiveData | null;
}) {
  const base = landingBySlug(slug);
  // Живые числа текста (метки {{…}}, lib/landings/live-text) — из базы на запросе.
  // «Можно ли сейчас» (метки access_*) — из живой сводки, lib/safety/access-now.
  const [tours, live, access] = await Promise.all([loadToursFor(base), loadPublicTours(), landingWithAccessNow(base)]);
  const landing = landingWithActiveTourLinks(landingWithLiveText(access.landing, live), live);
  const itemList = landingItemListJsonLd(landing, tours);
  return (
    <>
      <JsonLd data={landingBreadcrumbJsonLd(landing)} />
      {itemList && <JsonLd data={itemList} />}
      <Header />
      <main className="ds-page">
        <LandingHero h1={landing.h1} photo={landingDesign(landing.slug).hero} short={landingDesign(landing.slug).shortPlainHero === true} parent={landingDesign(landing.slug).breadcrumbParent} />
        {/* Шаблон посадочных (владелец 25.12): на lg контейнер 1160 px — текст 768 px
            слева и липкое оглавление ~260 px справа (.landing-aside-layout в globals.css).
            Прямые вызовы LandingContent (каталог, места, планы, рыбалка) сюда не попадают. */}
        <div className="landing-aside-layout mx-auto w-full max-w-[1160px] px-4 sm:px-6 xl:px-8 py-6 space-y-6">
          <LandingContent landing={landing} tours={tours} beforeLead={beforeLead} afterLead={afterLead} middle={middle} showH1={false} kuzmich liveModifiedAt={liveModifiedAt ?? access.at} factsCheckedAt={factsCheckedAt} liveData={liveData ?? liveDataNote([{ name: 'сводка Ведара', at: access.at }])} />
          {footer}
        </div>
      </main>
    </>
  );
}
