// @vitest-environment jsdom
/**
 * Столбцы карточки места на компьютере (слово владельца 28.12 «нужна
 * перелиновка»): под кнопками первого экрана не бывает пустой половины, порядок
 * блоков от разбивки не меняется, ни один блок не теряется.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { PlaceColumns, PlaceColumnItem, PlaceColumnTail } from '@/components/places/PlaceColumns';
import { splitTwoColumns, textHeight } from '@/lib/places/place-columns';

afterEach(cleanup);

function cols(heights: Record<string, number>, besideMax: 1 | 2 = 2) {
  const { container } = render(
    <PlaceColumns besideMax={besideMax}>
      {Object.entries(heights).map(([k, h]) => <PlaceColumnItem key={k} height={h}><p>{k}</p></PlaceColumnItem>)}
      {false}
      <PlaceColumnTail><p>вопросы</p></PlaceColumnTail>
    </PlaceColumns>,
  );
  const col = (n: string) => [...container.querySelectorAll(`[data-place-col="${n}"] p`)].map((p) => p.textContent);
  return { beside: col('beside'), left: col('left'), middle: col('middle'), tail: col('tail'), all: [...container.querySelectorAll('p')].map((p) => p.textContent) };
}

describe('столбцы карточки места', () => {
  it('короткое «О месте» — рядом со снимком и опасности; остальное двумя столбцами ниже', () => {
    const c = cols({ about: 390, safety: 340, video: 690, next: 340, tours: 420, nearby: 360 });
    expect(c).toMatchObject({ beside: ['about', 'safety'], left: ['video', 'next'], middle: ['tours', 'nearby'], tail: ['вопросы'] });
  });

  it('длинное описание стоит рядом со снимком одно, опасности — первыми под снимком', () => {
    const c = cols({ about: 620, safety: 500, next: 250, tours: 420, nearby: 360 });
    expect(c.beside).toEqual(['about']);
    expect(c.left[0]).toBe('safety');
  });

  it('Авачинский перевал: рядом со снимком только «О месте», даже если второй блок поместился бы', () => {
    expect(cols({ about: 100, tours: 100, safety: 100 }, 1).beside).toEqual(['about']);
  });

  it('порядок в HTML — порядок списка, ничего не теряется', () => {
    const keys = { about: 700, safety: 300, video: 690, next: 100, tours: 420, sutochno: 70, nearby: 360 };
    expect(cols(keys).all).toEqual([...Object.keys(keys), 'вопросы']);
  });

  it('разбивка: ближе по высоте; один блок и пустой список не ломают', () => {
    expect(splitTwoColumns([690, 340, 420, 60, 70, 360])).toBe(2);
    expect(splitTwoColumns([320])).toBe(1);
    expect(splitTwoColumns([])).toBe(0);
    expect(textHeight(null)).toBe(0);
    expect(textHeight('  ')).toBe(0);
  });
});
