import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import {
  moreExcursionsLabel,
  selectTripsterForPlace,
  tripsterDatesLine,
  titleNamesPlace,
  tripsterMetaLine,
  type PlaceTripsterItem,
} from '@/lib/integrations/tripster-place-excursions';
import PlaceTripsterExcursions from '@/components/places/PlaceTripsterExcursions';
import { operatorToursItemListJsonLd, tripsterItemListJsonLd } from '@/lib/integrations/tripster-place-jsonld';

const item = (id: number, title: string, over: Partial<PlaceTripsterItem> = {}): PlaceTripsterItem => ({
  id,
  title,
  durationHours: 6,
  priceText: '10 000 ₽ за одного',
  rating: 0,
  reviewCount: 0,
  url: 'https://experience.tripster.ru/experience/' + id + '/?exp_partner=vedarai&erid=TestErid123',
  ...over,
});

describe('отбор экскурсий Tripster по названию места', () => {
  it('«Вулкан Авачинский» находит склонённое «к Авачинскому вулкану»', () => {
    expect(titleNamesPlace('Экскурсия к Авачинскому вулкану!', 'Вулкан Авачинский')).toBe(true);
    expect(titleNamesPlace('Зимний трип к\u00a0Авачинскому вулкану и\u00a0горе Верблюд', 'Вулкан Авачинский')).toBe(true);
  });

  it('Авачинский перевал — не вулкан Авачинский', () => {
    expect(titleNamesPlace('На снегоходах — к Авачинскому перевалу!', 'Вулкан Авачинский')).toBe(false);
    expect(titleNamesPlace('Экскурсия к Авачинскому вулкану!', 'Авачинский перевал')).toBe(false);
  });

  it('«Халактырский экспресс» не относится к Халактырскому пляжу, теги не участвуют', () => {
    expect(titleNamesPlace('Халактырский экспресс — к берегу Великого Тихого океана', 'Халактырский пляж')).toBe(false);
    expect(titleNamesPlace('Встреча рассвета на Халактырском пляже', 'Халактырский пляж')).toBe(true);
  });

  it('«Малкинские термальные источники» — это Малкинские горячие источники', () => {
    expect(titleNamesPlace('Поездка к Малкинским термальным источникам', 'Малкинские горячие источники')).toBe(true);
  });

  it('слова места должны стоять рядом', () => {
    expect(titleNamesPlace('Бухта и далёкая русская деревня', 'Бухта Русская')).toBe(false);
  });

  it('порядок каталога сохраняется, чужие экскурсии отброшены', () => {
    const list = [
      item(1, 'Экскурсия к Авачинскому вулкану!', { rating: 4.93, reviewCount: 28 }),
      item(2, 'Халактырский пляж: магия чёрного побережья'),
      item(3, 'Зимний трип к Авачинскому вулкану и горе Верблюд'),
    ];
    expect(selectTripsterForPlace(list, 'Вулкан Авачинский').map(i => i.id)).toEqual([1, 3]);
    expect(selectTripsterForPlace(list, 'Алаид')).toEqual([]);
  });
});

describe('строки блока', () => {
  it('цена — строкой Tripster, рейтинг только при отзывах', () => {
    expect(tripsterMetaLine(item(1, 'x', { priceText: 'от 40 000 ₽ ', rating: 4.93, reviewCount: 28 }))).toBe('6 ч · от 40 000 ₽ · ★ 4,93 (28)');
    expect(tripsterMetaLine(item(2, 'x', { durationHours: 9, priceText: '22 500 ₽ за одного' }))).toBe('9 ч · 22 500 ₽ за одного');
    expect(tripsterMetaLine(item(3, 'x', { durationHours: 7.5 }))).toBe('7,5 ч · 10 000 ₽ за одного');
  });

  it('окончание «Ещё N»', () => {
    expect(moreExcursionsLabel(1)).toBe('Ещё 1 экскурсия к этому месту');
    expect(moreExcursionsLabel(3)).toBe('Ещё 3 экскурсии к этому месту');
    expect(moreExcursionsLabel(5)).toBe('Ещё 5 экскурсий к этому месту');
    expect(moreExcursionsLabel(11)).toBe('Ещё 11 экскурсий к этому месту');
  });
});

describe('серверный HTML блока', () => {
  const data = {
    disclosure: 'Реклама. Тестовый рекламодатель. erid: TestErid123',
    items: [
      item(1, 'Экскурсия к Авачинскому вулкану!', { priceText: 'от 40 000 ₽', rating: 4.93, reviewCount: 28 }),
      item(2, 'Зимний трип к Авачинскому вулкану и горе Верблюд', { durationHours: 9, priceText: '22 500 ₽ за одного' }),
      item(3, 'В нартах — к Авачинскому вулкану и на гору Верблюд', { priceText: '15 000 ₽ за одного' }),
      item(4, 'На снегоходе — к Авачинскому вулкану!', { durationHours: 8, priceText: '29 500 ₽ за одного' }),
    ],
  };

  it('свёрнут по умолчанию, но весь список и маркировка есть в HTML', () => {
    const html = renderToStaticMarkup(createElement(PlaceTripsterExcursions, { data }));
    expect(html).toContain('Экскурсии на Tripster');
    expect(html).toContain('Реклама');
    expect(html).not.toMatch(/<details[^>]*\sopen/);
    for (const i of data.items) expect(html).toContain(i.title);
    expect(html).toContain('Ещё 3 экскурсии к этому месту');
    expect(html).toContain('Реклама. Тестовый рекламодатель. erid: TestErid123');
    expect(html).not.toContain('<img');
    expect(html).not.toMatch(/tripster\.ru\/(experience)?\/?"/);
  });

  it('с превью-фото рисует карточку с lazy-картинкой и добавляет image в JSON-LD', () => {
    const withPhotos = {
      disclosure: 'Реклама. Тестовый рекламодатель. erid: TestErid123',
      items: [
        item(1, 'Экскурсия к Авачинскому вулкану!', {
          photoUrl: 'https://resize.tripster.ru/avacha-thumb.jpg',
          dates: { firstDate: '2026-12-20', lastDate: '2027-06-16' },
        }),
        item(2, 'Без фото', { photoUrl: null }),
      ],
    };
    const html = renderToStaticMarkup(createElement(PlaceTripsterExcursions, { data: withPhotos }));
    expect(html).toContain('<img src="/api/images/tripster?url=https%3A%2F%2Fresize.tripster.ru%2Favacha-thumb.jpg"');
    expect(html).toContain('loading="lazy"');
    expect(html).toContain('decoding="async"');
    expect(html).toContain('rel="sponsored nofollow noopener noreferrer"');
    // Только одна картинка — для второй карточки без фото img не рендерится
    expect(html.match(/<img\b/g)?.length).toBe(1);

    const ld = tripsterItemListJsonLd(withPhotos) as { itemListElement: Array<{ item: Record<string, unknown> }> };
    expect(ld.itemListElement[0].item.image).toBe('https://resize.tripster.ru/avacha-thumb.jpg');
    expect(ld.itemListElement[1].item.image).toBeUndefined();
  });

  it('без данных, без экскурсий или без erid блока нет', () => {
    expect(renderToStaticMarkup(createElement(PlaceTripsterExcursions, { data: null }))).toBe('');
    expect(renderToStaticMarkup(createElement(PlaceTripsterExcursions, { data: { ...data, items: [] } }))).toBe('');
    expect(renderToStaticMarkup(createElement(PlaceTripsterExcursions, { data: { ...data, disclosure: '' } }))).toBe('');
  });
});

describe('порядок и даты', () => {
  it('экскурсии именно к месту идут раньше обзорных, где место — одна из остановок', () => {
    const list = [
      item(29983, 'От Мишенной сопки до Тихого океана и Авачинского вулкана: узнай Камчатку с разных сторон'),
      item(21795, 'Экскурсия к Авачинскому вулкану!'),
      item(51444, 'Зимний трип к Авачинскому вулкану и горе Верблюд'),
      item(38577, 'В нартах — к Авачинскому вулкану и на гору Верблюд'),
      item(51452, 'На снегоходе — к Авачинскому вулкану!'),
      item(45929, 'Камчатка с высоты: путешествие к жерлу Авачинского вулкана'),
    ];
    expect(selectTripsterForPlace(list, 'Вулкан Авачинский').map(i => i.id)).toEqual([21795, 51444, 38577, 51452, 45929, 29983]);
  });

  it('строка дат только из дат Tripster', () => {
    expect(tripsterDatesLine({ firstDate: '2026-12-20', lastDate: '2027-06-16' })).toBe('Даты Tripster: 20 декабря 2026 — 16 июня 2027');
    expect(tripsterDatesLine(null)).toBeNull();
  });

  it('JSON-LD повторяет список и даты из HTML', () => {
    const data = {
      disclosure: 'Реклама. Тест. erid: TestErid123',
      items: [
        item(21795, 'Экскурсия к Авачинскому вулкану!', { dates: { firstDate: '2026-12-20', lastDate: '2027-06-16' } }),
        item(51452, 'На снегоходе — к Авачинскому вулкану!', { dates: null }),
      ],
    };
    const ld = tripsterItemListJsonLd(data) as { numberOfItems: number; itemListElement: Array<{ item: Record<string, unknown> }> };
    expect(ld.numberOfItems).toBe(2);
    expect(ld.itemListElement[0].item).toMatchObject({ name: 'Экскурсия к Авачинскому вулкану!', startDate: '2026-12-20', endDate: '2027-06-16' });
    expect(ld.itemListElement[1].item.startDate).toBeUndefined();
    const html = renderToStaticMarkup(createElement(PlaceTripsterExcursions, { data }));
    expect(html).toContain('Даты Tripster: 20 декабря 2026 — 16 июня 2027');
    expect(html).not.toContain('Даты Tripster: null');
  });

  it('туры операторов: только «к этому месту», сезон только если записан', () => {
    const base = { slug: null, basePrice: null, priceUnit: null, durationType: null, multiDayCount: null, durationHours: null, nearestFreeDate: null, anyDayOpen: null, keepsSchedule: false, partnerId: 'p', operatorName: 'о', operatorSlug: null, operatorPublic: null, partnerVerified: null };
    const ld = operatorToursItemListJsonLd([
      { ...base, id: '38', title: 'Восхождение на Авачинский вулкан', seasonStart: '2027-07-01', seasonEnd: '2027-09-30', linkKind: 'main_place' },
      { ...base, id: '39', title: 'Без сезона', seasonStart: null, seasonEnd: null, linkKind: 'waypoint' },
      { ...base, id: '41', title: 'Есть свободная дата', seasonStart: '2026-11-13', seasonEnd: '2027-04-10', nearestFreeDate: '2026-12-19', keepsSchedule: true, linkKind: 'main_place' },
      { ...base, id: '40', title: 'Связь не установлена', seasonStart: '2027-07-01', seasonEnd: '2027-09-30', linkKind: 'unknown' },
    ] as never, '2026-12-18') as { numberOfItems: number; itemListElement: Array<{ item: Record<string, unknown> }> };
    expect(ld.numberOfItems).toBe(3);
    expect(ld.itemListElement[2].item.startDate).toBeUndefined();
    expect(ld.itemListElement[0].item).toMatchObject({ startDate: '2027-07-01', endDate: '2027-09-30' });
    expect(ld.itemListElement[1].item.startDate).toBeUndefined();
  });
});
