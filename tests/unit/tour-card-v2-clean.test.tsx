/**
 * Карточка тура — чистый первый экран (макет Эскиза v2, утверждён владельцем
 * 12.12.2026: mockups-v2/01-tour-stalo.html).
 *
 * Держит то, что владелец и Сыщик попросили не терять:
 *  - фото во всю ширину без текста поверх (старый герой с плашкой «Обстановка в
 *    крае» и тёмным скримом ушёл; тест tour-hero-badge-no-overlap удалён — наезжать
 *    больше нечему);
 *  - факты одной строкой, СТРОГО без размера группы (правило владельца 07.11 и
 *    04.12) и без пустых «Сезон: —» / «не указано»;
 *  - цена сразу (tabular-nums), «Входит: …», кнопка 48 px и честная оговорка;
 *  - спокойные ссылки на /weather и /svodka вместо серой плашки «Нет данных»;
 *  - SOS — только в общей шапке (сторож sos-always-reachable не тронут).
 */
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, within, cleanup } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/catalog/tours/100',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/components/layout/Header', () => ({ Header: () => null }));
vi.mock('@/components/layout/Footer', () => ({ Footer: () => null }));
vi.mock('@/components/marketplace/TourReviewForm', () => ({ default: () => null }));
vi.mock('@/components/marketplace/MessageOperatorButton', () => ({ default: () => null }));
vi.mock('@/components/safety/SafetyWarnings', () => ({ default: () => null }));
vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404, json: async () => ({}) })));

import TourDetailClient from '@/app/catalog/tours/[id]/_TourDetailClient';
import { platformAcceptsPayments } from '@/lib/payments/accepting';
import { tourRequestNote } from '@/lib/tours/tour-faq';

afterEach(cleanup);

const PHOTO = 'https://example.test/media/tour-cover.webp';
const TOUR = {
  id: 100, slug: 'lagexp-dukh-kamchatki', title: 'Дух Камчатки',
  description: 'Знакомство с бытом коренного народа.', short_description: 'Корякское стойбище и питомник ездовых собак',
  base_price: '7000', price_old: null, price_unit: 'per_person', activity_type: 'cultural', location_type: 'village',
  location_name: 'Корякское стойбище', latitude: null, longitude: null, meeting_point: null, pickup_type: 'hotel_pickup',
  pickup_details: null, cancellation_policy: null, tour_image: PHOTO, photos: [PHOTO], max_participants: 12,
  min_participants: 2, duration_hours: '3', duration_type: 'single_day', multi_day_count: null, difficulty: null,
  included: ['этническая программа', 'обед'], not_included: null, what_to_bring: null, season_start: null, season_end: null,
  seasonal_only: null, weather_dependent: null, rating: null, review_count: 0, operator_name: 'Лагуна Экспедиция',
  operator_id: 'p-100', operator_contacts: null, operator_photo_credits: { [PHOTO]: 'Лагуна Экспедиция' },
};

const first = () => screen.getByTestId('tour-first-screen');

describe('вес героя', () => {
  /** Копия, которую возьмёт телефон 390 px с плотностью 3: первая не уже нужного. */
  const phoneCopy = (src: string) => {
    render(<TourDetailClient tour={{ ...TOUR, tour_image: src, photos: [src] }} reviews={[]} />);
    const img = within(screen.getByTestId('tour-hero')).getByAltText(TOUR.title) as HTMLImageElement;
    const width = /^\(max-width: 530px\) (\d+)px/.exec(img.sizes);
    const need = (width ? Number(width[1]) : 390 * 0.8) * 3;
    return img.srcset.split(', ').map((c) => parseInt(c.split(' ')[1]!, 10)).find((w) => w >= need);
  };

  it('кадр стоймя вписан по высоте — телефону хватает копии 640; кадр лёжа берёт 960', () => {
    const own = '/api/images/s3/photos/laguna-expedition';
    expect(phoneCopy(`${own}/chasovaya-progulka-cover.jpg`)).toBe(640);
    cleanup();
    expect(phoneCopy(`${own}/konnaya-progulka-cover.jpg`)).toBe(960);
  });
});

describe('фото: во всю ширину, текста поверх нет', () => {
  it('контейнер фото рядом с первым экраном, а не вокруг названия; плашки «Обстановка в крае» нет', () => {
    render(<TourDetailClient tour={TOUR} reviews={[]} />);
    const hero = screen.getByTestId('tour-hero');
    expect(hero.querySelector('h1')).toBeNull();
    expect(within(first()).getByRole('heading', { level: 1 }).textContent).toContain('Дух Камчатки');
    expect(screen.queryByTestId('tour-hero-status')).toBeNull();
    expect(document.body.textContent).not.toContain('Обстановка в крае');
    // На фото — только подпись автора из записи оператора.
    expect(within(hero).getByTestId('tour-photo-credit').textContent).toBe('Фото: Лагуна Экспедиция');
    expect(hero.style.height).toMatch(/clamp\(212px/);
  });

  it('у каждого фото ленты есть имя для читалки экрана и ИИ-агента', () => {
    const photos = [PHOTO, 'https://example.test/media/b.webp', 'https://example.test/media/c.webp'];
    render(<TourDetailClient tour={{ ...TOUR, photos }} reviews={[]} />);
    expect(screen.getAllByRole('button', { name: /^Открыть фото \d/ }).map((b) => b.getAttribute('aria-label')))
      .toEqual(['Открыть фото 2 из 3', 'Открыть фото 3 из 3']);
    const unnamed = screen.getAllByRole('button').filter((b) => !b.getAttribute('aria-label') && !b.textContent?.trim());
    expect(unnamed).toEqual([]);
  });

  it('нет фото — нет и пустого контейнера', () => {
    render(<TourDetailClient tour={{ ...TOUR, tour_image: null, photos: [] }} reviews={[]} />);
    expect(screen.queryByTestId('tour-hero')).toBeNull();
    expect(screen.queryByTestId('tour-photo-credit')).toBeNull();
  });

  it('автора нет в записи — подписи нет (не выдумываем)', () => {
    render(<TourDetailClient tour={{ ...TOUR, operator_photo_credits: null }} reviews={[]} />);
    expect(screen.queryByTestId('tour-photo-credit')).toBeNull();
  });
});

describe('начало тура — в первом экране', () => {
  const START = 'Аэропорт Елизово, вылет в 10:00; сбор за 2 часа до вылета.';
  it.each([
    ['встреча в назначенном месте', { pickup_type: 'meeting_point', pickup_details: START }, `Начало: ${START}`],
    ['прежнее поле без рода', { pickup_type: null, meeting_point: START }, `Начало: ${START}`],
    ['забирают, подробностей нет', {}, 'Начало: Оператор забирает туриста сам.'],
  ])('%s: строка ведёт к блоку, и блок есть', (_n, over, text) => {
    render(<TourDetailClient tour={{ ...TOUR, ...over }} reviews={[]} />);
    const line = within(first()).getByTestId('tour-start-line');
    expect(line.textContent).toBe(text);
    expect(document.querySelectorAll(line.getAttribute('href')!)).toHaveLength(1);
  });

  it('не записано — строки нет', () => {
    render(<TourDetailClient tour={{ ...TOUR, pickup_type: null }} reviews={[]} />);
    expect(screen.queryByTestId('tour-start-line')).toBeNull();
  });
});

describe('факты одной строкой', () => {
  it('«длительность · место», без размера группы, хотя в записи тура он есть', () => {
    render(<TourDetailClient tour={{ ...TOUR, short_description: null }} reviews={[]} />);
    const line = screen.getByTestId('tour-facts').textContent ?? '';
    expect(line).toBe('3 ч · Корякское стойбище');
    // Правило владельца 07.11/04.12: ни числа участников, ни «группа», ни «чел.» в первом экране.
    expect(first().textContent).not.toMatch(/групп|чел\.|участник|\d\s*человек/i);
    expect(first().textContent).not.toMatch(/\b12\s*(?:чел|мест|участ)/i);
  });

  it('пустых полей в строке нет: ни «Сезон: —», ни «не записан», ни «не указано»', () => {
    render(<TourDetailClient tour={{ ...TOUR, location_name: null }} reviews={[]} />);
    const line = screen.getByTestId('tour-facts').textContent ?? '';
    expect(line).toBe('3 ч');
    expect(first().textContent).not.toMatch(/Сезон|не записан|не указан|—\s*$/);
  });

  it('записанный сезон и сложность — в той же строке', () => {
    render(<TourDetailClient tour={{ ...TOUR, season_start: '2027-07-19', season_end: '2027-09-29', difficulty: 'easy', short_description: null }} reviews={[]} />);
    expect(screen.getByTestId('tour-facts').textContent).toBe('3 ч · Лёгкий · 19 июл — 29 сен 2027 · Корякское стойбище');
  });

  it('подпись под названием в HTML целиком (line-clamp только визуально)', () => {
    render(<TourDetailClient tour={TOUR} reviews={[]} />);
    expect(within(first()).getByText('Корякское стойбище и питомник ездовых собак').className).toContain('line-clamp-2');
  });
});

describe('шрифты карточки', () => {
  it('моноширинного нет, а знак рубля не стоит заголовочным: иначе качаются лишние файлы', () => {
    const { container } = render(<TourDetailClient tour={{ ...TOUR, what_to_bring: ['тёплая куртка'] }} reviews={[]} />);
    const styled = [...container.querySelectorAll<HTMLElement>('[style*="font-family"]')];
    expect(styled.length).toBeGreaterThan(5);
    expect(styled.filter((e) => /jetbrains|mono/i.test(e.style.fontFamily)).map((e) => e.textContent)).toEqual([]);
    const ruble = styled.filter((e) => e.textContent?.includes('₽') && e.children.length === 0);
    expect(ruble.length).toBeGreaterThan(0);
    expect(ruble.filter((e) => /playfair/.test(e.style.fontFamily)).map((e) => e.textContent)).toEqual([]);
  });
});

describe('цена, состав, заявка', () => {
  it('цена с tabular-nums, «Входит: …», синяя кнопка 48 px на #booking и оговорка', () => {
    render(<TourDetailClient tour={TOUR} reviews={[]} />);
    const decision = screen.getByTestId('tour-decision');
    expect(decision.className).toContain('lg:hidden');
    const price = within(decision).getByText(/7\s?000/);
    expect(price.className).toContain('tabular-nums');
    expect(screen.getByTestId('tour-included-line').textContent).toBe('Входит: этническая программа, обед');
    const cta = within(decision).getByRole('link', { name: 'Оставить заявку' });
    expect(cta.getAttribute('href')).toBe('#booking');
    expect(cta.className).toContain('ds-btn-primary');
    expect((cta as HTMLElement).style.minHeight).toBe('48px');
    expect(within(decision).getByText(tourRequestNote(platformAcceptsPayments()))).toBeTruthy();
  });

  it('состава много — первые четыре и ссылка «ещё N» на полный список', () => {
    const included = ['а', 'б', 'в', 'г', 'д', 'е'];
    render(<TourDetailClient tour={{ ...TOUR, included }} reviews={[]} />);
    const line = screen.getByTestId('tour-included-line');
    expect(line.textContent).toBe('Входит: а, б, в, г · ещё 2');
    expect(within(line).getByRole('link', { name: 'ещё 2' }).getAttribute('href')).toBe('#included');
    expect(document.getElementById('included')).not.toBeNull();
  });

  it('состава нет — строки «Входит» нет', () => {
    render(<TourDetailClient tour={{ ...TOUR, included: null }} reviews={[]} />);
    expect(screen.queryByTestId('tour-included-line')).toBeNull();
  });

  it('оговорка честная в обоих режимах оплаты', () => {
    expect(tourRequestNote(false)).toBe('Заявка — не бронь · оплату Ведар не берёт, дату подтверждает оператор');
    expect(tourRequestNote(true)).toBe('Заявка — не бронь · дату подтверждает оператор, оплата только после подтверждения');
  });
});

describe('вместо «Нет данных» — спокойные ссылки', () => {
  it('«Перед выездом: погода и сводка по Камчатке» ведут на /weather и /svodka', () => {
    render(<TourDetailClient tour={TOUR} reviews={[]} />);
    const pre = screen.getByTestId('tour-pre-trip');
    expect(within(pre).getByRole('link', { name: 'погода' }).getAttribute('href')).toBe('/weather');
    expect(within(pre).getByRole('link', { name: 'сводка по Камчатке' }).getAttribute('href')).toBe('/svodka');
    expect(document.body.textContent).not.toMatch(/Нет данных/i);
  });
});

describe('крошки и FAQ', () => {
  it('крошки — настоящие ссылки', () => {
    render(<TourDetailClient tour={TOUR} reviews={[]} />);
    const nav = screen.getByRole('navigation', { name: 'Хлебные крошки' });
    const hrefs = within(nav).getAllByRole('link').map((a) => a.getAttribute('href'));
    expect(hrefs).toEqual(['/', '/catalog', '/catalog?activity_type=cultural']);
  });

  it('FAQ свёрнут на нативном <details>, а FAQPage один', () => {
    const { container } = render(<TourDetailClient tour={TOUR} reviews={[]} />);
    const faq = screen.getByTestId('faq-section');
    const details = faq.querySelectorAll('details');
    expect(details.length).toBeGreaterThan(2);
    for (const d of details) expect(d.hasAttribute('open')).toBe(false);
    const ld = [...container.querySelectorAll('script[type="application/ld+json"]')]
      .filter((s) => JSON.parse(s.textContent ?? '{}')['@type'] === 'FAQPage');
    expect(ld).toHaveLength(1);
  });
});

describe('SOS и service worker', () => {
  it('service worker не тронут этой правкой (precache /emergency и офлайн-SOS остаются)', () => {
    const sw = readFileSync(join(process.cwd(), 'public/sw.js'), 'utf-8');
    expect(sw).toContain('/emergency');
  });
});
