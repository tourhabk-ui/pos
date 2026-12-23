/**
 * Сумма в ответе верна вместе со своей единицей (ревью безопасности #4531):
 * «56 000 ₽ за группу» в каталоге подтверждало «56 000 ₽ с человека».
 */
import { describe, it, expect } from 'vitest';
import { tourPrice, tourPriceBacks, type TourPrice } from '@/lib/kuzmich/tour-price';
import { priceForAgentOrSay, groupPriceNote } from '@/lib/tours/price-label';

const person = tourPrice({ base_price: '9000.00', price_unit: 'per_person', max_participants: 8 });
const group = tourPrice({ base_price: '56000.00', price_unit: 'per_tour', max_participants: 8 });
const day = tourPrice({ base_price: '15000', price_unit: 'per_day_per_person' });
const unknown = tourPrice({ base_price: 20000, price_unit: null });

/** Все суммы в рублях из фразы подтверждены ценой тура. */
function ok(price: TourPrice | null, text: string): boolean {
  const sums = [...text.matchAll(/(\d[\d\s\u00a0\u202f]*)\s*(?:₽|руб)/g)];
  expect(sums.length).toBeGreaterThan(0);
  return sums.every((m) => tourPriceBacks(price, m[1]!.replace(/\D/g, ''), text, m.index, m.index + m[0].length));
}

describe('цена с человека', () => {
  it.each([
    '9 000 ₽', '9 000 ₽ с человека', '9 000 ₽/чел.', 'Цена за человека — 9 000 ₽', '9 000 ₽ (с человека)',
    '9 000 ₽ per person', 'цена 9 000 ₽, группа до 8 человек', 'на вездеходе, 8,5 часов, 9 000 ₽', '9 000 ₽ за человека, трансфер включён',
  ])('«%s» — верно', (text) => expect(ok(person, text)).toBe(true));

  it.each([
    '9 000 ₽ за группу', '9 000 ₽ за всю группу', '9 000 ₽ за двоих', '9 000 ₽ на 3 человек', '9 000 ₽ в день', '9 000 ₽ с человека в день',
    'Цена за группу — 9 000 ₽', '8 000 ₽', '9 000 ₽ per group', 'трансфер — 9 000 ₽', 'скидка 9 000 ₽',
  ])('«%s» — нет', (text) => expect(ok(person, text)).toBe(false));
});

describe('цена за группу', () => {
  it.each(['56 000 ₽ за группу', '56 000 ₽ за группу до 8 чел.', '56 000 ₽ за тур', '56 000 ₽ (за группу до 8 чел.; при полной группе ≈ 7 000 ₽/чел.)',
    'при полной группе 7 000 ₽ с человека',
  ])('«%s» — верно', (text) => expect(ok(group, text)).toBe(true));

  it.each(['56 000 ₽ с человека', '56 000 ₽', '7 000 ₽ с человека', '7 000 ₽', '56 000 ₽ за группу, трансфер — 7 000 ₽', 'при полной группе 7 000 ₽ за группу',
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

  it('единица не записана — верна только сумма без единицы', () => {
    expect(ok(unknown, '20 000 ₽ — за что назначена цена, не записано')).toBe(true);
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
