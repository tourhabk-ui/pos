/**
 * Сезонные страницы 12.12 (Сыщик; видимая часть согласована с владельцем и Эскизом):
 * /novyj-god-na-kamchatke — цена в сниппете, блок туров сразу под «Коротко», Offer в ItemList,
 * новый вопрос FAQ; /snegohodnye-tury-kamchatka — вилка цен в title/description/первой
 * строке из туров страницы, честные ответы FAQ; обе — в /llms.txt.
 * Порядок блоков и страницы без флага design — без изменений.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';

import { landingBySlug } from '@/lib/landings/landings';
import { landingDesign } from '@/lib/landings/design';
import { LandingContent, landingJsonLd } from '@/components/landings/LandingContent';
import { landingItemListJsonLd, landingPageMetadata } from '@/components/landings/LandingPage';
import type { LandingBlockTour } from '@/lib/landings/tours';
import { QueryLandingView } from '@/components/seo/QueryLanding';
import { QUERY_LANDINGS, landingByKey } from '@/lib/seo/query-landings';
import { landingMetadata } from '@/lib/seo/query-landing-meta';
import { landingFaq } from '@/lib/seo/query-landing-faq';
import { landingLead, landingMetaDescription, landingSummary, landingTitle, landingJsonLd as queryJsonLd } from '@/lib/seo/query-landing-view';
import type { LandingTourRow } from '@/lib/seo/query-landings-data';
import { TITLE_LIMIT, brandedTitle } from '@/lib/seo/title-fit';

afterEach(cleanup);
const sp = (v: unknown): string => String(v).replace(/[\u00a0\u202f]/g, ' ');

const tour = (o: Partial<LandingBlockTour>): LandingBlockTour => ({
  id: '1', slug: 'tur', title: 'Тур', base_price: '10000', price_unit: 'per_person', duration_hours: '8',
  operator_name: 'Оператор', operator_slug: null, operator_public: null,
  season_start: null, season_end: null, next_open_date: null, any_day_open: null, ...o,
});

// ── /novyj-god-na-kamchatke ─────────────────────────────────────────────────
describe('/novyj-god-na-kamchatke: сниппет и текст', () => {
  const l = landingBySlug('novyj-god-na-kamchatke');
  it('title с ценой «от», description ≤ 158 с ценой и фактами; og/twitter те же', () => {
    expect(l.title).toBe('Новый год на Камчатке 2026/27: туры от 75 000 ₽, даты');
    const m = landingPageMetadata(l);
    // « | Ведар» дописывает шаблон корневого layout: в выдаче заголовок — 61 знак.
    expect(String(m.title)).toBe(brandedTitle(l.title));
    expect(`${String(m.title)} | Ведар`).toBe('Новый год на Камчатке 2026/27: туры от 75 000 ₽, даты | Ведар');
    expect(`${String(m.title)} | Ведар`.length).toBeLessThanOrEqual(TITLE_LIMIT);
    expect(l.description).toBe('Новый год на Камчатке 2026/27: 4 тура на 4–7 дней с жильём в Паратунке, 75 000–135 000 ₽ за человека. Каникулы с 31 декабря по 10 января, погода и что учесть.');
    expect(l.description.length).toBeLessThanOrEqual(158);
    expect(m.openGraph?.description).toBe(l.description);
    expect(m.twitter?.description).toBe(l.description);
    expect(l.h1).toBe('Новый год на Камчатке 2026/27: туры, даты и праздники');
    expect(l.date).toBe('2026-11-21');
  });
  it('«Коротко»: 4 тура, 4–7 дней, цены и даты каникул', () => {
    expect(l.before.startsWith('**Коротко.** На Ведаре 4 новогодних тура «Лагуна Экспедиции» на 4–7 дней с проживанием в Паратунке, 75 000–135 000 ₽ за человека')).toBe(true);
    expect(l.before).toContain('Новогодние каникулы 2027 года — 11 дней, с 31 декабря 2026 по 10 января 2027');
  });
  it('Article.description и FAQPage с новым вопросом; прежние вопросы на месте', () => {
    const ld = landingJsonLd(l) as { '@graph': Array<Record<string, any>> };
    expect(ld['@graph'].find((n) => n['@type'] === 'Article')!.description).toBe(l.description);
    const faq = ld['@graph'].find((n) => n['@type'] === 'FAQPage')!.mainEntity as Array<{ name: string; acceptedAnswer: { text: string } }>;
    const price = faq.find((q) => q.name === 'Сколько стоят новогодние туры на Камчатке?')!;
    expect(price.acceptedAnswer.text).toContain('от 75 000 ₽ (5 дней, санаторий «Жемчужина Камчатки») до 135 000 ₽ (7 дней, спа-отель «Лагуна») за человека');
    expect(price.acceptedAnswer.text).toContain('Новогодний банкет — за доплату, на выбор гостя: 5 000 ₽ с человека в ресторане спа-отеля «Лагуна» или 19 000 ₽ в пространстве «Чердак»; у тура с санаторием «Жемчужина Камчатки» — только «Чердак». Итог называет оператор');
    // Два банкета на выбор гостя (слово владельца 25.12): оба ответа говорят одно.
    const feast = faq.find((q) => q.name === 'Входит ли новогодний банкет в тур?')!.acceptedAnswer.text;
    expect(feast).toContain('в ресторане спа-отеля «Лагуна» или в пространстве «Чердак»');
    expect(feast).toContain('выбирает гость');
    for (const q of ['Сколько дней отдыхаем на Новый год 2027?', 'Во сколько по Москве наступает Новый год на Камчатке?', 'Входит ли новогодний банкет в тур?', 'Есть ли запасной день на непогоду?', 'Где живут участники новогодних туров?']) {
      expect(faq.map((x) => x.name)).toContain(q);
    }
  });
});

describe('/novyj-god-na-kamchatke: порядок блоков', () => {
  const l = landingBySlug('novyj-god-na-kamchatke');
  const t4 = [1, 2, 3, 4].map((i) => tour({ id: String(i), slug: `ny-${i}`, title: `Новогодний тур ${i}` }));
  const top = (h: string, needle: string) => h.indexOf(needle);

  it('блок туров — сразу под «Коротко», выше оглавления и первого раздела', () => {
    expect(landingDesign(l.slug).toursAfterLead).toBe(true);
    const { container } = render(<LandingContent landing={l} tours={t4} showH1={false} kuzmich />);
    const h = container.innerHTML;
    const lead = top(h, 'data-landing-lead');
    const tours = top(h, 'data-landing-tours');
    const toc = top(h, 'data-landing-toc');
    const firstH2 = top(h, 'id="kakie-daty-novogodnih-kanikul-2026-27"');
    expect(lead).toBeGreaterThan(-1);
    expect(lead).toBeLessThan(tours);
    expect(tours).toBeLessThan(toc);
    expect(toc).toBeLessThan(firstH2);
    // между «Коротко» и блоком туров нет других разделов
    expect(h.slice(lead, tours)).not.toContain('<h2');
  });

  it('оглавление: первая ссылка — «Туры …» на #landing-tours; все якоря ведут на существующие id; H2 не потеряны', () => {
    const { container } = render(<LandingContent landing={l} tours={t4} showH1={false} kuzmich />);
    const links = [...container.querySelectorAll('a.landing-toc-link')] as HTMLAnchorElement[];
    expect(links[0]!.getAttribute('href')).toBe('#landing-tours');
    expect(links.length).toBeGreaterThanOrEqual(10);
    for (const a of links) expect(container.querySelector(a.getAttribute('href')!), a.getAttribute('href')!).not.toBeNull();
    const h2 = [...container.querySelectorAll('h2')].map((e) => e.textContent ?? '');
    expect(h2.filter((t) => /погода/i.test(t))).toHaveLength(1);
    expect(h2.some((t) => /Что учесть при поездке/.test(t))).toBe(true);
    expect(h2.some((t) => /Частые вопросы/.test(t))).toBe(true);
    // блок туров — первый H2 статьи, затем разделы в прежнем порядке
    expect(h2.indexOf(h2.find((t) => /^Туры|тур/i.test(t))!)).toBeLessThan(h2.findIndex((t) => /Какие даты/.test(t)));
    expect(container.querySelector('[data-landing-kuzmich]')).not.toBeNull();
  });

  it('база не ответила — блок туров всё равно под «Коротко», страница целая', () => {
    const { container } = render(<LandingContent landing={l} tours={null} showH1={false} kuzmich />);
    const h = container.innerHTML;
    expect(top(h, 'data-landing-lead')).toBeLessThan(top(h, 'data-landing-tours'));
    expect(h).toContain('Туры сейчас не загрузились');
  });

  it('у страницы без флага порядок прежний: текст, блок туров, текст', () => {
    const jan = landingBySlug('kamchatka-v-yanvare');
    expect(landingDesign(jan.slug).toursAfterLead).toBeUndefined();
    const { container } = render(<LandingContent landing={jan} tours={t4} showH1={false} />);
    const h = container.innerHTML;
    expect(top(h, 'data-landing-lead')).toBeLessThan(top(h, 'data-landing-toc'));
    expect(top(h, 'data-landing-toc')).toBeLessThan(top(h, 'data-landing-tours'));
  });
});

describe('/novyj-god-na-kamchatke: ItemList с ценами', () => {
  const l = landingBySlug('novyj-god-na-kamchatke');
  it('TouristTrip + Offer из base_price тура (не из текста); у тура без цены — без offers', () => {
    const tours = [
      tour({ id: '1', slug: 'a', title: 'А', base_price: '75000', operator_name: 'Лагуна Экспедиция' }),
      tour({ id: '2', slug: 'b', title: 'Б', base_price: '135000', operator_name: 'Лагуна Экспедиция' }),
      tour({ id: '3', slug: 'c', title: 'В', base_price: null as unknown as string }),
    ];
    const ld = landingItemListJsonLd(l, tours) as any;
    expect(ld.numberOfItems).toBe(3);
    const [a, b, c] = ld.itemListElement;
    expect(a.item['@type']).toBe('TouristTrip');
    expect(a.item.offers).toMatchObject({ '@type': 'Offer', price: '75000', priceCurrency: 'RUB' });
    expect(a.item.provider).toEqual({ '@type': 'Organization', name: 'Лагуна Экспедиция' });
    expect(b.item.offers.price).toBe('135000');
    expect(c.item.offers).toBeUndefined();
    expect(a.name).toBe('А');
    expect(a.url).toContain('/catalog/tours/');
  });
  it('другие посадочные: ItemList прежний, без item и offers', () => {
    const ld = landingItemListJsonLd(landingBySlug('kamchatka-v-yanvare'), [tour({ id: '1', slug: 'a', title: 'А' })]) as any;
    expect(ld.itemListElement[0].item).toBeUndefined();
    expect(Object.keys(ld.itemListElement[0]).sort()).toEqual(['@type', 'name', 'position', 'url']);
  });
});

// ── /snegohodnye-tury-kamchatka ─────────────────────────────────────────────
const LAG = { operator_name: 'Лагуна Экспедиция', operator_slug: 'laguna-expedition', operator_public: true };
const MES = { operator_name: 'Местечко Камчатка', operator_slug: 'mestechko', operator_public: true };
const base: LandingTourRow = {
  id: '1', slug: 'a', title: 'Тур', base_price: '15000', price_unit: 'per_person', duration_hours: '7',
  ...LAG, season_start: '2026-11-13', season_end: '2027-04-10', next_open_date: '2026-12-12', title_zh: null, any_day_open: null,
};
const snow: LandingTourRow[] = [
  { ...base, id: '1', slug: 'lag-1' },
  { ...base, id: '2', slug: 'lag-2' },
  { ...base, id: '3', slug: 'mes-1', ...MES, base_price: '10000', season_start: null, season_end: null, next_open_date: null },
  { ...base, id: '4', slug: 'mes-2', ...MES, base_price: '10000', season_start: null, season_end: null, next_open_date: null },
];

describe('/snegohodnye-tury-kamchatka: сниппет и первая строка из туров страницы', () => {
  const l = landingByKey('ru-snowmobile');
  const s = landingSummary(snow, [2026])!;
  it('title: «…: 10 000–15 000 ₽ | Ведар» (≤ 65)', () => {
    const t = landingTitle(l, s);
    expect(t).toBe('Снегоходные туры на Камчатке: 10 000–15 000 ₽ | Ведар');
    expect(t.length).toBeLessThanOrEqual(TITLE_LIMIT);
    const m = landingMetadata(l, 'https://vedarai.ru', s);
    expect((m.title as { absolute: string }).absolute).toBe(t);
    expect(m.openGraph?.title).toBe(t);
  });
  it('description ≤ 158 и og:description', () => {
    const d = landingMetaDescription(l, s)!;
    expect(d).toBe('Снегоходные туры к Авачинскому перевалу и на мыс Маячный: 4 тура, 10 000–15 000 ₽ за человека. Где едут в нарте, а где можно за рулём, и что входит в цену.');
    expect(d.length).toBeLessThanOrEqual(158);
    expect(landingMetadata(l, 'https://vedarai.ru', s).openGraph?.description).toBe(d);
  });
  it('первая строка: без «ближайшей свободной даты»; вторая фраза — только если на странице оба оператора', () => {
    expect(landingLead(l, s)).toBe('На Ведаре 4 снегоходных тура от 2 компаний к Авачинскому перевалу и на мыс Маячный, 10 000–15 000 ₽ за человека. У «Лагуны» едут в пассажирской нарте, у «Местечка» можно ехать за рулём по отдельной договорённости.');
    const onlyLag = landingLead(l, landingSummary(snow.slice(0, 2), null))!;
    expect(onlyLag).toBe('На Ведаре 2 снегоходных тура от 1 компании к Авачинскому перевалу и на мыс Маячный, 15 000 ₽ за человека.');
    expect(landingLead(l, landingSummary([snow[0]!], null))).toContain('1 снегоходный тур');
    expect(landingLead(l, s)).not.toMatch(/свободная дата|12\.12/);
  });
  it('цены меняются в базе — меняется и сниппет (не хардкод); смесь единиц или нет цен — прежние title/lead без вилки', () => {
    const s2 = landingSummary(snow.map((t) => ({ ...t, base_price: t.operator_slug === 'mestechko' ? '12000' : '18000' })), null)!;
    expect(landingTitle(l, s2)).toContain('12 000–18 000 ₽');
    const mixed = landingSummary([...snow, { ...base, id: '9', price_unit: 'per_tour' }], null)!;
    expect(landingTitle(l, mixed)).toBe('Снегоходные туры на Камчатке: 5 туров');
    expect(sp(landingLead(l, mixed))).toMatch(/^Сейчас на Ведаре 5 туров на снегоходах/);
    expect(landingTitle(l, null)).toBe(l.title);
  });
  it('только у ru-snowmobile: у других посадочных title/description/lead без вилки цен', () => {
    expect(QUERY_LANDINGS.filter((x) => x.priceSnippet).map((x) => x.key)).toEqual(['ru-snowmobile']);
    const g = landingByKey('ru-geysers');
    expect(sp(landingTitle(g, s))).not.toMatch(/₽/);
    expect(sp(landingMetaDescription(g, s))).not.toMatch(/₽/);
    expect(sp(landingLead(g, s))).toContain('ближайшая свободная дата');
  });
});

describe('/snegohodnye-tury-kamchatka: FAQ и страница', () => {
  const l = landingByKey('ru-snowmobile');
  const s = landingSummary(snow, [2026])!;
  const faq = landingFaq(l, snow, s.nearest);
  const a = (q: string) => faq.find((f) => f.q === q)?.a ?? '';
  it('вопросы без дублей; сводного «Когда идут…» с «ближайшей свободной датой» нет', () => {
    const qs = faq.map((f) => f.q);
    expect(new Set(qs).size).toBe(qs.length);
    expect(qs).toEqual([
      'Сколько стоят туры на снегоходах?', 'Когда идут туры на снегоходах?', 'Нужно ли уметь водить снегоход?',
      'Что взять с собой?', 'Нужно ли платить онлайн?', 'Цена на странице окончательная?',
    ]);
    expect(faq.map((f) => f.a).join(' ')).not.toMatch(/свободная дата|12\.12/);
  });
  it('ответы: нарта и самостоятельное управление, что взять, сезон, цена без «от»', () => {
    expect(a('Нужно ли уметь водить снегоход?')).toBe('В турах «Лагуна Экспедиции» едут пассажиром в нарте за снегоходом. В турах «Местечка Камчатки» возможна поездка с самостоятельным управлением — условия оператор оговаривает отдельно, и только после инструктажа.');
    expect(a('Цена на странице окончательная?')).toBe('На карточках указана цена, которую оператор записал на Ведаре, без добавленного «от». Итог называет оператор при подтверждении.');
    expect(a('Что взять с собой?')).toContain('трекинговая обувь, тёплая одежда, шапка, перчатки, солнечные очки');
    expect(a('Что взять с собой?')).toContain('в стоимость входит необходимое снаряжение');
    expect(a('Что взять с собой?')).toContain('странице безопасности');
    expect(a('Когда идут туры на снегоходах?')).toBe('У туров «Лагуна Экспедиции» сезон записан с 13 ноября 2026 по 10 апреля 2027. У туров «Местечка Камчатки» сезон не записан, но, по словам оператора, снегоходные туры проходят с декабря по март.');
  });
  it('страница: FAQ на экране и в разметке одни; ссылки по теме, подвал и блок туров на месте', () => {
    const html = sp(renderToStaticMarkup(<QueryLandingView landing={l} tours={snow} summary={s} />));
    expect(html).toContain('На Ведаре 4 снегоходных тура от 2 компаний к Авачинскому перевалу и на мыс Маячный, 10 000–15 000 ₽ за человека.');
    expect(html).not.toContain('ближайшая свободная дата — 12.12.2026');
    for (const href of ['/places/avachinskij-pereval', '/places/mys-mayachnyj', '/catalog', '/skolko-stoit-poezdka-na-kamchatku', '/kogda-ehat-na-kamchatku', '/request']) expect(html).toContain(`href="${href}"`);
    expect(html).toContain('data-landing-tour="1"');
    expect(html.indexOf('data-landing-lead')).toBeLessThan(html.indexOf('data-landing-tour="1"'));
    const ld = queryJsonLd(l, snow, 'https://vedarai.ru', null, faq) as { '@graph': Array<Record<string, any>> };
    const f = ld['@graph'].find((n) => n['@type'] === 'FAQPage')!.mainEntity.map((x: any) => x.name);
    expect(f).toEqual(faq.map((x) => x.q));
    for (const q of f) expect(html).toContain(q);
  });
  it('другие посадочные: «Цена на странице окончательная?» и сводный вопрос про сезон не тронуты', () => {
    const g = landingByKey('ru-geysers');
    const gf = landingFaq(g, snow, s.nearest);
    expect(gf.some((x) => x.q.startsWith('Когда идут туры') && /свободная дата/.test(x.a))).toBe(true);
    expect(gf.find((x) => x.q.startsWith('Цена на странице'))?.a).toContain('цена «от»');
  });
});
