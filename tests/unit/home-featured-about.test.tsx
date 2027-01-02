/**
 * Крупная карточка тура на десктопной главной рассказывает о туре словами
 * оператора (владелец 24.12: «тур главный с очень коротким описанием»).
 * Держит вызовом отбор текста и рендером — что он виден в карточке.
 */
import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Plate } from '@/app/_home/data';
import { DeskTours } from '@/components/homepage/desk/DeskTours';
import { featuredAbout, FEATURED_ABOUT_MAX } from '@/lib/home/featured-about';

const SHORT = 'Погрузитесь в мир настоящей Камчатки.';

describe('featuredAbout', () => {
  it('целые абзацы, последний — по предложению, не длиннее предела', () => {
    const long = `${'Собаки ждут гостей у ворот. '.repeat(40)}`;
    const got = featuredAbout(`Вас ждёт встреча с оленями.\n${long}`, SHORT)!;
    expect(got.startsWith('Вас ждёт встреча с оленями.\n\nСобаки ждут')).toBe(true);
    expect(got.endsWith('ворот.')).toBe(true);
    expect(got.length).toBeLessThanOrEqual(FEATURED_ABOUT_MAX + 2);
  });
  it('короткую строку второй раз не повторяет', () => {
    expect(featuredAbout(`${SHORT} Приезжайте к нам.`, SHORT)).toBe('Приезжайте к нам.');
    expect(featuredAbout(SHORT, SHORT)).toBeNull();
  });
  it('пункты остаются строками, «Вас ждёт:» без пунктов не остаётся', () => {
    expect(featuredAbout('Вас ждёт:\n• чай в яранге\n• обед', null)).toBe('Вас ждёт:\n• чай в яранге\n• обед');
    expect(featuredAbout(`Едем к морю.\nЧто вас ждёт:\n• ${'песок '.repeat(200)}`, null)).toBe('Едем к морю.');
  });
  it('текст без точек режется по слову с многоточием', () => {
    const got = featuredAbout('слово '.repeat(300), null)!;
    expect(got.endsWith('слово…')).toBe(true);
  });
  it('полного описания нет — null, а не выдумка', () => {
    expect(featuredAbout(null, SHORT)).toBeNull();
    expect(featuredAbout('  \n ', SHORT)).toBeNull();
  });
});

const plate = (over: Partial<Plate>): Plate => ({
  id: '99', slug: 'oleni', kind: 'tour', title: 'В гости к северным оленям', description: SHORT,
  imageUrl: '/x.jpg', priceFrom: 11000, category: 'tour', locationType: null, volcanoStatus: null,
  priceUnit: null, operatorName: 'Лагуна Экспедиция', operatorSlug: null, operatorPublic: null,
  durationType: null, multiDayCount: null, durationHours: 3, cancellationPolicy: null,
  partnerId: 'p', nearestFreeDate: null, anyDayOpen: null, acceptsAnyDate: false, availability: 'dates',
  ...over,
} as Plate);

describe('крупная карточка', () => {
  it('рассказ виден вместе с короткой строкой', () => {
    const html = renderToStaticMarkup(<DeskTours plates={[plate({ about: 'Собаки ждут гостей.' })]} total={1} />);
    expect(html).toContain('Собаки ждут гостей.');
    expect(html).toContain(SHORT);
  });
  it('рассказа нет — карточка прежняя', () => {
    const html = renderToStaticMarkup(<DeskTours plates={[plate({ about: null })]} total={1} />);
    expect(html).toContain(SHORT);
    expect(html).not.toContain('whitespace-pre-line');
  });
  it('телефону — копия снимка меньше 1280, компьютеру — 1280', () => {
    const imageUrl = '/api/images/s3/photos/laguna-expedition/konnaya-progulka-cover.jpg';
    const html = renderToStaticMarkup(<DeskTours plates={[plate({ imageUrl })]} total={1} />);
    expect(html).toContain(`${imageUrl}.960.webp 960w`);
    expect(html).toContain('sizes="(max-width: 767px) calc(100vw - 32px), (max-width: 1023px) 800px, 1280px"');
  });
});
