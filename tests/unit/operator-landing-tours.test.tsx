/**
 * Туры и нижняя панель заявки на странице компании /operators/[slug] — часть 2
 * шаблона лендинга (задание Фло 05.12; слово владельца 04.12 «Да, передавай
 * Фло»; кнопка — вариант 1, ответ владельца «го» 05.12).
 *
 * Сторож судит поведение: раскладку туров — вызовом, страницу — рендером с
 * подставной базой, панель — рендером с подставным IntersectionObserver.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, within, act } from '@testing-library/react';

const dbQuery = vi.fn();
vi.mock('@/lib/database', () => ({ query: (...a: unknown[]) => dbQuery(...a) }));
vi.mock('@/lib/db-pool', () => ({ pool: { query: vi.fn() } }));
vi.mock('@/components/layout/Header', () => ({ Header: () => null }));
vi.mock('@/components/operators/OperatorLeadForm', () => ({ OperatorLeadForm: () => null }));
vi.mock('@/lib/payments/accepting', () => ({ platformAcceptsPayments: () => false }));

import { landingTourGroups } from '@/lib/operators/landing-tours';
import { LeadStickyBar } from '@/components/operators/LeadStickyBar';
import { startContextParam } from '@/lib/kuzmich/start-context';

type Row = {
  id: string; slug: string; title: string; short_description: string | null; base_price: string | null;
  price_unit: string | null; duration_type: string | null; multi_day_count: number | null; duration_hours?: string | null;
  season_start: string | null; season_end: string | null; photos: string[] | null; tour_image: string | null;
};
const tour = (id: string, over: Partial<Row> = {}): Row => ({
  id, slug: `tur-${id}`, title: `Тур ${id}`, short_description: null, base_price: '10000', price_unit: 'per_person',
  duration_type: 'day', multi_day_count: null, season_start: '01.07.2026', season_end: '30.09.2026',
  photos: null, tour_image: null, ...over,
});

describe('раскладка туров', () => {
  it('главная — первый тур запроса (закреплённый, иначе первый по сезону); остальные — по длительности', () => {
    const g = landingTourGroups([
      tour('1', { duration_type: 'multi_day', multi_day_count: 3 }),
      tour('2'), tour('3', { duration_type: 'half_day' }),
      tour('4', { duration_type: 'multi_day', multi_day_count: 4 }),
      tour('5', { duration_type: null }), tour('6', { duration_type: 'hours' }),
    ]);
    expect(g.main?.id).toBe('1');
    expect(g.oneDay.map((t) => t.id)).toEqual(['2', '3']);
    expect(g.multiDay.map((t) => t.id)).toEqual(['4']);
    // Длительность не записана или незнакома — не однодневный по догадке.
    expect(g.unknown.map((t) => t.id)).toEqual(['5', '6']);
    expect(landingTourGroups([])).toEqual({ main: null, oneDay: [], multiDay: [], unknown: [] });
  });

  // Ревью #4182: группа — то же правило, что подпись длительности на карточке
  // тура (cardDuration): записанные часы и дни правила брони, а не один тип.
  it('группа читает записанные часы: «day» на трое суток — несколько дней; часы меньше суток — однодневный', () => {
    const g = landingTourGroups([
      tour('0'),
      tour('1', { duration_type: 'day', duration_hours: '72' }),
      tour('2', { duration_type: 'hours', duration_hours: '3' }),
      tour('3', { duration_type: 'multi_day', multi_day_count: 1 }),
      tour('4', { duration_type: 'multi_day', multi_day_count: null }),
      tour('5', { duration_type: null, duration_hours: '30' }),
    ]);
    expect(g.multiDay.map((t) => t.id)).toEqual(['1', '5']);
    expect(g.oneDay.map((t) => t.id)).toEqual(['2', '3']);
    // Многодневный без записанного числа дней — не «1 день» по догадке.
    expect(g.unknown.map((t) => t.id)).toEqual(['4']);
  });
});

const PROFILE = {
  id: 'p-1', slug: 'gid-test', name: 'Гид Тестовый', category: 'guide',
  description: null, short_description: 'Вожу на вулканы',
  hero_image: null, logo_image: null, gallery: [], gallery_credits: {},
  services: null, features: null, faq: null, season_info: null, reviews_data: null, contacts: null, location: null,
  legal_info: null, contact: null, rating: '0', review_count: '0', is_verified: true,
  registry_status: null, registry_number: null, registry_checked_at: null, created_at: '2026-10-01',
  materials_consent: null,
};

async function renderPage(tours: Row[]) {
  dbQuery.mockImplementation((sql: string) => Promise.resolve({
    rows: /FROM operator_tours/.test(String(sql)) ? tours : [PROFILE],
  }));
  const { default: OperatorProfilePage } = await import('@/app/operators/[slug]/page');
  return render(await OperatorProfilePage({ params: Promise.resolve({ slug: 'gid-test' }) }));
}

describe('страница компании: туры рендером', { timeout: 30_000 }, () => {
  beforeEach(() => {
    dbQuery.mockReset();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-06-01T00:00:00Z'));
  });
  afterEach(() => { vi.useRealTimers(); });

  it('главная карточка, группы, строка ведёт на тур; кнопки заявки у туров нет', async () => {
    await renderPage([
      tour('1', { title: 'Курильское озеро', duration_type: 'multi_day', multi_day_count: 3, short_description: 'Медведи и лодка. По четыре человека в машине.' }),
      tour('2', { title: 'Вулкан Горелый' }),
      tour('3', { title: 'Толбачик', duration_type: 'multi_day', multi_day_count: 4, base_price: '60000' }),
    ]);
    const section = screen.getByRole('heading', { level: 2, name: 'Туры' }).closest('section') as HTMLElement;
    const s = within(section);
    const links = s.getAllByRole('link');
    expect(links[0].getAttribute('href')).toBe('/catalog/tours/tur-1');
    expect(links[0].textContent).toContain('Курильское озеро');
    expect(links[0].textContent).toContain('01.07.2026 — 30.09.2026 · 3 дня');
    // Размер группы в описании главного тура не показывается.
    expect(links[0].textContent).toContain('Медведи и лодка.');
    expect(section.textContent).not.toMatch(/четыре человека/);
    expect(s.getByRole('heading', { level: 3, name: 'Однодневные' })).toBeTruthy();
    expect(s.getByRole('heading', { level: 3, name: 'Несколько дней' })).toBeTruthy();
    expect(s.queryByRole('heading', { level: 3, name: 'Длительность уточняется' })).toBeNull();
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['/catalog/tours/tur-1', '/catalog/tours/tur-2', '/catalog/tours/tur-3']);
    expect(section.textContent).toMatch(/60\s000 ₽ за человека/);
    expect(section.textContent).not.toMatch(/Отправить заявку|Забронировать/);
    expect(section.querySelector('a[href*="#booking"]')).toBeNull();
  });

  it('тур с типом «день» и записанными тремя сутками — в «Несколько дней» с подписью «3 дня», как на карточке тура', async () => {
    await renderPage([
      tour('1'),
      tour('2', { title: 'Долина гейзеров', duration_type: 'day', duration_hours: '72' }),
    ]);
    const section = screen.getByRole('heading', { level: 2, name: 'Туры' }).closest('section') as HTMLElement;
    const s = within(section);
    expect(s.queryByRole('heading', { level: 3, name: 'Однодневные' })).toBeNull();
    const multi = s.getByRole('heading', { level: 3, name: 'Несколько дней' }).parentElement as HTMLElement;
    const row = within(multi).getByRole('link', { name: /Долина гейзеров/ });
    expect(row.textContent).toContain('3 дня');
    expect(row.textContent).not.toContain('1 день');
    // Запрос страницы читает часы: без колонки подпись молча вернулась бы к одному типу.
    const toursSql = String(dbQuery.mock.calls.find((c) => /FROM operator_tours/.test(String(c[0])))?.[0]);
    expect(toursSql).toMatch(/\bot\.duration_hours\b/);
  });

  it('мессенджеры вторым рядом: Кузьмич в Telegram и MAX с турами этой компании; главная кнопка — на форму', async () => {
    await renderPage([tour('1')]);
    const param = startContextParam({ kind: 'partner', slug: 'gid-test' });
    expect(param).toBeTruthy();
    const tg = screen.getByRole('link', { name: /Спросить в Telegram/ });
    const max = screen.getByRole('link', { name: /Спросить в MAX/ });
    expect(tg.getAttribute('href')).toBe(`https://t.me/kuzmichai_bot?start=${param}`);
    expect(max.getAttribute('href')).toContain(`?start=${param}`);
    const hero = screen.getByRole('heading', { level: 1 }).closest('section') as HTMLElement;
    expect(within(hero).getByRole('link', { name: /Оставить заявку/ }).getAttribute('href')).toBe('#lead-form');
  });

  it('снимок главной карточки — с записанной подписью автора; без записи — без подписи; название не дублируется в alt', async () => {
    const t = tour('1', { photos: ['/images/kurile.jpg'] });
    dbQuery.mockImplementation((sql: string) => Promise.resolve({
      rows: /FROM operator_tours/.test(String(sql)) ? [t] : [{ ...PROFILE, gallery_credits: { '/images/kurile.jpg': 'Гид Тестовый' } }],
    }));
    const { default: OperatorProfilePage } = await import('@/app/operators/[slug]/page');
    const { container } = render(await OperatorProfilePage({ params: Promise.resolve({ slug: 'gid-test' }) }));
    const section = screen.getByRole('heading', { level: 2, name: 'Туры' }).closest('section') as HTMLElement;
    expect(section.textContent).toContain('Фото: Гид Тестовый');
    expect(section.querySelector('img')?.getAttribute('alt')).toBe('');
    container.remove();
    await renderPage([t]);
    const again = screen.getByRole('heading', { level: 2, name: 'Туры' }).closest('section') as HTMLElement;
    expect(again.textContent).not.toMatch(/Фото:/);
  });

  it('туров нет — блока «Туры» нет', async () => {
    await renderPage([]);
    expect(screen.queryByRole('heading', { level: 2, name: 'Туры' })).toBeNull();
  });
});

describe('нижняя панель заявки', () => {
  type Entry = { target: Element; isIntersecting: boolean; boundingClientRect?: { bottom: number }; rootBounds?: { top: number } | null };
  type Cb = (entries: Entry[]) => void;
  let fire: Cb = () => {};
  const OriginalIO = globalThis.IntersectionObserver;
  beforeEach(() => {
    globalThis.IntersectionObserver = class {
      constructor(cb: Cb) { fire = cb; }
      observe() {}
      disconnect() {}
      unobserve() {}
      takeRecords() { return []; }
      root = null; rootMargin = ''; thresholds = [];
    } as unknown as typeof IntersectionObserver;
  });
  afterEach(() => { globalThis.IntersectionObserver = OriginalIO; });

  // Редизайн 14.12: панель прячется, когда страница наверху (scrollY ≤ 8).
  function scrollTo(y: number) {
    Object.defineProperty(window, 'scrollY', { value: y, writable: true, configurable: true });
    act(() => { window.dispatchEvent(new Event('scroll')); });
  }

  function setup() {
    return render(
      <div>
        <a id="hero-btn" href="#form">Оставить заявку</a>
        <section id="form">форма</section>
        <footer>подвал</footer>
        <LeadStickyBar heroButtonId="hero-btn" formId="form" note="Заявка — не бронь · оплата напрямую гиду" />
      </div>,
    );
  }

  // Кнопка ушла вверх: не на экране и её низ выше верха экрана.
  const passedUp = (target: Element): Entry => ({ target, isIntersecting: false, boundingClientRect: { bottom: -10 }, rootBounds: { top: 0 } });

  it('кнопка первого экрана видна — панели нет; пролистана вверх — панель со сплошным фоном и оговоркой; видна форма — снова нет', () => {
    setup();
    expect(screen.queryByRole('region', { name: 'Заявка' })).toBeNull();
    scrollTo(1200);
    const hero = document.getElementById('hero-btn')!;
    const form = document.getElementById('form')!;
    act(() => fire([passedUp(hero)]));
    const bar = screen.getByRole('region', { name: 'Заявка' });
    expect(bar.textContent).toContain('Заявка — не бронь · оплата напрямую гиду');
    expect(within(bar).getByRole('link', { name: /Оставить заявку/ }).getAttribute('href')).toBe('#form');
    expect(bar.className).toContain('bg-[var(--bg-card)]');
    expect(bar.className).not.toMatch(/backdrop|blur|\/\d0\b/);
    // Полоса жестов iPhone учтена.
    expect(bar.getAttribute('style')).toContain('safe-area-inset-bottom');
    act(() => fire([{ target: form, isIntersecting: true }]));
    expect(screen.queryByRole('region', { name: 'Заявка' })).toBeNull();
  });

  // Свежий взгляд на #4182: на телефоне первый экран выше 844 px, и кнопка при
  // открытии страницы ниже края экрана — это не «пролистали мимо».
  it('кнопка ниже края экрана (ещё не пролистана) — панели нет', () => {
    setup();
    const hero = document.getElementById('hero-btn')!;
    act(() => fire([{ target: hero, isIntersecting: false, boundingClientRect: { bottom: 920 }, rootBounds: { top: 0 } }]));
    expect(screen.queryByRole('region', { name: 'Заявка' })).toBeNull();
  });

  it('на экране подвал сайта (там ссылка SOS и реквизиты) — панели нет', () => {
    setup();
    scrollTo(1200);
    act(() => fire([passedUp(document.getElementById('hero-btn')!)]));
    expect(screen.getByRole('region', { name: 'Заявка' })).toBeTruthy();
    act(() => fire([{ target: document.querySelector('footer')!, isIntersecting: true }]));
    expect(screen.queryByRole('region', { name: 'Заявка' })).toBeNull();
  });

  it('браузер без IntersectionObserver — панели нет, страница не падает', () => {
    // @ts-expect-error — старый встроенный браузер
    delete globalThis.IntersectionObserver;
    setup();
    expect(screen.queryByRole('region', { name: 'Заявка' })).toBeNull();
  });


  it('вернулся наверх страницы — панель прячется, даже если кнопка первого экрана была пролистана', () => {
    setup();
    scrollTo(1200);
    act(() => fire([passedUp(document.getElementById('hero-btn')!)]));
    expect(screen.getByRole('region', { name: 'Заявка' })).toBeTruthy();
    scrollTo(0);
    expect(screen.queryByRole('region', { name: 'Заявка' })).toBeNull();
  });
});
