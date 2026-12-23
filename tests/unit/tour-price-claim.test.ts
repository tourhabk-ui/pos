/**
 * Сумма в ответе верна вместе со своей единицей (ревью безопасности #4531):
 * «56 000 ₽ за группу» в каталоге подтверждало «56 000 ₽ с человека».
 */
import { describe, it, expect } from 'vitest';
import { tourPrice, tourPriceBacks, tourPriceWords, type TourPrice } from '@/lib/kuzmich/tour-price';
import { priceForAgentOrSay, groupPriceNote } from '@/lib/tours/price-label';

const person = tourPrice({ base_price: '9000.00', price_unit: 'per_person', max_participants: 8 });
const group = tourPrice({ base_price: '56000.00', price_unit: 'per_tour', max_participants: 8 });
const day = tourPrice({ base_price: '15000', price_unit: 'per_day_per_person' });
const unknown = tourPrice({ base_price: 20000, price_unit: null });

/** Все суммы из фразы подтверждены ценой тура. */
function ok(price: TourPrice | null, text: string): boolean {
  const sums = [...text.matchAll(/(\d[\d\s\u00a0\u202f]*)\s*(?:₽|руб|\$|€|yuan)/g)];
  expect(sums.length).toBeGreaterThan(0);
  return sums.every((m) => tourPriceBacks(price, text, m.index, 0, text.length));
}

describe('цена с человека', () => {
  it.each([
    '9 000 ₽ с человека', '9 000 ₽/чел.', 'Цена за человека — 9 000 ₽', '9 000 ₽ (с человека)', '9 000 ₽ per person',
    'цена 9 000 ₽ за человека, группа до 8 человек', ' — однодневный, 8,5 часов, 9 000 ₽ за человека', '9 000 ₽ за человека, трансфер включён',
    'Это стоит 9 000 рублей с человека.', 'стоимость тура: от 9 000 руб. на человека', '9 000 ₽ с человека. Трансфер — за группу.',
    '9 000 ₽ за человека (6 часов)', '9 000 ₽/чел. и 8 часов пути', '9 000 ₽ за чел. Трансфер отдельно.',
    'группа до 8 чел. | 9 000 ₽ за человека | Оп: Лагуна', '» (9 000 ₽ за человека)', 'ценой 9 000 ₽ за человека', 'по 9 000 ₽ с человека',
  ])('«%s» — верно', (text) => expect(ok(person, text)).toBe(true));

  it.each([
    '9 000 ₽', '9 000 ₽, за группу', '9 000 ₽; за день', '9 000 ₽ и за группу', 'за группу, 9 000 ₽', 'Трансфер | 9 000 ₽',
  ])('единицы рядом нет: «%s» — нет', (text) => expect(ok(person, text)).toBe(false));

  it.each([
    '9 000 ₽ за группу', '9 000 ₽ за всю группу', '9 000 ₽ за двоих', '9 000 ₽ на 3 человек', '9 000 ₽ в день', '9 000 ₽ с человека в день',
    'Цена за группу — 9 000 ₽', '8 000 ₽', '9 000 ₽ per group', 'трансфер — 9 000 ₽', 'скидка 9 000 ₽', '9 000 ₽ за трансфер', '9 000 ₽ — трансфер', '9 000 ₽ за страховку',
    '9 000 $', '9 000 €', '9 000 yuan', '9 000 ₽ за шестерых', '9 000 ₽ за всю семью', '9 000 ₽ за 2-х человек', '9 000 ₽ скидки', '9 000 ₽ за каждый час',
    'трансфер — 9 000 ₽ с человека', 'скидка 9 000 ₽ с человека', '9 000 ₽ с человека за трансфер', '9 000 ₽ с человека скидки',
    'за человека 9 000 ₽ — трансфер', '9 000 $ с человека', '9 000 € с человека',
  ])('«%s» — нет', (text) => expect(ok(person, text)).toBe(false));
});

describe('рядом с суммой каждое слово — о цене', () => {
  it.each(['Цена: 9 000 ₽ за человека', 'Это стоит 9 000 ₽ с человека.', 'на человека 9 000 ₽', '9 000 ₽ за человека, трансфер включён', '9 000 ₽ с человека (6 часов)', 'Цена: 9 000 ₽ за человека (группа до 8 чел.)'])(
    '«%s» — верно', (text) => expect(ok(person, text)).toBe(true));

  it.each([
    'Трансфер до места, 9 000 ₽ за человека', 'Трансфер (9 000 ₽ за человека)', 'Трансфер | 9 000 ₽ за человека', 'Тур Купание у Ивана, 9 000 ₽ за человека',
    '9 000 ₽ за человека — трансфер', '9 000 ₽ за человека (трансфер)', '9 000 ₽ за человека: трансфер', 'Вертолёт и 9 000 ₽ за человека', ' на вездеходе, 9 000 ₽ за человека',
  ])('«%s» — нет', (text) => expect(ok(person, text)).toBe(false));

  it('строка цены под названием: группа и оценка на человека при полной группе (ревью #4531)', () => {
    for (const line of ['Цена: 56 000 ₽ за группу (при полной группе ≈ 7 000 ₽/чел.)', 'Цена: 56 000 ₽ (за группу до 8 чел.; при полной группе ≈ 7 000 ₽/чел.)']) {
      expect(ok(group, line), line).toBe(true);
    }
    expect(ok(group, 'Цена: 56 000 ₽ за группу (трансфер ≈ 7 000 ₽/чел.)')).toBe(false);
  });
});

describe('цена за группу', () => {
  it.each(['56 000 ₽ за группу', '56 000 ₽ за группу до 8 чел.', '56 000 ₽ за группу на 8 человек', '56 000 ₽ за группу. С человека — по заявке.', '56 000 ₽ за тур', '56 000 ₽ (за группу до 8 чел.; при полной группе ≈ 7 000 ₽/чел.)',
    'при полной группе 7 000 ₽ с человека',
  ])('«%s» — верно', (text) => expect(ok(group, text)).toBe(true));

  it.each(['56 000 ₽ с человека', '56 000 ₽', '7 000 ₽ с человека', '7 000 ₽', '56 000 ₽ за группу, трансфер — 7 000 ₽', 'при полной группе 7 000 ₽', 'при полной группе 7 000 ₽ за группу',
  ])('«%s» — нет', (text) => expect(ok(group, text)).toBe(false));

  it('группа без предела или размер не записан — оценки на человека нет', () => {
    expect(tourPrice({ base_price: 56000, price_unit: 'per_tour', max_participants: 8, group_size_unlimited: true })?.each).toBeNull();
    expect(tourPrice({ base_price: 56000, price_unit: 'per_tour' })?.each).toBeNull();
  });
});

describe('цена за день и цена без единицы', () => {
  it('за день — только со словом о дне', () => {
    expect(ok(day, '15 000 ₽ за чел./день')).toBe(true);
    expect(ok(day, '15 000 ₽ с человека в день')).toBe(true);
    expect(ok(day, '15 000 ₽ с человека')).toBe(false);
    expect(ok(day, '15 000 ₽')).toBe(false);
  });

  it('единица не записана — верна сумма со словами об этом', () => {
    expect(ok(unknown, '20 000 ₽ — за что назначена цена, не записано')).toBe(true);
    expect(ok(unknown, '20 000 ₽')).toBe(false);
    expect(ok(unknown, '20 000 ₽ с человека')).toBe(false);
  });

  it('цены нет — не подтверждает ничего', () => {
    expect(tourPrice({ base_price: null, price_unit: 'per_person' })).toBeNull();
    expect(tourPrice({ base_price: '0', price_unit: 'per_person' })).toBeNull();
    expect(ok(null, '9 000 ₽')).toBe(false);
  });
});

it('цена, переписанная из строки каталога дословно, верна у каждой единицы', () => {
  for (const row of [
    { base_price: '9000.00', price_unit: 'per_person', max_participants: 8 },
    { base_price: '56000.00', price_unit: 'per_tour', max_participants: 8 },
    { base_price: '15000.00', price_unit: 'per_day_per_person', max_participants: 8 },
    { base_price: '20000.00', price_unit: null, max_participants: 8 },
  ]) {
    const note = groupPriceNote(row.base_price, row.price_unit, row.max_participants);
    const line = priceForAgentOrSay(row.base_price, row.price_unit) + (note ? ` (${note})` : '');
    expect(ok(tourPrice(row), line), line).toBe(true);
  }
});

it('цена тура словами называет, чья она, и стоит со своей единицей', () => {
  expect([person, group, day, unknown].map((p) => tourPriceWords(p!).replace(/\s/g, ' '))).toEqual([
    'цена тура: 9 000 ₽ за человека', 'цена тура: 56 000 ₽ за группу', 'цена тура: 15 000 ₽ за чел./день',
    'цена тура: 20 000 ₽ — за что назначена цена, не записано',
  ]);
});
