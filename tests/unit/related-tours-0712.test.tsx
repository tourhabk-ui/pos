/**
 * «Похожие туры» на карточке тура (слово владельца 07.12, спецификация Эскиза).
 *
 * Держит:
 *   - отбор: место → маршрут → вид, сезон — довесок, затем стабильно по id;
 *   - сам тур не попадает; не больше двух туров одного оператора; всего четыре;
 *   - меньше двух кандидатов — блока нет;
 *   - рендер: H2 «Похожие туры», обычные <a href> на карточки, строка
 *     «оператор · вид · длительность», без цен, размера группы и сравнений;
 *   - блок стоит после сетки с формой #booking, до «Последняя правка».
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { pickRelatedTours, relatedSeasonOver, relatedTier, seasonOverlap, type RelatedCandidate, type RelatedProbe } from '@/lib/tours/related-pick';
import { relatedMeta, toRelatedItems } from '@/lib/tours/related-tours';
import { RelatedTours } from '@/components/tours/RelatedTours';

const probe: RelatedProbe = { id: '10', activityType: 'volcano', mainPlaceId: 'place-a', routeId: 'route-r', seasonStart: '2026-06-01', seasonEnd: '2026-09-30' };

const c = (id: string, over: Partial<RelatedCandidate> = {}): RelatedCandidate => ({
  id, slug: `t-${id}`, title: `Тур ${id}`, partnerId: `op-${id}`, operatorName: `Оператор ${id}`,
  activityType: null, mainPlaceId: null, routeId: null, seasonStart: null, seasonEnd: null, ...over,
});

describe('pickRelatedTours — отбор', () => {
  it('приоритет: место, затем маршрут, затем вид; несовпавшие не берутся', () => {
    const out = pickRelatedTours(probe, [
      c('5', { activityType: 'volcano' }),
      c('4', { routeId: 'route-r' }),
      c('3', { mainPlaceId: 'place-a' }),
      c('2', { activityType: 'fishing' }),
    ]);
    expect(out.map((x) => x.id)).toEqual(['3', '4', '5']);
  });

  it('сам тур не попадает, даже если совпадает всем', () => {
    const out = pickRelatedTours(probe, [c('10', { mainPlaceId: 'place-a' }), c('11', { mainPlaceId: 'place-a' }), c('12', { mainPlaceId: 'place-a' })]);
    expect(out.map((x) => x.id)).not.toContain('10');
    expect(out).toHaveLength(2);
  });

  it('не больше двух туров одного оператора; всего не больше четырёх', () => {
    const many = ['21', '22', '23', '24', '25', '26'].map((id) => c(id, { mainPlaceId: 'place-a', partnerId: 'laguna' }));
    const others = ['31', '32', '33'].map((id) => c(id, { activityType: 'volcano' }));
    const out = pickRelatedTours(probe, [...many, ...others]);
    expect(out.filter((x) => x.partnerId === 'laguna')).toHaveLength(2);
    expect(out).toHaveLength(4);
    expect(out.map((x) => x.id)).toEqual(['21', '22', '31', '32']);
  });

  it('меньше двух кандидатов — пусто (блока нет)', () => {
    expect(pickRelatedTours(probe, [c('3', { mainPlaceId: 'place-a' })])).toEqual([]);
    expect(pickRelatedTours(probe, [])).toEqual([]);
    expect(pickRelatedTours(probe, [c('2', { activityType: 'fishing' }), c('3', { activityType: 'rafting' })])).toEqual([]);
  });

  it('сезон — довесок внутри уровня, затем стабильно по id (числом, не строкой)', () => {
    // now внутри сезона тура 50, иначе он выпал бы как season_over.
    const mid = new Date('2026-07-15T12:00:00Z');
    const out = pickRelatedTours(probe, [
      c('100', { activityType: 'volcano' }),
      c('9', { activityType: 'volcano' }),
      c('50', { activityType: 'volcano', seasonStart: '2026-07-01', seasonEnd: '2026-08-31' }),
    ], mid);
    expect(out.map((x) => x.id)).toEqual(['50', '9', '100']);
    // Порядок не зависит от порядка входа — нет жребия.
    const again = pickRelatedTours(probe, [c('9', { activityType: 'volcano' }), c('50', { activityType: 'volcano', seasonStart: '2026-07-01', seasonEnd: '2026-08-31' }), c('100', { activityType: 'volcano' })], mid);
    expect(again.map((x) => x.id)).toEqual(['50', '9', '100']);
  });

  it('туры с закончившимся сезоном (catalogAvailability = season_over) не кандидаты', () => {
    const now = new Date('2026-12-07T00:00:00Z');
    const over = c('41', { activityType: 'volcano', seasonStart: '2026-06-01', seasonEnd: '2026-08-31' });
    const open = c('42', { activityType: 'volcano', seasonStart: '2026-06-01', seasonEnd: '2027-09-30' });
    const unknown = c('43', { activityType: 'volcano' }); // сезона нет — on_request, не отбрасываем
    const stillDates = c('44', { activityType: 'volcano', seasonStart: '2026-06-01', seasonEnd: '2026-08-31', hasAvailability: true });
    const weekLeft = c('45', { activityType: 'volcano', seasonStart: '2026-06-01', seasonEnd: '2026-12-10', durationType: 'multi_day', multiDayCount: 7 });
    expect(relatedSeasonOver(over, now)).toBe(true);
    expect(relatedSeasonOver(open, now)).toBe(false);
    expect(relatedSeasonOver(unknown, now)).toBe(false);
    expect(relatedSeasonOver(stillDates, now)).toBe(false);
    expect(relatedSeasonOver(weekLeft, now)).toBe(true);
    const out = pickRelatedTours(probe, [over, open, unknown, stillDates, weekLeft], now);
    expect(out.map((x) => x.id)).toEqual(['42', '44', '43']);
    // После отсева меньше двух живых — блока нет.
    expect(pickRelatedTours(probe, [over, weekLeft, open], now)).toEqual([]);
  });

  it('уровень и сезон по отдельности', () => {
    expect(relatedTier(probe, c('1', { mainPlaceId: 'place-a', activityType: 'fishing' }))).toBe(3);
    expect(relatedTier({ ...probe, mainPlaceId: null }, c('1', { mainPlaceId: null }))).toBe(0);
    expect(seasonOverlap(probe, c('1', { seasonStart: '2026-10-01', seasonEnd: '2026-12-31' }))).toBe(0);
    expect(seasonOverlap(probe, c('1'))).toBe(0);
    expect(seasonOverlap({ seasonStart: new Date(2026, 5, 1), seasonEnd: new Date(2026, 8, 30) }, c('1', { seasonStart: '2026-09-30', seasonEnd: '2026-10-10' }))).toBe(1);
  });
});

describe('строка под названием', () => {
  it('оператор · вид · длительность; длительность только записанная', () => {
    expect(relatedMeta(c('1', { operatorName: 'Лагуна Экспедиция', activityType: 'thermal', durationHours: 6 }))).toMatch(/^Лагуна Экспедиция · [а-яё].* · 6 ч$/);
    expect(relatedMeta(c('1', { operatorName: 'Лагуна Экспедиция' }))).toBe('Лагуна Экспедиция');
  });
});

describe('RelatedTours — серверный рендер', () => {
  const items = toRelatedItems([
    c('1', { operatorName: 'Андрей Запорожец', activityType: 'volcano', multiDayCount: 2, durationType: 'multi_day' }),
    c('2', { slug: null, operatorName: 'Край Вулканов', activityType: 'volcano' }),
  ]);

  it('H2 и обычные ссылки на карточки туров', () => {
    const html = renderToStaticMarkup(<RelatedTours items={items} />);
    expect(html).toMatch(/<h2[^>]*>Похожие туры<\/h2>/);
    expect(html).toContain('href="/catalog/tours/t-1"');
    expect(html).toContain('href="/catalog/tours/2"');
    expect((html.match(/<a /g) ?? []).length).toBe(2);
    expect(html).not.toMatch(/<button|onclick/i);
    expect(html).toContain('min-h-[44px]');
    expect(html).toContain('lg:grid-cols-2');
  });

  it('без цен, размера группы и сравнений', () => {
    const text = renderToStaticMarkup(<RelatedTours items={items} />).replace(/<[^>]+>/g, ' ');
    expect(text).not.toMatch(/₽|руб|цена|от \d/i);
    expect(text).not.toMatch(/человек|чел\.|групп/i);
    expect(text).not.toMatch(/дешевле|лучше|выгодн|альтернатив/i);
  });

  it('меньше двух или нет данных — пусто', () => {
    expect(renderToStaticMarkup(<RelatedTours items={items.slice(0, 1)} />)).toBe('');
    expect(renderToStaticMarkup(<RelatedTours items={null} />)).toBe('');
    expect(renderToStaticMarkup(<RelatedTours items={[]} />)).toBe('');
  });
});

describe('место блока на карточке', () => {
  const SRC = readFileSync(join(process.cwd(), 'app/catalog/tours/[id]/_TourDetailClient.tsx'), 'utf-8');
  const PAGE = readFileSync(join(process.cwd(), 'app/catalog/tours/[id]/page.tsx'), 'utf-8');

  it('после сетки с формой #booking и до «Последняя правка»', () => {
    const booking = SRC.indexOf('id="booking"');
    const asideEnd = SRC.indexOf('</aside>', booking);
    const related = SRC.indexOf('{relatedTours}');
    const modified = SRC.indexOf('<RecordModified');
    expect(booking).toBeGreaterThan(0);
    expect(related).toBeGreaterThan(asideEnd);
    expect(related).toBeLessThan(modified);
  });

  it('страница грузит блок серверным загрузчиком и отдаёт серверный компонент', () => {
    expect(PAGE).toMatch(/loadRelatedTours\(/);
    expect(PAGE).toMatch(/relatedTours=\{<RelatedTours items=\{related\} \/>\}/);
  });

  it('загрузчик идёт через шлюз витрины и не читает цену и размер группы', () => {
    const L = readFileSync(join(process.cwd(), 'lib/tours/related-tours.ts'), 'utf-8');
    expect(L).toMatch(/\$\{publicTourSql\('ot'\)\}/);
    expect(L).toMatch(/\$\{hasAvailabilitySql\(\)\}/);
    expect(L).not.toMatch(/base_price|max_participants|min_participants/);
  });
});
