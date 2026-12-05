import type { Metadata } from 'next';
import FishIndexAbout, { FishIndexFirstSection, FishIndexIntro, FishIndexSources } from '@/components/fish/FishIndexAbout';
import { FishToday } from '@/components/fish/FishToday';
import { FishChips } from '@/components/fish/FishChips';
import { FishRiverStrip } from '@/components/fish/FishRiverStrip';
import { FishSpeciesRows } from '@/components/fish/FishSpeciesRows';
import { FishPutevka } from '@/components/fish/FishPutevka';
import { pageContainer } from '@/lib/layout/page-width';
import Link from 'next/link';
import { Header } from '@/components/layout/Header';
import { FISH_SPECIES } from '@/lib/fish-species';
import { defaultOgImages } from '@/lib/seo/og-image';
import { FishingToursBlock } from '@/components/fish/FishingToursBlock';
import { getFishingTours } from '@/lib/fish/fishing-tours';
import './fish-topic.css';
import { BreadcrumbJsonLd, JsonLd } from '@/components/seo/JsonLd';
import {
  FISH_PAGE_DESCRIPTION,
  FISH_PAGE_TITLE,
  fishArticleJsonLd,
} from '@/lib/seo/fish-page';

// Рендер на запросе, как у /fish/[id]: туры читаются из базы.
export const dynamic = 'force-dynamic';

const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://vedarai.ru';

export const metadata: Metadata = {
  // GSC 18.11–02.12: видовые запросы («рыба камчатки», «какая рыба водится на камчатке»)
  // дают больше показов, чем «рыбалка на Камчатке». H1 не меняется.
  title: FISH_PAGE_TITLE,
  description: FISH_PAGE_DESCRIPTION,
  keywords: [
    'рыбалка на Камчатке', 'рыбы Камчатки', 'лосось Камчатка', 'чавыча', 'нерка', 'кижуч', 'горбуша',
    'путёвка на рыбалку', 'камчатский краб', 'палтус', 'рыболовные туры',
  ],
  alternates: { canonical: 'https://vedarai.ru/fish' },
  openGraph: {
    images: defaultOgImages(),
    title: FISH_PAGE_TITLE,
    description: FISH_PAGE_DESCRIPTION,
    url: 'https://vedarai.ru/fish',
    siteName: 'Ведар',
    locale: 'ru_RU',
    type: 'article',
  },
  twitter: {
    card: 'summary_large_image',
    title: FISH_PAGE_TITLE,
    description: FISH_PAGE_DESCRIPTION,
  },
};

// Метаданные в <head> (seomator 20.11): справочник был целиком синхронным, и
// Next 15.5 отдавал людям и обходчикам вне htmlLimitedBots оболочку страницы
// раньше метаданных — title, canonical и 29 meta уходили в <body>. У страниц с
// запросом в базу (/fish/[id], /faq) метаданные успевают в <head>. Теперь и
// индекс читает туры на рыбалку, как карточка вида, и показывает их блоком.
export default async function FishIndexPage() {
  const tours = await getFishingTours();
  return (
    <>
      <Header />
      <JsonLd data={fishArticleJsonLd(SITE)} />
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
        <FishIndexIntro />

        <FishToday />
        <FishChips />
        <FishRiverStrip />

        <FishIndexFirstSection />
        <FishSpeciesRows />
        <FishPutevka />

        {tours.length > 0 ? (
          <div className="mt-12">
            <FishingToursBlock tours={tours} variant="rail" />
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

        <FishIndexAbout />

        <FishIndexSources />
        </div>
        </div>
      </main>
    </>
  );
}
