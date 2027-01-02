import type { Metadata } from 'next';
import FishIndexAbout, { FishIndexFirstSection, FishIndexIntro, FishIndexSources, FishKingSalmonNote } from '@/components/fish/FishIndexAbout';
import { FishToday } from '@/components/fish/FishToday';
import { FishSpeciesNav } from '@/components/fish/FishSpeciesNav';
import { FishFactChips } from '@/components/fish/FishFactChips';
import { FishFormats } from '@/components/fish/FishFormats';
import { FishChips } from '@/components/fish/FishChips';
import { FishRiverStrip } from '@/components/fish/FishRiverStrip';
import { FishSpeciesRows } from '@/components/fish/FishSpeciesRows';
import { FishCalendarTable } from '@/components/fish/FishCalendarTable';
import { FishMonths } from '@/components/fish/FishMonths';
import { FishPutevka } from '@/components/fish/FishPutevka';
import { pageContainer } from '@/lib/layout/page-width';
import Link from 'next/link';
import { Header } from '@/components/layout/Header';
import { MaxPromoCard } from '@/components/shared/MaxPromoCard';
import { FISH_SPECIES } from '@/lib/fish-species';
import { topicOgImage, topicOgImages } from '@/lib/seo/og-image';
import { FishingToursBlock } from '@/components/fish/FishingToursBlock';
import { getFishingTours } from '@/lib/fish/fishing-tours';
import { kamchatkaDate } from '@/lib/analytics/kamchatka-day';
import './fish-topic.css';
import { BreadcrumbJsonLd, JsonLd } from '@/components/seo/JsonLd';
import {
  FISH_PAGE_TITLE,
  fishArticleJsonLd,
  fishMetaDescription,
  fishToursJsonLd,
} from '@/lib/seo/fish-page';

// Рендер на запросе, как у /fish/[id]: туры читаются из базы.
export const dynamic = 'force-dynamic';

const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://vedarai.ru';

export async function generateMetadata(): Promise<Metadata> {
  const tours = await getFishingTours(100);
  const description = fishMetaDescription(tours);
  return {
    title: FISH_PAGE_TITLE,
    description,
    keywords: [
      'рыбалка на Камчатке', 'рыбы Камчатки', 'лосось Камчатка', 'чавыча', 'нерка', 'кижуч', 'горбуша',
      'путёвка на рыбалку', 'камчатский краб', 'палтус', 'рыболовные туры',
    ],
    alternates: { canonical: 'https://vedarai.ru/fish' },
    openGraph: {
      images: topicOgImages('fish'),
      title: FISH_PAGE_TITLE,
      description,
      url: 'https://vedarai.ru/fish',
      siteName: 'Ведар',
      locale: 'ru_RU',
      type: 'article',
    },
    twitter: {
      card: 'summary_large_image',
      title: FISH_PAGE_TITLE,
      description,
      images: topicOgImages('fish').map((i) => i.url),
    },
  };
}

// Метаданные в <head> (seomator 20.11): справочник читает туры из базы и
// отдаёт динамическую дату проверки, сводку туров и два ItemList JSON-LD.
export default async function FishIndexPage() {
  const tours = await getFishingTours(100);
  const railTours = tours.slice(0, 6);
  const today = kamchatkaDate(new Date());
  const toursLd = fishToursJsonLd(tours, SITE);

  return (
    <>
      <Header />
      <JsonLd data={fishArticleJsonLd(SITE, today, topicOgImage('fish').url)} />
      {/* Список видов (Сыщик 21.11, §4.2): короткие имена, как на карточках. */}
      <JsonLd data={{
        '@context': 'https://schema.org',
        '@type': 'ItemList',
        '@id': 'https://vedarai.ru/fish#list',
        name: 'Рыбы Камчатки',
        url: 'https://vedarai.ru/fish',
        numberOfItems: FISH_SPECIES.length,
        itemListElement: FISH_SPECIES.map((f, i) => ({ '@type': 'ListItem', position: i + 1, name: f.name, url: `https://vedarai.ru/fish/${f.id}` })),
      }} />
      {toursLd && <JsonLd data={toursLd} />}
      {/* Хлебные крошки (seomator 20.11: у места, маршрута и тура были, у /fish нет). */}
      <BreadcrumbJsonLd items={[
        { name: 'Главная', url: 'https://vedarai.ru' },
        { name: 'Рыбалка на Камчатке', url: 'https://vedarai.ru/fish' },
      ]} />
      {/* Витрина (lib/layout/page-width, 14.11): до этого у страницы не было ни
          ширины, ни полей — сетка видов шла от края до края окна. */}
      <main className="ds-page pb-16">
        <div className={`${pageContainer('showcase')} pt-6`}>

        <div className="fish-topic">
        <FishIndexIntro reviewedDate={today} />

        <FishToday />
        <FishSpeciesNav />
        <FishFactChips tours={tours} />
        <FishFormats />
        <FishMonths />
        <FishChips />
        <FishRiverStrip />

        <FishIndexFirstSection />
        <FishKingSalmonNote />
        <FishSpeciesRows />
        <FishPutevka />

        {tours.length > 0 ? (
          <div className="mt-12">
            <FishingToursBlock tours={railTours} variant="rail" />
            <div className="mt-4 flex flex-wrap gap-2" data-fish-tours-links="">
              <Link
                href="/hub/fishing"
                className="inline-flex items-center rounded-xl border border-[var(--border)] bg-[var(--bg-card)] px-3.5 py-2 text-sm font-medium text-[var(--text-primary)] hover:border-[var(--accent)] hover:text-[var(--accent)] transition-colors"
              >
                Фильтр по датам и ценам →
              </Link>
              <Link
                href="/rybalka-na-kamchatke-tury"
                className="inline-flex items-center rounded-xl border border-[var(--border)] bg-[var(--bg-card)] px-3.5 py-2 text-sm font-medium text-[var(--accent)] hover:border-[var(--text-primary)] transition-colors"
              >
                Подборка туров и цены →
              </Link>
            </div>
          </div>
        ) : (
        <div className="mt-12 text-center" id="tury">
          <Link
            href="/routes?activity_type=fishing"
            className="ds-btn ds-btn-primary px-8 py-3 text-base font-semibold"
          >
            Туры на рыбалку
          </Link>
        </div>
        )}

        {/* Таблица по видам — под турами (#4589): месяцы словами уже стоят наверху. */}
        <FishCalendarTable />

        <FishIndexAbout tours={tours} />

        <FishIndexSources />

        <MaxPromoCard section="fish" className="mt-10" />
        </div>
        </div>
      </main>
    </>
  );
}
