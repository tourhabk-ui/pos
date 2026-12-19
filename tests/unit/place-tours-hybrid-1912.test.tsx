/**
 * Гибридный редизайн блока туров (#tours) на /places/[slug] (слово владельца 19.12):
 *  - 1–2 тура → Вариант А (компактное сравнение);
 *  - 3+ туров → Вариант Б (горизонтальная карусель с подглядыванием и точками);
 *  - старый tour-compare и размер группы убраны с /places/avachinskij-pereval;
 *  - валидный SSR HTML со всеми ссылками /catalog/tours/... и /operators/..., без nested <a>.
 */
import React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup, fireEvent } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import PlaceTours from '@/components/places/PlaceTours';
import type { PlaceTour } from '@/components/places/types';
import { PLACE_TOURS_SQL, toPlaceTourOffer } from '@/lib/places/place-tours';
import { toPlaceTour } from '@/lib/places/place-detail';

afterEach(cleanup);

const DAY = '2026-12-19';

const mkTour = (over: Partial<PlaceTour> & Pick<PlaceTour, 'id' | 'title'>): PlaceTour => ({
  slug: `tour-${over.id}`,
  basePrice: 15000,
  priceUnit: 'per_person',
  durationType: 'day',
  multiDayCount: null,
  durationHours: 12,
  seasonStart: null,
  seasonEnd: null,
  nearestFreeDate: null,
  anyDayOpen: null,
  keepsSchedule: false,
  partnerId: `p-${over.id}`,
  operatorName: `Компания ${over.id}`,
  operatorSlug: `op-${over.id}`,
  operatorPublic: true,
  partnerVerified: null,
  imageUrl: `https://s3.twcstorage.ru/test/${over.id}.jpg`,
  photoCredit: null,
  linkKind: 'main_place',
  ...over,
});

describe('Гибридное переключение 1–2 тура (Вариант А) vs 3+ туров (Вариант Б)', () => {
  it('1 тур → Вариант А (compact) с превью 78×78, монограммой и ценой', () => {
    const t1 = mkTour({
      id: '1',
      title: 'Восхождение на Авачинский вулкан',
      basePrice: 18000,
      durationHours: 13,
      seasonStart: '2027-07-01',
      seasonEnd: '2027-09-30',
      operatorName: 'Андрей Запорожец',
      operatorSlug: 'andrey-zaporozhets',
    });
    const { container } = render(<PlaceTours tours={[t1]} state="ok" day={DAY} placeName="Авачинский вулкан" />);
    expect(container.querySelector('[data-tours-variant="compact"]')).not.toBeNull();
    expect(container.querySelector('[data-tours-variant="carousel"]')).toBeNull();
    expect(container.querySelectorAll('[data-tour-card="compact"]')).toHaveLength(1);
    expect(container.querySelector('[data-min-price-pill]')?.textContent).toMatch(/от 18\s000 ₽/);
    // Сезон не обрезает «июля» до «июл»
    expect(container.textContent).toContain('По заявке · 1 июля — 30 сен 2027');
    expect(container.textContent).not.toMatch(/\bиюл\b/);
    // Без вложенных <a>
    expect(container.querySelectorAll('a a')).toHaveLength(0);
    // Ссылки на тур и оператора
    const hrefs = [...container.querySelectorAll('a')].map((a) => a.getAttribute('href'));
    expect(hrefs).toEqual(['/catalog/tours/tour-1', '/operators/andrey-zaporozhets']);
  });

  it('2 тура → Вариант А (compact)', () => {
    const tours = [
      mkTour({ id: '1', title: 'Вулкан Горелый', basePrice: 15000, nearestFreeDate: '2027-07-15', keepsSchedule: true }),
      mkTour({ id: '2', title: 'Горелый и пещеры', basePrice: 17000 }),
    ];
    const { container } = render(<PlaceTours tours={tours} state="ok" day={DAY} placeName="Вулкан Горелый" />);
    expect(container.querySelector('[data-tours-variant="compact"]')).not.toBeNull();
    expect(container.querySelectorAll('[data-tour-card="compact"]')).toHaveLength(2);
    expect(container.querySelector('[data-min-price-pill]')?.textContent).toMatch(/от 15\s000 ₽/);
    expect(container.textContent).toContain('15 июля 2027');
    expect(container.textContent).toContain('Дата по заявке');
    expect(container.querySelectorAll('a a')).toHaveLength(0);
  });

  it('3 и 4 тура → Вариант Б (carousel) с лентой 264px, точками и подписью автора только где есть', () => {
    const tours = [
      mkTour({ id: '1', title: 'Курильское 3 дня', basePrice: 95000, durationType: 'multi_day', multiDayCount: 3, durationHours: null, nearestFreeDate: '2027-07-19', keepsSchedule: true, photoCredit: 'Фото: Андрей Запорожец' }),
      mkTour({ id: '2', title: 'Курильское 4 дня', basePrice: 125000, durationType: 'multi_day', multiDayCount: 4, durationHours: null, photoCredit: null }),
      mkTour({ id: '3', title: 'Курильское вертолёт', basePrice: 105000, durationHours: 5 }),
      mkTour({ id: '4', title: 'Автотур Курильское', basePrice: 150000, durationType: 'multi_day', multiDayCount: 7, durationHours: null }),
    ];
    const { container } = render(<PlaceTours tours={tours} state="ok" day={DAY} placeName="Курильское озеро" />);
    expect(container.querySelector('[data-tours-variant="carousel"]')).not.toBeNull();
    expect(container.querySelector('[data-tours-variant="compact"]')).toBeNull();
    expect(container.querySelectorAll('[data-tour-card="carousel"]')).toHaveLength(4);
    expect(container.querySelector('[data-min-price-pill]')?.textContent).toMatch(/от 95\s000 ₽/);
    // Подпись автора только там, где реально записана
    const credits = [...container.querySelectorAll('[data-tour-photo-credit]')];
    expect(credits).toHaveLength(1);
    expect(credits[0]?.textContent).toBe('Фото: Андрей Запорожец');
    // Точки-индикаторы кликабельны и переключают aria-current
    const dots = [...container.querySelectorAll('[data-carousel-dots] button')];
    expect(dots).toHaveLength(4);
    expect(dots[0]?.getAttribute('aria-current')).toBe('true');
    fireEvent.click(dots[2]!);
    expect(dots[2]?.getAttribute('aria-current')).toBe('true');
    expect(dots[0]?.getAttribute('aria-current')).toBeNull();
    // Без вложенных <a>
    expect(container.querySelectorAll('a a')).toHaveLength(0);
    // Не использует слово «бесплатно» и не выводит размер группы
    expect(container.textContent).not.toMatch(/бесплатно/i);
    expect(container.textContent).not.toMatch(/Группа:\s*до/i);
  });

  it('если ни у одного тура нет цены — пилюля минимальной цены не рендерится', () => {
    const tours = [
      mkTour({ id: '1', title: 'Тур без цены 1', basePrice: null }),
      mkTour({ id: '2', title: 'Тур без цены 2', basePrice: null }),
    ];
    const { container } = render(<PlaceTours tours={tours} state="ok" day={DAY} placeName="Место" />);
    expect(container.querySelector('[data-min-price-pill]')).toBeNull();
    expect(container.textContent).toContain('цена не указана');
    expect(container.textContent).not.toMatch(/от\s+0\s*₽/);
    expect(container.textContent).not.toMatch(/бесплатно/i);
  });

  it('SSR HTML содержит все реальные ссылки /catalog/tours/... и /operators/... для 1–2 и 3+ туров', () => {
    const three = [1, 2, 3].map((i) => mkTour({
      id: String(i),
      slug: `kuril-${i}`,
      title: `Тур ${i}`,
      operatorSlug: `operator-${i}`,
      operatorPublic: true,
    }));
    const html = renderToString(<PlaceTours tours={three} state="ok" day={DAY} placeName="Курильское озеро" />);
    for (const i of [1, 2, 3]) {
      expect(html).toContain(`href="/catalog/tours/kuril-${i}"`);
      expect(html).toContain(`href="/operators/operator-${i}"`);
    }
    expect(html).toContain('data-tours-variant="carousel"');
    expect(html).toContain('data-order-note');
  });

  it('загрузчик читает partners.gallery_credits и формирует photoCredit только при наличии записи', () => {
    expect(PLACE_TOURS_SQL).toContain('partner_gallery_credits');
    const url = 'https://s3.twcstorage.ru/p/1.jpg';
    const withCredit = toPlaceTourOffer({
      id: '1',
      title: 'Тур',
      image_url: url,
      partner_gallery_credits: { [url]: 'Андрей Запорожец' },
    });
    expect(withCredit.photoCredit).toBe('Фото: Андрей Запорожец');
    expect(toPlaceTour(withCredit).photoCredit).toBe('Фото: Андрей Запорожец');

    const withoutCredit = toPlaceTourOffer({
      id: '2',
      title: 'Тур',
      image_url: url,
      partner_gallery_credits: {},
    });
    expect(withoutCredit.photoCredit).toBeNull();
  });
});

describe('Авачинский перевал: старый tour-compare и размер группы убраны', () => {
  const readSrc = (rel: string) => readFileSync(join(process.cwd(), rel), 'utf-8');

  it('PlaceFirstSample.tsx, _PlaceDetailClient.tsx и page.tsx не содержат tour-compare и groupSizeWords', () => {
    const sample = readSrc('components/places/PlaceFirstSample.tsx');
    const client = readSrc('app/places/[id]/_PlaceDetailClient.tsx');
    const page = readSrc('app/places/[id]/page.tsx');

    expect(sample).not.toContain('tour-compare');
    expect(sample).not.toContain('AvachTourCompare');
    expect(sample).not.toContain('groupSizeWords');
    expect(sample).not.toMatch(/Группа:/);

    expect(client).not.toContain('AvachTourCompare');
    expect(client).not.toContain('usePlaceFirstGroupSizes');
    expect(client).not.toContain('tour-compare');

    expect(page).not.toContain('loadPlaceTourGroupSizes');
    expect(page).not.toContain('PlaceFirstGroupSizesProvider');
  });

  it('PlaceTours.tsx не выводит размер группы и слово «бесплатно»', () => {
    const src = readSrc('components/places/PlaceTours.tsx');
    expect(src).not.toMatch(/Группа:|max_participants|groupSize/i);
    expect(src).not.toMatch(/бесплатно/i);
  });
});

describe('Регрессии (Bugbot): единицы цены, копейки, записанный сезон', () => {
  it('per_day_per_person и неизвестная единица не теряются, копейки не округляются', () => {
    const tours = [
      mkTour({ id: 'd1', title: 'Дневной тур', basePrice: 12500.5, priceUnit: 'per_day_per_person' }),
      mkTour({ id: 'u1', title: 'Тур без единицы', basePrice: 9000, priceUnit: null }),
    ];
    const { container } = render(<PlaceTours tours={tours} state="ok" day={DAY} placeName="Место" />);
    expect(container.textContent).toContain('/ чел. в день');
    expect(container.textContent).toContain('единица не указана');
    expect(container.textContent).toMatch(/12\s500,5 ₽/);
    expect(container.querySelector('[data-min-price-pill]')?.textContent).toMatch(/от 12\s500,5 ₽ \/ чел\. в день/);
  });

  it('пилюля минимальной цены не смешивает per_tour и per_person', () => {
    const tours = [
      mkTour({ id: 'g1', title: 'Групповой', basePrice: 8000, priceUnit: 'per_tour' }),
      mkTour({ id: 'p1', title: 'С человека', basePrice: 15000, priceUnit: 'per_person' }),
    ];
    const { container } = render(<PlaceTours tours={tours} state="ok" day={DAY} placeName="Место" />);
    expect(container.querySelector('[data-min-price-pill]')?.textContent).toMatch(/от 15\s000 ₽ \/ чел\./);
  });

  it('сезон многодневного тура показывает записанные seasonStart..seasonEnd, не обрезанный last departure', () => {
    const t = mkTour({
      id: 'm1',
      title: 'Многодневный',
      durationType: 'multi_day',
      multiDayCount: 5,
      durationHours: null,
      seasonStart: '2027-07-01',
      seasonEnd: '2027-09-30',
    });
    const { container } = render(<PlaceTours tours={[t]} state="ok" day="2027-07-10" placeName="Место" />);
    expect(container.textContent).toContain('По заявке · 1 июля — 30 сен 2027');
  });
});
