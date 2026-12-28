/**
 * SG-129 (12.12): /morskie-progulki-kamchatka — title/description с 2027 и ценами,
 * блок туров сразу под «Коротко» и Offer в ItemList (тот же паттерн, что PR #4309 / #4313),
 * новый вопрос FAQ о ценах; правка Эскиза в таблице («в лодке до 10 человек» → «морской катер»);
 * входящие ссылки с 6 страниц; страница в /llms.txt.
 * В новом тексте и FAQ нет размера группы. H1 не меняется. Кузьмич на месте.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { landingBySlug } from '@/lib/landings/landings';
import { landingDesign } from '@/lib/landings/design';
import { LandingContent, landingJsonLd } from '@/components/landings/LandingContent';
import { landingItemListJsonLd, landingPageMetadata } from '@/components/landings/LandingPage';
import type { LandingBlockTour } from '@/lib/landings/tours';
import { TITLE_LIMIT, brandedTitle } from '@/lib/seo/title-fit';
import { GET } from '@/app/llms-full.txt/route';

afterEach(cleanup);

const tour = (o: Partial<LandingBlockTour>): LandingBlockTour => ({
  id: '1', slug: 'tur', title: 'Тур', base_price: '10000', price_unit: 'per_person', duration_hours: '8',
  operator_name: 'Оператор', operator_slug: null, operator_public: null,
  season_start: null, season_end: null, next_open_date: null, any_day_open: null, ...o,
});

const PRICE_Q = 'Сколько стоит морская прогулка на Камчатке?';
const PRICE_A = 'В блоке «Туры на Ведаре» две однодневные прогулки в бухту Русскую — 19 000–20 000 ₽ за человека у местных операторов в каталоге Ведара. Дату и итог подтверждает оператор.';

describe('/morskie-progulki-kamchatka: сниппет и текст (SG-129)', () => {
  const l = landingBySlug('morskie-progulki-kamchatka');

  it('title 62 знака с « | Ведар», description 145 знаков; og/twitter те же; H1 прежний', () => {
    expect(l.title).toBe('Морские прогулки на Камчатке 2027: киты, косатки, цены');
    const m = landingPageMetadata(l);
    expect(String(m.title)).toBe(brandedTitle(l.title));
    expect(String(m.title) + ' | Ведар').toBe('Морские прогулки на Камчатке 2027: киты, косатки, цены | Ведар');
    expect((String(m.title) + ' | Ведар').length).toBe(62);
    expect((String(m.title) + ' | Ведар').length).toBeLessThanOrEqual(TITLE_LIMIT);
    expect(l.description).toBe('Морские прогулки на Камчатке 2027: бухта Русская — 19 000–20 000 ₽ за человека, киты и косатки с июля по сентябрь, Три Брата, Старичков и сивучи.');
    expect(l.description.length).toBe(145);
    expect(l.description).not.toContain('туры с датами');
    expect(m.openGraph?.description).toBe(l.description);
    expect(m.twitter?.description).toBe(l.description);
    expect(l.h1).toBe('Морские прогулки на Камчатке: где увидеть китов, косаток и сивучей');
  });

  it('правка Эскиза: в таблице «морской катер» вместо «в лодке до 10 человек»; Командоры не тронуты', () => {
    expect(l.before).not.toContain('в лодке до 10 человек');
    expect(l.before).toContain('| ежедневно {{tour_season:zaporozhets-bukhta-russkaya}}; морской катер; выход с 7:00 до 9:00 от морвокзала |');
    expect(l.before).toContain('4 человека экипажа и 8 пассажиров');
  });

  it('FAQ: новый вопрос о цене; прежние вопросы на месте; ровно один FAQPage; без размера группы', () => {
    const ld = landingJsonLd(l) as { '@graph': Array<Record<string, any>> };
    const faqs = ld['@graph'].filter((n) => n['@type'] === 'FAQPage');
    expect(faqs).toHaveLength(1);
    const faq = faqs[0]!.mainEntity as Array<{ name: string; acceptedAnswer: { text: string } }>;
    expect(faq).toHaveLength(6);
    const price = faq.find((q) => q.name === PRICE_Q)!;
    expect(price).toBeDefined();
    expect(price.acceptedAnswer.text).toBe(PRICE_A);
    const names = faq.map((q) => q.name);
    for (const q of ['Где на Камчатке увидеть косаток?', 'Сколько длится морская прогулка?', 'Подходит ли морская прогулка детям?', 'Нужен ли пропуск на Командоры?', 'Где увидеть сивучей?']) {
      expect(names).toContain(q);
    }
    for (const q of faq) {
      // «за человека» — единица цены, не размер группы.
      expect(q.name + ' ' + q.acceptedAnswer.text).not.toMatch(/групп|\d+\s*(человек|пассажир|мест)|в лодке|экипаж/i);
    }
    expect(l.after).toContain('**' + PRICE_Q + '**\n' + PRICE_A);
  });
});

describe('/morskie-progulki-kamchatka: порядок блоков', () => {
  const l = landingBySlug('morskie-progulki-kamchatka');
  const t2 = [
    tour({ id: '1', slug: 'mestechko-buhta-russkaya', title: 'Бухта Русская (морская прогулка)', base_price: '20000', operator_name: 'Местечко Камчатка' }),
    tour({ id: '2', slug: 'zaporozhets-bukhta-russkaya', title: 'Морская прогулка в бухту Русскую', base_price: '19000', operator_name: 'Андрей Запорожец' }),
  ];
  const top = (h: string, needle: string) => h.indexOf(needle);

  it('блок туров — сразу под «Коротко», выше оглавления и первого раздела', () => {
    expect(landingDesign(l.slug).toursAfterLead).toBe(true);
    const { container } = render(<LandingContent landing={l} tours={t2} showH1 kuzmich />);
    const h = container.innerHTML;
    const h1 = top(h, '<h1');
    const lead = top(h, 'data-landing-lead');
    const tours = top(h, 'data-landing-tours');
    const toc = top(h, 'data-landing-toc');
    const firstH2 = top(h, 'id="otkuda-nachinayutsya-morskie-progulki-na-kamchatke"');
    expect(h1).toBeGreaterThan(-1);
    expect(lead).toBeGreaterThan(-1);
    expect(firstH2).toBeGreaterThan(-1);
    expect(h1).toBeLessThan(lead);
    expect(lead).toBeLessThan(tours);
    expect(tours).toBeLessThan(toc);
    expect(toc).toBeLessThan(firstH2);
    expect(h.slice(lead, tours)).not.toContain('<h2');
    expect(container.querySelectorAll('h1')).toHaveLength(1);
  });

  it('оглавление: первая ссылка — на #landing-tours; якоря ведут на существующие id; погода и Кузьмич на месте', () => {
    const { container } = render(<LandingContent landing={l} tours={t2} showH1 kuzmich />);
    const links = [...container.querySelectorAll('a.landing-toc-link')] as HTMLAnchorElement[];
    expect(links[0]!.getAttribute('href')).toBe('#landing-tours');
    for (const a of links) expect(container.querySelector(a.getAttribute('href')!), a.getAttribute('href')!).not.toBeNull();
    expect(container.querySelector('[data-landing-kuzmich]')).not.toBeNull();
    expect(container.querySelectorAll('[data-landing-lead]')).toHaveLength(1);
    expect([...container.querySelectorAll('a')].some((a) => a.getAttribute('href') === '/weather')).toBe(true);
    expect(container.textContent).toContain(PRICE_Q);
  });

  it('база не ответила — блок туров всё равно под «Коротко», страница целая', () => {
    const { container } = render(<LandingContent landing={l} tours={null} showH1 kuzmich />);
    const h = container.innerHTML;
    expect(top(h, 'data-landing-lead')).toBeLessThan(top(h, 'data-landing-tours'));
    expect(h).toContain('Туры сейчас не загрузились');
    expect(container.querySelector('[data-landing-kuzmich]')).not.toBeNull();
  });
});

describe('/morskie-progulki-kamchatka: ItemList с ценами', () => {
  const l = landingBySlug('morskie-progulki-kamchatka');
  it('TouristTrip + Offer 19000 и 20000 RUB из base_price; у тура без цены — без offers', () => {
    expect(landingDesign(l.slug).itemListOffers).toBe(true);
    const tours = [
      tour({ id: '1', slug: 'mestechko-buhta-russkaya', title: 'Бухта Русская (морская прогулка)', base_price: '20000', operator_name: 'Местечко Камчатка' }),
      tour({ id: '2', slug: 'zaporozhets-bukhta-russkaya', title: 'Морская прогулка в бухту Русскую', base_price: '19000', operator_name: 'Андрей Запорожец' }),
      tour({ id: '3', slug: 'c', title: 'В', base_price: null as unknown as string }),
    ];
    const ld = landingItemListJsonLd(l, tours) as any;
    expect(ld.numberOfItems).toBe(3);
    const [a, b, c] = ld.itemListElement;
    expect(a.item['@type']).toBe('TouristTrip');
    expect(a.item.offers).toMatchObject({ '@type': 'Offer', price: '20000', priceCurrency: 'RUB' });
    expect(b.item.offers).toMatchObject({ '@type': 'Offer', price: '19000', priceCurrency: 'RUB' });
    expect(c.item.offers).toBeUndefined();
  });
});

describe('входящие ссылки и /llms.txt (SG-129)', () => {
  it('«Куда дальше» на 4 посадочных ведёт на /morskie-progulki-kamchatka', () => {
    for (const slug of ['kamchatka-v-avguste', 'kamchatka-v-iyule', 'kamchatka-v-iyune', 'petropavlovsk-za-den']) {
      const after = landingBySlug(slug).after;
      const kuda = after.slice(after.indexOf('## Куда дальше на Ведаре'), after.indexOf('## Источники'));
      expect(kuda, slug).toContain('- [Морские прогулки на Камчатке](/morskie-progulki-kamchatka)');
      expect(kuda.split('](/morskie-progulki-kamchatka)').length - 1, slug).toBe(1);
    }
  });

  it('миграция 1548 добавляет пункт в «Куда дальше» статей /articles/buhty и /articles/morskoj-mir-kamchatki', () => {
    const sql = readFileSync(resolve(__dirname, '../../migrations/1548_articles_sea_trips_link_sg129.sql'), 'utf8');
    expect(sql).toContain("WHERE slug = 'buhty'");
    expect(sql).toContain("WHERE slug = 'morskoj-mir-kamchatki'");
    expect(sql.split('[Морские прогулки на Камчатке](https://vedarai.ru/morskie-progulki-kamchatka)').length - 1).toBe(2);
    // Идемпотентность: повторный прогон не добавляет ссылку второй раз.
    expect(sql.split("NOT LIKE '%https://vedarai.ru/morskie-progulki-kamchatka%'").length - 1).toBe(2);
  });

  it('/llms.txt: «Коммерческие запросы» ведут на /morskie-progulki-kamchatka', async () => {
    const res = await GET();
    const text = await res.text();
    const section = text.slice(text.indexOf('## Коммерческие запросы'), text.indexOf('## Основные страницы'));
    expect(section).toContain('](https://vedarai.ru/morskie-progulki-kamchatka)');
  });
});
