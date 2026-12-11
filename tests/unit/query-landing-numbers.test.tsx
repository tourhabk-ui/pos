// @vitest-environment node
/**
 * Числа посадочной из её же туров (разбор видимости в ответах ИИ, 19.11):
 * заголовок и первая строка называют сколько туров, цену «от», компании,
 * ближайшую дату и годы. Числа берутся только из списка туров страницы; нет
 * туров или база не ответила — чисел нет, прежние слова.
 */
import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryLandingView } from '@/components/seo/QueryLanding';
import { QUERY_LANDINGS, landingByKey } from '@/lib/seo/query-landings';
import { landingMetadata } from '@/lib/seo/query-landing-meta';
import { landingLead, landingMetaDescription, landingSummary, landingTitle } from '@/lib/seo/query-landing-view';
import type { LandingTourRow } from '@/lib/seo/query-landings-data';
import { TITLE_LIMIT } from '@/lib/seo/title-fit';

const base: LandingTourRow = {
  id: '1', slug: 'a', title: 'Тур', base_price: '45000', price_unit: 'per_person',
  duration_hours: '10', operator_name: 'Альфа', operator_slug: 'alfa', operator_public: true,
  season_start: null, season_end: null, next_open_date: null, title_zh: null, any_day_open: null,
};
const tours: LandingTourRow[] = [
  { ...base, id: '1', base_price: '45000', next_open_date: '2027-01-12' },
  { ...base, id: '2', base_price: '30000', price_unit: 'per_tour', operator_name: 'Бета', operator_slug: 'beta', next_open_date: '2026-12-05' },
  { ...base, id: '3', base_price: '52000', operator_name: 'Бета', operator_slug: 'beta' },
];
const SITE = 'https://vedarai.ru';
/** Локаль печатает число с неразрывным пробелом; сравниваем по смыслу. */
const sp = (v: unknown): string => String(v).replace(/[\u00a0\u202f]/g, ' ');

describe('числа посадочной', () => {
  it('сводка: число туров и компаний, цена «от» за человека, ближайшая дата, годы из базы', () => {
    const s = landingSummary(tours, [2026, 2027]);
    expect(s).toEqual({ count: 3, operators: 2, cheapest: { price: 45000, unit: 'per_person' }, nearest: '2026-12-05', years: '2026–2027', onRequest: 1, perPerson: { min: 45000, max: 52000, all: false }, operatorSlugs: ['alfa', 'beta'] });
  });
  it('цена за группу не считается дешевле цены за человека; только за группу — так и сказано', () => {
    expect(landingSummary(tours, null)!.cheapest).toEqual({ price: 45000, unit: 'per_person' });
    const group = landingSummary([tours[1]!], null)!;
    expect(group.cheapest).toEqual({ price: 30000, unit: 'per_tour' });
    expect(sp(landingLead(landingByKey('ru-geysers'), group))).toContain('от 30 000 ₽ за группу');
    expect(landingSummary([{ ...base, price_unit: null }], null)!.cheapest).toBeNull();
  });
  it('годы не прочитались — заголовок тот же: годов и цены в нём нет с 30.11', () => {
    const t = landingTitle(landingByKey('ru-geysers'), landingSummary(tours, null));
    expect(sp(t)).toBe('Экскурсия в Долину гейзеров: 3 тура');
  });
  it('заголовок и первая строка страницы', () => {
    const l = landingByKey('ru-geysers');
    const s = landingSummary(tours, [2026, 2027]);
    expect(sp(landingTitle(l, s))).toBe('Экскурсия в Долину гейзеров: 3 тура');
    const html = sp(renderToStaticMarkup(<QueryLandingView landing={l} tours={tours} summary={s} />));
    expect(html).toContain('Сейчас на Ведаре 3 тура в Долину гейзеров от 2 компаний, цены от 45 000 ₽ за человека, ближайшая свободная дата — 05.12.2026.');
    expect(html.indexOf('data-landing-lead')).toBeLessThan(html.indexOf(l.intro));
  });
  it('без свободных дат — «по запросу», а не выдуманная дата', () => {
    const lead = landingLead(landingByKey('ru-bears'), landingSummary([base], null));
    expect(sp(lead)).toBe('Сейчас на Ведаре 1 тур с наблюдением медведей от 1 компании, цены от 45 000 ₽ за человека, свободных дат в расписании нет, даты — по запросу.');
  });
  it('пусто и отказ базы: чисел нет, прежний заголовок и описание', () => {
    const l = landingByKey('ru-fishing');
    for (const t of [null, []]) {
      const s = landingSummary(t, [2027]);
      expect(s).toBeNull();
      const m = landingMetadata(l, SITE, s);
      expect(m.title).toEqual({ absolute: l.title });
      expect(m.description).toBe(l.description);
      expect(renderToStaticMarkup(<QueryLandingView landing={l} tours={t} summary={s} />)).not.toContain('data-landing-lead');
    }
  });
  it('метаданные с числами: title, description и og из сводки', () => {
    const l = landingByKey('ru-kurile');
    const s = landingSummary(tours, [2027]);
    const m = landingMetadata(l, SITE, s);
    expect(sp((m.title as { absolute: string }).absolute)).toBe(`${l.h1}: 3 тура`);
    expect(m.description).toBe('Сейчас на Ведаре 3 тура на Курильское озеро от 2 компаний. Программа и свободные даты — в карточке каждого тура, заявку подтверждает оператор.');
    expect(m.description).toBe(landingMetaDescription(l, s));
    expect(m.openGraph?.title).toBe(landingTitle(l, s));
  });
  it('английская страница — английскими словами', () => {
    const l = landingByKey('en-bears');
    const s = landingSummary(tours, [2026, 2027]);
    expect(landingTitle(l, s)).toBe('Kamchatka bear watching tours: 3 tours | Vedar');
    expect(landingMetaDescription(l, s)).toBe('Vedar currently lists 3 tours with bear watching from 2 local operators. Program and open dates are on each tour card; the operator confirms your request.');
    expect(landingLead(l, s)).toBe('Vedar currently lists 3 tours with bear watching from 2 local operators, prices from 45,000 RUB per person, next open date 2026-12-05.');
  });
  it('у каждой посадочной с турами своя первая строка; китайские и трансфер — без неё', () => {
    const s = landingSummary(tours, [2027]);
    const leads = QUERY_LANDINGS.filter((l) => l.subject).map((l) => landingLead(l, s));
    expect(new Set(leads).size).toBe(leads.length);
    expect(leads.length).toBeGreaterThanOrEqual(13);
    for (const key of ['zh-volcano', 'zh-booking', 'ru-transfer']) {
      const l = landingByKey(key);
      expect(landingLead(l, s), key).toBeNull();
      expect(landingTitle(l, s), key).toBe(l.title);
    }
  });
  it('заголовок помещается в выдачу и несёт только число туров — без цены и годов (30.11)', () => {
    const many = Array.from({ length: 128 }, (_, i) => ({ ...base, id: String(i), base_price: '1250000' }));
    const s = landingSummary(many, [2026, 2027]);
    // priceSnippet (ru-snowmobile, 12.12) — осознанное исключение: tests/unit/seo-seasonal-1212.test.ts.
    for (const l of QUERY_LANDINGS.filter((x) => x.subject && !x.priceSnippet)) {
      const t = landingTitle(l, s);
      expect(t.length, l.key).toBeLessThanOrEqual(TITLE_LIMIT);
      expect(t, l.key).toContain(l.lang === 'ru' ? '128 туров' : '128 tours');
    }
    const avacha = sp(landingTitle(landingByKey('ru-avacha'), s));
    expect(avacha).toBe('Восхождение на Авачинский вулкан: 128 туров');
  });
});

describe('правило 30.11: в title и meta description посадочных нет цены и года', () => {
  it('ни у одной посадочной с турами: ни «₽»/«RUB», ни года — даже при датах в 2027', () => {
    const s = landingSummary(tours, [2026, 2027]);
    for (const l of QUERY_LANDINGS.filter((x) => x.subject && x.lang !== 'zh-CN' && !x.priceSnippet)) {
      const m = landingMetadata(l, SITE, s);
      const title = sp((m.title as { absolute: string }).absolute);
      const description = sp(m.description);
      expect(title, l.key).not.toMatch(/₽|RUB|\b20\d\d\b/);
      expect(description, l.key).not.toMatch(/₽|RUB|\b20\d\d\b/);
      expect(description.length, l.key).toBeLessThanOrEqual(160);
      expect(title, l.key).not.toMatch(/:.*:/);
    }
  });
  it('без туров — запасной title и description без года', () => {
    for (const l of QUERY_LANDINGS.filter((x) => x.lang !== 'zh-CN')) {
      expect(`${l.title}\n${l.description}`, l.key).not.toMatch(/\b20\d\d\b/);
    }
  });
  it('видимая первая строка страницы не менялась: цена и дата остаются в ней', () => {
    const s = landingSummary(tours, [2026, 2027]);
    expect(sp(landingLead(landingByKey('ru-bears'), s))).toContain('цены от 45 000 ₽ за человека');
  });
});
