/**
 * SG-123 (12.12): /kamchatka-v-fevrale — title/description с 2027 и стартом «Берингии-2027»,
 * блок туров сразу под «Коротко» и Offer в ItemList (тот же паттерн, что PR #4309),
 * новый вопрос FAQ о ценах; входящие ссылки с /heli-ski-kamchatka и
 * /gornolyzhnye-bazy-kamchatki; страница в /llms.txt.
 * Запрет Эскиза: в тексте, лиде и FAQ нет размера группы. H1 не меняется.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';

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

describe('/kamchatka-v-fevrale: сниппет и текст (SG-123)', () => {
  const l = landingBySlug('kamchatka-v-fevrale');
  it('title 58 знаков с « | Ведар», description 155 знаков; og/twitter те же; H1 прежний', () => {
    expect(l.title).toBe('Камчатка в феврале 2027: погода, туры и «Берингия»');
    const m = landingPageMetadata(l);
    expect(String(m.title)).toBe(brandedTitle(l.title));
    expect(`${String(m.title)} | Ведар`).toBe('Камчатка в феврале 2027: погода, туры и «Берингия» | Ведар');
    expect(`${String(m.title)} | Ведар`.length).toBe(58);
    expect(`${String(m.title)} | Ведар`.length).toBeLessThanOrEqual(TITLE_LIMIT);
    expect(l.description).toBe('Камчатка в феврале 2027: погода, снегоходы, вездеход, зимние туры на 4–7 дней и подлёдная рыбалка с ценами из каталога; старт «Берингии-2027» — 27 февраля.');
    expect(l.description.length).toBe(155);
    expect(m.openGraph?.description).toBe(l.description);
    expect(m.twitter?.description).toBe(l.description);
    expect(l.h1).toBe('Камчатка в феврале: погода, фрирайд и гонка «Берингия»');
  });

  it('«Коротко» и раздел о гонке называют старт «Берингии-2027» 27 февраля 2027 в Мильково с источниками', () => {
    expect(l.before).toContain('«Берингия-2027» — гонка на собачьих упряжках — стартует 27 февраля 2027 года в селе Мильково [19][20].');
    expect(l.before).not.toContain('В конце месяца стартует пролог');
    expect(l.before).toContain('**«Берингия-2027».**');
    expect(l.after).toContain('19. Orgeo, «Камчатская традиционная гонка на собачьих упряжках „Берингия-2027“»');
    expect(l.after).toContain('20. Федерация развития ездового спорта, «Берингия-2027» (09.11.2026): https://sleddog-russia.ru/?p=332');
  });

  it('FAQ: «Берингия-2027» и цены с разделением единиц; прежние вопросы на месте; один FAQPage', () => {
    const ld = landingJsonLd(l) as { '@graph': Array<Record<string, any>> };
    const faqs = ld['@graph'].filter((n) => n['@type'] === 'FAQPage');
    expect(faqs).toHaveLength(1);
    const faq = faqs[0]!.mainEntity as Array<{ name: string; acceptedAnswer: { text: string } }>;
    const names = faq.map((q) => q.name);
    expect(faq.find((q) => q.name === 'Когда проходит «Берингия»?')!.acceptedAnswer.text).toContain('стартует 27 февраля 2027 года в селе Мильково');
    const price = faq.find((q) => q.name === 'Сколько стоят туры в феврале?')!;
    expect(price.acceptedAnswer.text).toContain('6 туров стоят 15 000–90 000 ₽ за человека');
    expect(price.acceptedAnswer.text).toContain('2 зимние рыбалки — 18 000–22 000 ₽ за человека в день');
    expect(price.acceptedAnswer.text).toContain('итог и условия называет оператор');
    for (const q of ['Какая температура на Камчатке в феврале?', 'Можно ли покататься на хели-ски в феврале?', 'Что ловят на Камчатке в феврале?', 'Замерзает ли Авачинская бухта?']) {
      expect(names).toContain(q);
    }
  });

  it('запрет Эскиза: в тексте, лиде и FAQ нет размера группы', () => {
    const text = `${l.title}\n${l.description}\n${l.before}\n${l.after}`;
    expect(text).not.toMatch(/групп/i);
    expect(text).not.toMatch(/при группе|группа от|групп[аыеу]?\s+(от|до)\s*\d/i);
  });
});

describe('/kamchatka-v-fevrale: порядок блоков', () => {
  const l = landingBySlug('kamchatka-v-fevrale');
  const t8 = [1, 2, 3, 4, 5, 6, 7, 8].map((i) => tour({ id: String(i), slug: `feb-${i}`, title: `Февральский тур ${i}` }));
  const top = (h: string, needle: string) => h.indexOf(needle);

  it('блок туров — сразу под «Коротко», выше оглавления и первого раздела', () => {
    expect(landingDesign(l.slug).toursAfterLead).toBe(true);
    const { container } = render(<LandingContent landing={l} tours={t8} showH1={false} kuzmich />);
    const h = container.innerHTML;
    const lead = top(h, 'data-landing-lead');
    const tours = top(h, 'data-landing-tours');
    const toc = top(h, 'data-landing-toc');
    const firstH2 = top(h, 'id="kakaya-pogoda-na-kamchatke-v-fevrale"');
    expect(lead).toBeGreaterThan(-1);
    expect(firstH2).toBeGreaterThan(-1);
    expect(lead).toBeLessThan(tours);
    expect(tours).toBeLessThan(toc);
    expect(toc).toBeLessThan(firstH2);
    expect(h.slice(lead, tours)).not.toContain('<h2');
  });

  it('оглавление: первая ссылка — на #landing-tours; якоря ведут на существующие id; погода и Кузьмич на месте', () => {
    const { container } = render(<LandingContent landing={l} tours={t8} showH1={false} kuzmich />);
    const links = [...container.querySelectorAll('a.landing-toc-link')] as HTMLAnchorElement[];
    expect(links[0]!.getAttribute('href')).toBe('#landing-tours');
    for (const a of links) expect(container.querySelector(a.getAttribute('href')!), a.getAttribute('href')!).not.toBeNull();
    const h2 = [...container.querySelectorAll('h2')].map((e) => e.textContent ?? '');
    expect(h2.filter((t) => /погода/i.test(t))).toHaveLength(1);
    expect(h2.some((t) => /Что учесть при поездке/.test(t))).toBe(true);
    expect(h2.some((t) => /Частые вопросы/.test(t))).toBe(true);
    expect(container.querySelector('[data-landing-kuzmich]')).not.toBeNull();
    expect(container.querySelectorAll('[data-landing-lead]')).toHaveLength(1);
  });

  it('база не ответила — блок туров всё равно под «Коротко», страница целая', () => {
    const { container } = render(<LandingContent landing={l} tours={null} showH1={false} kuzmich />);
    const h = container.innerHTML;
    expect(top(h, 'data-landing-lead')).toBeLessThan(top(h, 'data-landing-tours'));
    expect(h).toContain('Туры сейчас не загрузились');
  });

  it('соседние месяцы без флага: порядок прежний', () => {
    for (const slug of ['kamchatka-v-yanvare', 'kamchatka-v-marte']) {
      const m = landingBySlug(slug);
      expect(landingDesign(m.slug).toursAfterLead).toBeUndefined();
      const { container } = render(<LandingContent landing={m} tours={t8} showH1={false} />);
      const h = container.innerHTML;
      expect(top(h, 'data-landing-lead')).toBeLessThan(top(h, 'data-landing-toc'));
      expect(top(h, 'data-landing-toc')).toBeLessThan(top(h, 'data-landing-tours'));
      cleanup();
    }
  });
});

describe('/kamchatka-v-fevrale: ItemList с ценами', () => {
  const l = landingBySlug('kamchatka-v-fevrale');
  it('TouristTrip + Offer из base_price тура; у тура без цены — без offers', () => {
    expect(landingDesign(l.slug).itemListOffers).toBe(true);
    const tours = [
      tour({ id: '1', slug: 'a', title: 'А', base_price: '15000', operator_name: 'Лагуна Экспедиция' }),
      tour({ id: '2', slug: 'b', title: 'Б', base_price: '18000', price_unit: 'per_person_day', operator_name: 'Камчатская рыбалка' }),
      tour({ id: '3', slug: 'c', title: 'В', base_price: null as unknown as string }),
    ];
    const ld = landingItemListJsonLd(l, tours) as any;
    expect(ld.numberOfItems).toBe(3);
    const [a, b, c] = ld.itemListElement;
    expect(a.item['@type']).toBe('TouristTrip');
    expect(a.item.offers).toMatchObject({ '@type': 'Offer', price: '15000', priceCurrency: 'RUB' });
    expect(b.item.offers.price).toBe('18000');
    expect(c.item.offers).toBeUndefined();
  });
  it('январь: ItemList прежний, без item', () => {
    const ld = landingItemListJsonLd(landingBySlug('kamchatka-v-yanvare'), [tour({ id: '1', slug: 'a', title: 'А' })]) as any;
    expect(ld.itemListElement[0].item).toBeUndefined();
  });
});

describe('входящие ссылки и /llms.txt (SG-123)', () => {
  it('«Куда дальше» на /heli-ski-kamchatka и /gornolyzhnye-bazy-kamchatki ведёт на /kamchatka-v-fevrale', () => {
    for (const slug of ['heli-ski-kamchatka', 'gornolyzhnye-bazy-kamchatki']) {
      const after = landingBySlug(slug).after;
      const kuda = after.slice(after.indexOf('## Куда дальше на Ведаре'), after.indexOf('## Источники'));
      expect(kuda).toContain('](/kamchatka-v-fevrale)');
    }
  });
  it('/llms.txt: «Коммерческие запросы» ведут на /kamchatka-v-fevrale', async () => {
    const res = await GET();
    const text = await res.text();
    const section = text.slice(text.indexOf('## Коммерческие запросы'), text.indexOf('## Основные страницы'));
    expect(section).toContain('](https://vedarai.ru/kamchatka-v-fevrale)');
  });
});
