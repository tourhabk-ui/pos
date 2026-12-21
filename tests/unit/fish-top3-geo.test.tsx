// @vitest-environment node
/**
 * Апгрейд /fish под топ-3 и GEO (19.12):
 * - title 2026–2027, динамический description с ценой из БД, динамический dateModified
 * - второй ItemList JSON-LD (TouristTrip + Offer)
 * - 4 факт-чипа, 8-строчная HTML-таблица с липкой 1-й колонкой, 2 CTA под #tury, 9 FAQ
 * - входящие ссылки на /fish с 6 профильных страниц и обновлённый анкор в platform-links.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  FISH_FAQ,
  FISH_PAGE_DESCRIPTION,
  FISH_PAGE_TITLE,
  buildFishFaq,
  fishArticleJsonLd,
  fishMetaDescription,
  fishToursJsonLd,
} from '@/lib/seo/fish-page';
import { FishFactChips } from '@/components/fish/FishFactChips';
import { FishCalendarTable } from '@/components/fish/FishCalendarTable';
import FishIndexAbout, { FishIndexIntro } from '@/components/fish/FishIndexAbout';
import { PLATFORM_LINKS } from '@/lib/navigation/platform-links';
import type { FishingTour } from '@/lib/fish/fishing-tours';

const SAMPLE_TOURS: FishingTour[] = [
  {
    id: 1,
    slug: 'zimnyaya-rybalka-yanvar-mart',
    title: 'Зимняя рыбалка: январь — март',
    base_price: 18000,
    duration_hours: 8,
    operator_name: 'Камчатская рыбалка',
    operator_slug: 'fishingkam',
    operator_public: true,
  },
  {
    id: 2,
    slug: 'mnogodnevnyj-letnij-tur-5-dnej',
    title: 'Многодневный летний тур (5 дней)',
    base_price: 140000,
    duration_hours: 120,
    operator_name: 'Камчатская рыбалка',
    operator_slug: 'fishingkam',
    operator_public: true,
  },
];

describe('/fish топ-3 и GEO: мета, JSON-LD, UX-блоки', () => {
  it('title 2026–2027 и утверждённый description /fish (21.12)', () => {
    expect(FISH_PAGE_TITLE).toBe('Рыба Камчатки и рыбалка 2026–2027: 15 видов, сезоны, путёвки');
    expect(fishMetaDescription([])).toBe(FISH_PAGE_DESCRIPTION);
    const dynamicDesc = fishMetaDescription(SAMPLE_TOURS);
    expect(dynamicDesc).toBe('Какая рыба водится на Камчатке (чавыча, нерка, кижуч, горбуша, кета, микижа, голец) и когда клюёт: 15 видов, календарь по месяцам, путёвки, реки и туры.');
    expect(dynamicDesc.length).toBeLessThanOrEqual(160);
  });

  it('fishArticleJsonLd использует динамическую дату dateModified, а fishToursJsonLd строит TouristTrip + Offer', () => {
    const articleLd = fishArticleJsonLd('https://vedarai.ru', '2026-12-19');
    expect(articleLd.dateModified).toBe('2026-12-19T00:00:00.000Z');

    expect(fishToursJsonLd([])).toBeNull();
    const toursLd = fishToursJsonLd(SAMPLE_TOURS, 'https://vedarai.ru') as {
      '@type': string;
      numberOfItems: number;
      itemListElement: Array<{ item: { '@type': string; offers: { price: number; priceCurrency: string } } }>;
    };
    expect(toursLd['@type']).toBe('ItemList');
    expect(toursLd.numberOfItems).toBe(2);
    expect(toursLd.itemListElement[0].item['@type']).toBe('TouristTrip');
    expect(toursLd.itemListElement[0].item.offers.price).toBe(18000);
    expect(toursLd.itemListElement[0].item.offers.priceCurrency).toBe('RUB');
  });

  it('4 факт-чипа под FishToday, динамическая цена в 4-й плитке и якорь #tury', () => {
    const html = renderToStaticMarkup(<FishFactChips tours={SAMPLE_TOURS} />);
    expect(html).toContain('data-fish-fact-chips');
    expect(html).toContain('Лососи:');
    expect(html).toContain('Подлёдный лов:');
    expect(html).toContain('Путёвка:');
    expect(html).toContain('href="#tury"');
    expect(html).toContain('2 программы от 18 000 ₽');
  });

  it('HTML-таблица календаря: 8 строк, sticky 1-я колонка, подсказка на мобильном и бейдж Красной книги', () => {
    const html = renderToStaticMarkup(<FishCalendarTable />);
    expect(html).toContain('<table');
    expect(html).toContain('Листайте таблицу влево →');
    expect(html).toContain('sticky left-0');
    expect(html).toContain('Красная книга');
    expect(html).toContain('bg-[#FBF3E0]');
    expect(html).toContain('text-[#6B4E0F]');
    const tbody = html.split('<tbody>')[1]?.split('</tbody>')[0] ?? '';
    expect(tbody.split('<tr').length - 1).toBe(8);
  });

  it('FAQ: 9 вопросов, динамический диапазон цен из БД и свежая дата проверки в FishIndexIntro', () => {
    expect(FISH_FAQ.length).toBe(9);
    const dynamicFaq = buildFishFaq(SAMPLE_TOURS);
    expect(dynamicFaq.length).toBe(9);
    const priceQ = dynamicFaq.find((q) => q.question.includes('Сколько стоит тур'));
    expect(priceQ?.answer).toContain('от 18 000 ₽ до 140 000 ₽');

    const introHtml = renderToStaticMarkup(<FishIndexIntro reviewedDate="2026-12-19" />);
    expect(introHtml).toContain('19 декабря 2026');
    expect(introHtml).toContain('dateTime="2026-12-19T00:00:00.000Z"');

    const aboutHtml = renderToStaticMarkup(<FishIndexAbout tours={SAMPLE_TOURS} />);
    expect(aboutHtml).toContain('Сколько стоит тур на рыбалку на Камчатке в 2026–2027?');
    expect(aboutHtml).toContain('Где купить путёвку на рыбалку на Камчатке онлайн?');
    expect(aboutHtml).toContain('от 18 000 ₽ до 140 000 ₽');
  });

  it('входящие ссылки на /fish в коде 6 целевых страниц и анкор в platform-links', () => {
    const fishNav = PLATFORM_LINKS.find((l) => l.href === '/fish');
    expect(fishNav?.label).toBe('Рыбалка на Камчатке');

    expect(readFileSync('app/places/[id]/page.tsx', 'utf8')).toContain("canonicalId === 'reka-kamchatka-rybalka'");
    expect(readFileSync('app/plans/[slug]/page.tsx', 'utf8')).toContain("preset.slug === 'kamchatka-za-7-dney-rybalka'");
    expect(readFileSync('app/plans/[slug]/page.tsx', 'utf8')).toContain("preset.slug === 'kamchatka-za-5-dney-rybalka'");
    expect(readFileSync('app/operators/[slug]/page.tsx', 'utf8')).toContain("profile.slug === 'fishingkam'");
    expect(readFileSync('app/articles/[slug]/page.tsx', 'utf8')).toContain('/fish#koryushka-podledka');
    expect(readFileSync('components/tours/FishSeasonCalendar.tsx', 'utf8')).toContain('href="/fish"');
  });
});
