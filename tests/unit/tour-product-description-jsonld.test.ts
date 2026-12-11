/**
 * Product.description в JSON-LD карточки тура (GSC «Merchant listings»,
 * нет поля description, WNC-10030322).
 *
 * На проде 11.12 у 7 карточек /catalog/tours/* в Product не было description:
 * полного описания у тура нет, а короткое (текст под H1) в разметку не шло.
 * Проверяем поведение сборщика, а не текст исходника.
 */
import { describe, it, expect } from 'vitest';
import { buildTourStructuredData, type TourSeoInput } from '@/lib/seo/tour-structured-data';

const base: TourSeoInput = {
  id: 7,
  title: 'Вулканы Камчатки (4 дня)',
  description: null,
  base_price: '45000',
  operator_name: 'Лагуна Экспедиция',
  activity_type: 'excursion',
};
const opts = { canonicalUrl: 'https://vedarai.ru/catalog/tours/7', siteUrl: 'https://vedarai.ru', activityLabel: 'Экскурсия', availability: null };

function node(tour: TourSeoInput, type: 'Product' | 'TouristTrip') {
  const g = buildTourStructuredData(tour, [], opts) as Record<string, unknown>;
  return (g['@graph'] as Array<Record<string, unknown>>).find(n => n['@type'] === type)!;
}

const SHORT = 'Проживание в спа-отеле «Лагуна» (3 ночи) + трансфер из/в аэропорт(а) + 2 экскурсии с обедами.';

describe('Product.description в JSON-LD тура', () => {
  it('полного описания нет, короткое есть — Product.description = короткое описание тура', () => {
    expect(node({ ...base, short_description: SHORT }, 'Product').description).toBe(SHORT);
  });

  it('то же короткое описание получает TouristTrip', () => {
    expect(node({ ...base, short_description: SHORT }, 'TouristTrip').description).toBe(SHORT);
  });

  it('полное описание есть — оно и остаётся, короткое его не подменяет', () => {
    const full = '<p>Однодневный трек к кратеру.</p>';
    const p = node({ ...base, description: full, short_description: SHORT }, 'Product');
    expect(p.description).toBe('Однодневный трек к кратеру.');
  });

  it('полное описание из одних тегов — берётся короткое, пустая строка не пишется', () => {
    expect(node({ ...base, description: '<p></p>', short_description: SHORT }, 'Product').description).toBe(SHORT);
  });

  it('пусты оба описания — description не появляется и не сочиняется', () => {
    for (const t of [base, { ...base, description: '', short_description: '   ' }]) {
      expect(node(t, 'Product')).not.toHaveProperty('description');
      expect(node(t, 'TouristTrip')).not.toHaveProperty('description');
    }
  });

  it('короткое описание без HTML-тегов', () => {
    const p = node({ ...base, short_description: '<b>Трек</b> к&nbsp;кратеру.'.replace('&nbsp;', ' ') }, 'Product');
    expect(String(p.description)).not.toMatch(/<[^>]+>/);
    expect(p.description).toBe('Трек к кратеру.');
  });

  it('длинное короткое описание режется по лимиту и не посреди слова', () => {
    const long = Array.from({ length: 60 }, (_, i) => `слово${i}`).join(' ');
    const d = String(node({ ...base, short_description: long }, 'Product').description);
    expect(d.length).toBeLessThanOrEqual(400);
    expect(long.startsWith(d.replace(/…$/, ''))).toBe(true);
    const rest = long.slice(d.replace(/…$/, '').length);
    expect(rest === '' || rest.startsWith(' ')).toBe(true);
  });

  it('запас из короткого описания не добавляет цен, наличия и мест в Product', () => {
    const before = node(base, 'Product');
    const after = node({ ...base, short_description: SHORT }, 'Product');
    const strip = (o: Record<string, unknown>) => { const { description: _d, ...rest } = o; return rest; };
    expect(strip(after)).toEqual(strip(before));
  });
});
