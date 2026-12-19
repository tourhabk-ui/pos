import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ToursForQuery } from '@/components/search/ToursForQuery';

const tours = [
  { id: 1, slug: 'a', title: 'Тур А', operator_name: null, activity_type: 'jeep_safari', base_price: 7000 },
  { id: 2, slug: 'b', title: 'Тур Б', operator_name: null, activity_type: 'hiking', base_price: 5000 },
];

// 19.12 владелец: «Оставить туры сверху, но свернуть в компактную строку».
describe('ToursForQuery collapsed', () => {
  it('свёрнут в <details> без open, карточки остаются в HTML', () => {
    const html = renderToStaticMarkup(<ToursForQuery q="пляж" state={{ status: 'ok', tours }} collapsed />);
    expect(html).toMatch(/^<details/);
    expect(html).not.toMatch(/<details[^>]*\sopen/);
    expect(html).toContain('Туры по запросу');
    expect(html).toContain('2 тура');
    expect(html).toContain('от 5');
    expect(html).toContain('Тур А');
    expect(html).toContain('В каталоге');
  });
  it('без collapsed — прежний раскрытый блок', () => {
    const html = renderToStaticMarkup(<ToursForQuery q="пляж" state={{ status: 'ok', tours }} />);
    expect(html).toMatch(/^<section/);
    expect(html).not.toContain('<details');
  });
});
