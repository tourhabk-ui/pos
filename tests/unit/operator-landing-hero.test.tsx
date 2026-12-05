/**
 * Первый экран страницы компании /operators/[slug] (задание Фло 05.12,
 * шаблон лендинга гида без своего сайта; слово владельца 04.12 «Да,
 * передавай Фло»). Часть 1 из четырёх.
 *
 * Сторож судит поведение: плитки — вызовом на граничных данных, экран —
 * рендером страницы с данными из подставной базы. Что держится:
 *   - нет значка «Проверенный оператор», даже у проверенной компании; отметка
 *     реестра — по данным, как прежде;
 *   - плитки из туров: число, цена «от» в одной единице, сезон из дат — без
 *     размера группы и числа людей;
 *   - одна кнопка заявки и оговорка «Заявка — не бронь»; «Оплата — напрямую»
 *     говорится, только пока Ведар оплату не принимает;
 *   - подпись автора под снимком — только записанная;
 *   - длинное описание — под первым экраном, не в нём.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';

const dbQuery = vi.fn();
const acceptsPayments = vi.fn(() => false);
vi.mock('@/lib/database', () => ({ query: (...a: unknown[]) => dbQuery(...a) }));
vi.mock('@/lib/db-pool', () => ({ pool: { query: vi.fn() } }));
vi.mock('@/components/layout/Header', () => ({ Header: () => null }));
vi.mock('@/components/operators/OperatorLeadForm', () => ({ OperatorLeadForm: () => null }));
vi.mock('@/lib/payments/accepting', () => ({ platformAcceptsPayments: () => acceptsPayments() }));

import { landingHeroTiles, landingPriceFrom, landingSeasonText, landingHeroLine } from '@/lib/operators/landing-hero';

const tour = (over: Partial<Record<string, unknown>> = {}) => ({
  id: '1', slug: 'tur', title: 'Тур', short_description: null, base_price: '13000', price_unit: 'per_person',
  duration_type: 'day', multi_day_count: null, season_start: '01.07.2026', season_end: '30.09.2026',
  photos: null, tour_image: null, ...over,
}) as {
  id: string; slug: string; title: string; short_description: null; base_price: string | null; price_unit: string | null;
  duration_type: string; multi_day_count: null; season_start: string | null; season_end: string | null;
  photos: null; tour_image: null;
};

describe('плитки первого экрана — из туров компании', () => {
  it('сезон: один отрезок, через Новый год, два отрезка, круглый год, нет дат', () => {
    expect(landingSeasonText([tour()])).toBe('июль–сентябрь');
    expect(landingSeasonText([tour({ season_start: '01.12.2026', season_end: '31.03.2027' })])).toBe('декабрь–март');
    expect(landingSeasonText([
      tour({ season_start: '01.06.2026', season_end: '31.08.2026' }),
      tour({ season_start: '01.12.2026', season_end: '28.02.2027' }),
    ])).toBe('июнь–август, декабрь–февраль');
    expect(landingSeasonText([tour({ season_start: '01.01.2026', season_end: '31.12.2026' })])).toBe('круглый год');
    expect(landingSeasonText([tour({ season_start: '15.08.2026', season_end: '20.08.2026' })])).toBe('август');
    expect(landingSeasonText([tour({ season_start: null, season_end: null })])).toBeNull();
    expect(landingSeasonText([tour({ season_start: '30.09.2026', season_end: '01.07.2026' })])).toBeNull();
  });

  it('цена: «от» только у разных цен; за человека — первой; разные единицы без неё — плитки нет', () => {
    expect(landingPriceFrom([tour()])).toEqual({ value: '13 000 ₽', caption: 'за человека' });
    expect(landingPriceFrom([tour(), tour({ base_price: '9000' })])?.value).toBe('от 9 000 ₽');
    expect(landingPriceFrom([tour(), tour({ base_price: '13000' })])?.value).toBe('13 000 ₽');
    // Цена за группу ниже — но сравнивать её с ценой за человека нельзя.
    expect(landingPriceFrom([tour(), tour({ base_price: '5000', price_unit: 'per_tour' })])?.value).toBe('13 000 ₽');
    expect(landingPriceFrom([tour({ price_unit: 'per_tour' }), tour({ base_price: '1000', price_unit: 'per_day_per_person' })])).toBeNull();
    expect(landingPriceFrom([tour({ base_price: null }), tour({ base_price: '0' })])).toBeNull();
  });

  it('три плитки без числа людей; без туров — пусто', () => {
    const tiles = landingHeroTiles([tour(), tour({ base_price: '20000' })]);
    expect(tiles.map((t) => t.caption)).toEqual(['тура', 'за человека', 'сезон']);
    expect(JSON.stringify(tiles)).not.toMatch(/чел\.|человек в|в машине|групп/);
    expect(landingHeroTiles([])).toEqual([]);
  });

  it('строка героя — только короткое описание; длинное не режется и не повторяется', () => {
    expect(landingHeroLine(' Вожу на вулканы ', 'Длинно')).toEqual({ line: 'Вожу на вулканы', about: 'Длинно' });
    expect(landingHeroLine(null, 'Длинно')).toEqual({ line: null, about: 'Длинно' });
    expect(landingHeroLine('Одно', 'Одно')).toEqual({ line: 'Одно', about: null });
  });
});

const PROFILE = {
  id: 'p-1', slug: 'gid-test', name: 'Гид Тестовый', category: 'guide',
  description: 'ДЛИННОЕ ОПИСАНИЕ гида, много абзацев.', short_description: 'Вожу на вулканы Авачинской группы',
  hero_image: '/images/test-hero.jpg', logo_image: null, gallery: [], gallery_credits: { '/images/test-hero.jpg': 'Гид Тестовый' },
  services: null, features: null, faq: null, season_info: null, reviews_data: null, contacts: null, location: null,
  legal_info: null, contact: null, rating: '0', review_count: '0', is_verified: true,
  registry_status: 'verified', registry_number: null, registry_checked_at: null, created_at: '2026-10-01',
  materials_consent: null,
};

async function renderPage(profile: Record<string, unknown> = PROFILE, tours = [tour(), tour({ id: '2', slug: 't2', base_price: '20000', season_start: '01.08.2026', season_end: '31.08.2026' })]) {
  dbQuery.mockImplementation((sql: string) => Promise.resolve({
    rows: /FROM operator_tours/.test(String(sql)) ? tours : [profile],
  }));
  const { default: OperatorProfilePage } = await import('@/app/operators/[slug]/page');
  return render(await OperatorProfilePage({ params: Promise.resolve({ slug: String(profile.slug) }) }));
}

describe('первый экран страницы компании — рендером', { timeout: 30_000 }, () => {
  beforeEach(() => { dbQuery.mockReset(); acceptsPayments.mockReturnValue(false); });

  it('проверенная компания — без «Проверенный оператор»; реестр — по данным', async () => {
    const { container } = await renderPage();
    expect(container.textContent).not.toMatch(/Проверенн/);
    expect(screen.getByText('В официальном реестре')).toBeTruthy();
  });

  it('плитки, одна кнопка заявки, оговорка и подпись автора — в первом экране', async () => {
    await renderPage();
    const hero = screen.getByRole('heading', { level: 1, name: 'Гид Тестовый' }).closest('section') as HTMLElement;
    const h = within(hero);
    expect(h.getByText('Вожу на вулканы Авачинской группы')).toBeTruthy();
    expect(h.getByText('2')).toBeTruthy();
    expect(hero.querySelector('dl')?.textContent).toMatch(/от 13\s000 ₽/);
    expect(h.getByText('июль–сентябрь')).toBeTruthy();
    expect(h.getByText('Фото: Гид Тестовый')).toBeTruthy();
    const buttons = h.getAllByRole('link', { name: /заявк/i });
    expect(buttons).toHaveLength(1);
    expect(buttons[0].getAttribute('href')).toBe('#lead-form');
    expect(hero.textContent).toContain('Заявка — не бронь: гид свяжется и подтвердит дату и цену. Оплата — напрямую гиду.');
    // Длинное описание — ниже, своим разделом.
    expect(hero.textContent).not.toContain('ДЛИННОЕ ОПИСАНИЕ');
    const about = screen.getByRole('heading', { level: 2, name: 'О гиде' }).closest('section') as HTMLElement;
    expect(about.textContent).toContain('ДЛИННОЕ ОПИСАНИЕ');
    expect(hero.compareDocumentPosition(about) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('оплата через Ведар включена — «напрямую» не обещается; у оператора — «оператор»', async () => {
    acceptsPayments.mockReturnValue(true);
    await renderPage({ ...PROFILE, category: 'operator' });
    const hero = screen.getByRole('heading', { level: 1 }).closest('section') as HTMLElement;
    expect(hero.textContent).toContain('Заявка — не бронь: оператор свяжется');
    expect(hero.textContent).not.toMatch(/напрямую/);
  });

  it('подписи автора нет в записи — подписи нет; туров нет — плиток нет', async () => {
    await renderPage({ ...PROFILE, gallery_credits: {} }, []);
    const hero = screen.getByRole('heading', { level: 1 }).closest('section') as HTMLElement;
    expect(hero.textContent).not.toMatch(/Фото:/);
    expect(hero.querySelector('dl')).toBeNull();
  });
});
