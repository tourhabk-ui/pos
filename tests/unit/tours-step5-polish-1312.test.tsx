// @vitest-environment jsdom
/**
 * Шаг 5 Эскиза (13.12): каталог туров /catalog и карточка тура.
 *
 *  - пагинация /catalog?page=N вместо хвоста из 53 туров без фото;
 *  - HeroPhoto на телефоне: кадр вписан целиком поверх размытого фона;
 *  - день сезона не съезжает на единицу от пояса;
 *  - «1 сигнал / 2 сигнала / 5 сигналов»;
 *  - «Авиабилёты» → «Авиабилеты»;
 *  - таблица клёва — все 12 месяцев;
 *  - подписи «Чат», «Telegram», «MAX» у иконок Кузьмича;
 *  - липкая панель не лежит на полосе согласия.
 */
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { render, cleanup, screen, within, fireEvent, act, waitFor } from '@testing-library/react';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/catalog',
}));
vi.mock('@/lib/auth/session-state', () => ({ sessionState: () => Promise.resolve(false) }));

import MarketplaceClient from '@/components/marketplace/MarketplaceClient';
import { CatalogPagination, compactPageSlots } from '@/components/marketplace/CatalogPagination';
import { HeroPhoto } from '@/components/media/HeroPhoto';
import { seasonDay, seasonLabel } from '@/lib/tours/season';
import { fixTourTypos, fixTourTypoList } from '@/lib/tours/text-typos';
import SafetyWarnings from '@/components/safety/SafetyWarnings';
import FishSeasonCalendar from '@/components/tours/FishSeasonCalendar';
import { MONTH_SHORT, FISH_SPECIES } from '@/lib/fish-species';
import { KuzmichActions } from '@/components/shared/KuzmichActions';
import { useLiftAboveConsent } from '@/hooks/useLiftAboveConsent';
import { catalogQueryRobotsMeta, hasCatalogQuery, CATALOG_QUERY_ROBOTS } from '@/lib/seo/catalog-query-robots';
import { buildToursItemListJsonLd } from '@/lib/tours/marketplace-page';
import { tourPath } from '@/lib/tours/tour-url';
import { photoSrc } from '@/lib/images/variant';

const src = (p: string) => readFileSync(p, 'utf8');

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

type Tour = NonNullable<React.ComponentProps<typeof MarketplaceClient>['initialTours']>[number];
const DAY = 86_400_000;
const iso = (days: number) => new Date(Date.now() + days * DAY).toISOString();
const tour = (n: number): Tour => ({
  id: n, slug: 'tur-' + n, title: 'Тур номер ' + n, description: 'Полное описание тура', short_description: null,
  base_price: 25000, price_old: null, price_unit: 'per_person', activity_type: 'fishing', location_type: 'river',
  location_name: 'Река Быстрая', tour_image: '/images/activities/fishing.jpg', operator_name: 'Компания ' + (n % 7),
  operator_id: 'p' + (n % 7), operator_verified: null, operator_slug: 'op' + (n % 7), operator_public: true, bookings_count: 0,
  duration_hours: 10, duration_type: 'single_day', multi_day_count: null, difficulty: 'easy', included: null,
  season_start: iso(-30), season_end: iso(60), has_availability: false,
});
const tours = (count: number) => Array.from({ length: count }, (_, i) => tour(i + 1));
const KEY = JSON.stringify({ search: '', activityFilter: '', sort: 'recommended', difficulty: '', priceRange: '', durationType: '' });
const all77 = tours(77);

function storefront(list: Tour[], initialPage = 1) {
  return render(<MarketplaceClient initialTours={list} initialTotal={list.length} initialKey={KEY} summary={null} initialPage={initialPage} />);
}
const cardTitles = () => screen.queryAllByRole('img', { name: /^Тур номер \d+$/ }).map((img) => img.getAttribute('alt'));

describe('/catalog: пагинация вместо хвоста из туров без фото', () => {
  it('compactPageSlots: до 5 страниц — все, больше — окно вокруг текущей с первой и последней', () => {
    expect(compactPageSlots(1, 1)).toEqual([]);
    expect(compactPageSlots(1, 4)).toEqual([1, 2, 3, 4]);
    expect(compactPageSlots(1, 17)).toEqual([1, 2, 'gap', 17]);
    expect(compactPageSlots(9, 17)).toEqual([1, 'gap', 8, 9, 10, 'gap', 17]);
    expect(compactPageSlots(17, 17)).toEqual([1, 'gap', 16, 17]);
  });

  it('77 туров: 24 карточки, одна строка «‹ 1 2 3 4 ›» настоящими ссылками, хвоста из 53 строк нет', () => {
    const { container } = storefront(all77);
    expect(cardTitles()).toEqual(all77.slice(0, 24).map((t) => t.title));
    expect(screen.queryByRole('list', { name: /в этой выдаче/ })).toBeNull();
    expect(screen.queryByRole('heading', { name: /в этой выдаче/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Показать ещё/ })).toBeNull();

    const nav = screen.getByRole('navigation', { name: 'Страницы каталога' });
    expect(nav.className).toMatch(/flex-nowrap/);
    const links = within(nav).getAllByRole('link');
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['/catalog', '/catalog?page=2', '/catalog?page=3', '/catalog?page=4', '/catalog?page=2']);
    expect(links[0].getAttribute('aria-current')).toBe('page');
    expect(links[4].getAttribute('rel')).toBe('next');
    expect(nav.querySelector('a[rel="prev"]')).toBeNull();
    for (const a of links) expect(a.className).toMatch(/min-h-\[44px\]/);
    for (const a of links) expect(a.className).toMatch(/min-w-\[44px\]/);
    expect(container.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
  });

  it('страница 3 из 4: rel=prev и rel=next, текущая отмечена, карточки 49–72', () => {
    storefront(all77, 3);
    expect(cardTitles()).toEqual(all77.slice(48, 72).map((t) => t.title));
    const nav = screen.getByRole('navigation', { name: 'Страницы каталога' });
    expect(nav.querySelector('a[rel="prev"]')?.getAttribute('href')).toBe('/catalog?page=2');
    expect(nav.querySelector('a[rel="next"]')?.getAttribute('href')).toBe('/catalog?page=4');
    expect(nav.querySelector('[aria-current="page"]')?.textContent).toBe('3');
  });

  it('последняя страница: 5 туров, «вперёд» неактивна', () => {
    storefront(all77, 4);
    expect(cardTitles()).toEqual(all77.slice(72).map((t) => t.title));
    const nav = screen.getByRole('navigation', { name: 'Страницы каталога' });
    expect(nav.querySelector('a[rel="next"]')).toBeNull();
    expect(nav.querySelector('a[rel="prev"]')?.getAttribute('href')).toBe('/catalog?page=3');
  });

  it('все 77 туров лежат на страницах ровно по разу: без дублей и без потерь, ссылка на каждый есть в HTML', () => {
    const seen: string[] = [];
    const hrefs = new Set<string>();
    for (const p of [1, 2, 3, 4]) {
      const { container, unmount } = storefront(all77, p);
      seen.push(...cardTitles().map((x) => String(x)));
      container.querySelectorAll('a[href]').forEach((a) => hrefs.add(String(a.getAttribute('href'))));
      unmount();
    }
    expect(seen).toHaveLength(77);
    expect(new Set(seen).size).toBe(77);
    const missing = all77.filter((t) => !hrefs.has(tourPath(t))).map((t) => t.title);
    expect(missing).toEqual([]);
  });

  it('10 туров — одна страница, пагинации нет; ровно 24 — тоже', () => {
    storefront(tours(10));
    expect(screen.queryByRole('navigation', { name: 'Страницы каталога' })).toBeNull();
    cleanup();
    storefront(tours(24));
    expect(cardTitles()).toHaveLength(24);
    expect(screen.queryByRole('navigation', { name: 'Страницы каталога' })).toBeNull();
  });

  it('фильтр: страница живёт в клиенте (без перехода), смена фильтра возвращает на первую', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      new Response(JSON.stringify({ tours: all77, total: 77 }), { status: 200 }));
    storefront(all77, 1);
    fireEvent.change(screen.getByLabelText('Сортировка'), { target: { value: 'price_asc' } });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    const nav = screen.getByRole('navigation', { name: 'Страницы каталога' });
    const second = within(nav).getByRole('link', { name: 'Страница 2' });
    expect(second.getAttribute('href')).toBe('/catalog?sort=price_asc&page=2');
    const notPrevented = fireEvent.click(second);
    expect(notPrevented).toBe(false); // preventDefault: без перезагрузки
    expect(cardTitles()).toEqual(all77.slice(24, 48).map((t) => t.title));
    fireEvent.change(screen.getByLabelText('Сортировка'), { target: { value: 'price_desc' } });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(cardTitles()).toEqual(all77.slice(0, 24).map((t) => t.title));
  });

  it('отдельная пагинация: rel и aria-current; одна страница — ничего', () => {
    const { container } = render(<CatalogPagination page={2} pages={3} hrefFor={(n) => (n > 1 ? '/catalog?page=' + n : '/catalog')} />);
    expect(container.querySelector('a[rel="prev"]')?.getAttribute('href')).toBe('/catalog');
    expect(container.querySelector('a[rel="next"]')?.getAttribute('href')).toBe('/catalog?page=3');
    expect(container.querySelector('[aria-current="page"]')?.textContent).toBe('2');
    cleanup();
    const one = render(<CatalogPagination page={1} pages={1} hrefFor={() => '/catalog'} />);
    expect(one.container.innerHTML).toBe('');
  });
});

describe('/catalog?page=N: индексация и разметка', () => {
  it('одинокий ?page=N индексируется, любой другой параметр рядом — noindex', () => {
    expect(hasCatalogQuery({ page: '2' })).toBe(false);
    expect(catalogQueryRobotsMeta({ page: '3' })).toEqual({});
    expect(catalogQueryRobotsMeta({ page: '2', sort: 'price_asc' })).toEqual({ robots: CATALOG_QUERY_ROBOTS });
    expect(catalogQueryRobotsMeta({ page: 'abc' })).toEqual({ robots: CATALOG_QUERY_ROBOTS });
    expect(catalogQueryRobotsMeta({ utm_source: 'x' })).toEqual({ robots: CATALOG_QUERY_ROBOTS });
  });

  it('ItemList страницы N: сквозные позиции и адрес самой страницы', () => {
    const ld = buildToursItemListJsonLd(all77.slice(24, 48) as never[], 'https://vedarai.ru', '/catalog', { offset: 24, page: 2 }) as {
      url: string; itemListElement: { position: number }[];
    };
    expect(ld.url).toBe('https://vedarai.ru/catalog?page=2');
    expect(ld.itemListElement[0].position).toBe(25);
    expect(ld.itemListElement[23].position).toBe(48);
    const first = buildToursItemListJsonLd(all77.slice(0, 24) as never[], 'https://vedarai.ru', '/catalog', { offset: 0, page: 1 }) as { url: string };
    expect(first.url).toBe('https://vedarai.ru/catalog');
  });
});

describe('HeroPhoto: тур на телефоне — кадр целиком поверх размытого фона', () => {
  const SRC = '/uploads/tours/fisher-portrait.jpg';
  const imgs = (c: HTMLElement) => [...c.querySelectorAll('img')];

  it('резкий кадр первый в разметке: priority, fetchPriority=high, contain; фон — нарезка 320, lazy, aria-hidden, без нажатий', () => {
    const { container } = render(<HeroPhoto src={SRC} alt="Зимняя рыбалка" objectPosition="50% 30%" fitMobile="contain-blur" />);
    const [sharp, backdrop] = imgs(container);
    expect(imgs(container)).toHaveLength(2);
    expect(sharp.getAttribute('alt')).toBe('Зимняя рыбалка');
    expect(sharp.getAttribute('fetchpriority')).toBe('high');
    expect(sharp.getAttribute('loading')).toBe('eager');
    expect(sharp.className).toMatch(/object-contain/);
    expect(sharp.className).not.toMatch(/object-cover/);
    expect(sharp.compareDocumentPosition(backdrop) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    expect(backdrop.hasAttribute('data-hero-backdrop')).toBe(true);
    expect(backdrop.getAttribute('loading')).toBe('lazy');
    expect(backdrop.getAttribute('aria-hidden')).toBe('true');
    expect(backdrop.getAttribute('alt')).toBe('');
    expect(backdrop.getAttribute('sizes')).toBe('320px');
    // Нарезка 320 (в тесте next/image идёт через загрузчик — адрес внутри url=…).
    expect(decodeURIComponent(backdrop.getAttribute('src') ?? '')).toContain(photoSrc(SRC, 320));
    expect(backdrop.getAttribute('fetchpriority')).toBeNull();
    expect(backdrop.className).toMatch(/pointer-events-none/);
    expect(backdrop.className).toMatch(/blur-/);
    expect(backdrop.className).toMatch(/scale-/);
    // На телефоне фон виден: нет display:none.
    expect(backdrop.className).not.toMatch(/\bhidden\b/);
  });

  it('прежние режимы не сломаны: cover — фон только с lg, contain — как был', () => {
    const cover = render(<HeroPhoto src={SRC} alt="Место" objectPosition="50% 50%" />);
    const [sharpC, backC] = imgs(cover.container);
    expect(sharpC.className).toMatch(/object-cover/);
    expect(sharpC.className).toMatch(/lg:object-contain/);
    expect(backC.className).toMatch(/hidden lg:block/);
    cleanup();
    const contain = render(<HeroPhoto src={SRC} alt="Маршрут" objectPosition="50% 50%" fitMobile="contain" />);
    const [sharpM, backM] = imgs(contain.container);
    expect(sharpM.className).toMatch(/object-contain/);
    expect(sharpM.className).not.toMatch(/object-cover/);
    expect(backM.className).toMatch(/hidden lg:block/);
  });

  it('карточка тура просит contain-blur, а не cover', () => {
    expect(/<HeroPhoto[^>]*fitMobile="contain-blur"/.test(src('app/catalog/tours/[id]/_TourDetailClient.tsx'))).toBe(true);
  });
});

describe('день сезона не съезжает на единицу', () => {
  it('seasonDay отдаёт день строкой с локальных полей сервера; подпись строки не зависит от пояса', () => {
    const saved = process.env.TZ;
    try {
      for (const tz of ['Asia/Kamchatka', 'UTC', 'America/Los_Angeles']) {
        process.env.TZ = tz;
        const serverDate = new Date(2026, 10, 15); // DATE из pg: локальная полночь сервера
        const wire = seasonDay(serverDate);
        expect(wire, tz).toBe('2026-11-15');
        expect(seasonLabel(wire, seasonDay(new Date(2027, 0, 15))), tz).toBe('15 ноя 2026 — 15 янв 2027');
      }
    } finally {
      if (saved === undefined) delete process.env.TZ; else process.env.TZ = saved;
    }
  });

  it('прежний путь ломался: Date через провод читался в другом поясе — день 14', () => {
    const saved = process.env.TZ;
    try {
      process.env.TZ = 'UTC';
      const wire = new Date(2026, 10, 15).toISOString(); // как RSC везёт Date
      process.env.TZ = 'America/Los_Angeles';
      expect(seasonLabel(new Date(wire), new Date(2027, 0, 15))).toContain('14 ноя');
      // а день-строка в том же браузере остаётся 15-м
      expect(seasonLabel('2026-11-15', '2027-01-15')).toContain('15 ноя');
    } finally {
      if (saved === undefined) delete process.env.TZ; else process.env.TZ = saved;
    }
  });

  it('страница тура отдаёт в клиент дни-строки', () => {
    const page = src('app/catalog/tours/[id]/page.tsx');
    expect(page).toMatch(/season_start: seasonDay\(tour\.season_start\)/);
    expect(page).toMatch(/season_end: seasonDay\(tour\.season_end\)/);
  });

  it('не дата — null', () => {
    expect(seasonDay(null)).toBeNull();
    expect(seasonDay('не дата')).toBeNull();
    expect(seasonDay(new Date('нет'))).toBeNull();
    expect(seasonDay('2027-07-19T00:00:00.000Z')).toBe('2027-07-19');
  });
});

describe('опечатка «Авиабилёты»', () => {
  it('исправляется при показе, остальной текст не трогается', () => {
    expect(fixTourTypos('Авиабилёты до Камчатки')).toBe('Авиабилеты до Камчатки');
    expect(fixTourTypos('авиабилёты')).toBe('авиабилеты');
    expect(fixTourTypos('Страховка')).toBe('Страховка');
    expect(fixTourTypoList(['Авиабилёты до Камчатки', 'Личные расходы'])).toEqual(['Авиабилеты до Камчатки', 'Личные расходы']);
    expect(fixTourTypoList(null)).toEqual([]);
  });

  it('в коде карточки состав проходит через исправление', () => {
    const card = src('app/catalog/tours/[id]/_TourDetailClient.tsx');
    expect(card).toMatch(/fixTourTypoList\(tour\.not_included\)/);
    expect(card).toMatch(/fixTourTypoList\(tour\.included\)/);
  });
});

describe('«сигнал / сигнала / сигналов»', () => {
  const signal = (i: number) => ({ hazard: 'h' + i, level: 'warning', title: 'Сигнал ' + i, message: 'm', precautions: [], incident_ref: null, icon: 'AlertTriangle' });
  async function shown(n: number): Promise<string> {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      route_title: 'Тур', is_open: true, danger_level: 'warning', alert_severity: 1, alert_message: null, zone_risk: null,
      zone_alerts: [], signals: Array.from({ length: n }, (_, i) => signal(i)), emergency_contacts: [], disclaimer: '',
    }), { status: 200 })));
    render(<SafetyWarnings tourId={1} />);
    await waitFor(() => expect(screen.getByText(/Безопасность маршрута/)).toBeInTheDocument());
    const text = document.body.textContent ?? '';
    cleanup();
    return text;
  }
  it('1 сигнал, 2 сигнала, 5 сигналов, 11 сигналов, 21 сигнал, 22 сигнала', async () => {
    expect(await shown(1)).toMatch(/1 сигнал(?![а-я])/);
    expect(await shown(2)).toMatch(/2 сигнала/);
    expect(await shown(5)).toMatch(/5 сигналов/);
    expect(await shown(11)).toMatch(/11 сигналов/);
    expect(await shown(21)).toMatch(/21 сигнал(?![а-я])/);
    expect(await shown(22)).toMatch(/22 сигнала/);
    expect(await shown(2)).not.toMatch(/2 сигналов/);
  });
});

describe('таблица клёва: все 12 месяцев на 390 px', () => {
  const species = FISH_SPECIES.slice(0, 3);
  it('шапка — 12 месяцев янв–дек, лента прокручивается внутри карточки и не раздвигает колонку', () => {
    const { container } = render(<FishSeasonCalendar species={species} tourMonths={null} />);
    const scroller = screen.getByTestId('fish-calendar-scroll');
    expect(scroller.className).toMatch(/overflow-x-auto/);
    expect(scroller.className).toMatch(/min-w-0/);
    expect(scroller.className).toMatch(/max-w-full/);
    // Затухание правого края, пока справа есть что докрутить (до замера — включено).
    expect(scroller.getAttribute('data-scroll-fade')).toMatch(/right|end/);
    const head = [...scroller.querySelectorAll('span')].map((s) => s.textContent).filter((t) => MONTH_SHORT.includes(String(t)));
    expect(head).toEqual(MONTH_SHORT);
    expect(MONTH_SHORT).toHaveLength(12);
    expect(MONTH_SHORT[0].toLowerCase()).toBe('янв');
    expect(MONTH_SHORT[11].toLowerCase()).toBe('дек');
    // В каждой строке — 12 ячеек месяцев.
    const rows = scroller.querySelectorAll('div.border-t');
    expect(rows.length).toBe(species.length);
    rows.forEach((r) => expect(r.querySelectorAll(':scope > span.h-full')).toHaveLength(12));
    expect(container.querySelector('[data-testid="fish-calendar-hint"]')?.textContent).toMatch(/Листайте/);
  });

  it('колонка страницы тура не растягивается минимальной шириной таблицы', () => {
    expect(src('app/catalog/tours/[id]/_TourDetailClient.tsx')).toMatch(/lg:col-span-8 min-w-0/);
  });
});

describe('иконки Кузьмича подписаны', () => {
  it('labels: «Чат», «Telegram», «MAX» видны под знаками; без labels ряд прежний', () => {
    const { container } = render(<KuzmichActions primaryHref="/kuzmich" labels />);
    const t = [...container.querySelectorAll('[data-kuzmich-label]')].map((e) => e.textContent);
    expect(t).toEqual(['Чат', 'Telegram', 'MAX']);
    // Имя главной кнопки начинается с её видимой подписи (слово владельца 23.12)
    expect(container.querySelector('[data-kuzmich-action="site"]')?.getAttribute('aria-label')).toBe('Чат: спросить на сайте');
    // Видимая подпись входит в доступное имя (WCAG 2.5.3) и не подчёркивается глобальным a:hover.
    for (const a of container.querySelectorAll('[data-kuzmich-action]')) {
      expect(a.getAttribute('aria-label')).toContain(a.querySelector('[data-kuzmich-label]')?.textContent ?? 'нет подписи');
      expect(a.className).toContain('hover:no-underline');
      expect(a.className).toContain('focus-visible:no-underline');
    }
    cleanup();
    const plain = render(<KuzmichActions primaryHref="/kuzmich" />);
    expect(plain.container.querySelectorAll('[data-kuzmich-label]')).toHaveLength(0);
  });

  it('каталог и карточка тура включают подписи', () => {
    expect(/<KuzmichContacts labels \/>/.test(src('app/catalog/(list)/page.tsx'))).toBe(true);
    expect(src('components/tours/TourKuzmichAsk.tsx')).toMatch(/\n\s+labels\n/);
  });
});

describe('липкая панель и полоса согласия', () => {
  function Probe({ enabled = true }: { enabled?: boolean }) {
    const ref = React.useRef<HTMLDivElement>(null);
    const lift = useLiftAboveConsent(ref, enabled);
    return <div ref={ref} data-testid="bar" data-lift={String(lift)} />;
  }
  function mount(bannerRect: { top: number; bottom: number } | null, barHeight = 70, vh = 844) {
    Object.defineProperty(window, 'innerHeight', { value: vh, configurable: true });
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(barHeight);
    if (bannerRect) {
      const banner = document.createElement('div');
      banner.setAttribute('data-consent-banner', '');
      const card = document.createElement('div');
      card.getBoundingClientRect = () => ({ ...bannerRect, height: bannerRect.bottom - bannerRect.top, left: 0, right: 390, width: 390, x: 0, y: bannerRect.top, toJSON() {} }) as DOMRect;
      banner.appendChild(card);
      document.body.appendChild(banner);
    }
    return render(<Probe />);
  }
  afterEach(() => { document.querySelectorAll('[data-consent-banner]').forEach((n) => n.remove()); });

  it('полосы нет — панель на месте', async () => {
    mount(null);
    await waitFor(() => expect(screen.getByTestId('bar').getAttribute('data-lift')).toBe('0'));
  });
  it('полоса в нижних 70 px окна — панель встаёт над ней, не касаясь', async () => {
    mount({ top: 760, bottom: 844 });
    await waitFor(() => expect(screen.getByTestId('bar').getAttribute('data-lift')).toBe('84'));
  });
  it('полоса выше панели — отступа нет', async () => {
    mount({ top: 500, bottom: 580 });
    await waitFor(() => expect(screen.getByTestId('bar').getAttribute('data-lift')).toBe('0'));
  });
  it('полоса ниже окна (ещё не доскроллена) — отступа нет', async () => {
    mount({ top: 900, bottom: 984 });
    await waitFor(() => expect(screen.getByTestId('bar').getAttribute('data-lift')).toBe('0'));
  });
  it('карточка тура поднимает панель на этот отступ', () => {
    const card = src('app/catalog/tours/[id]/_TourDetailClient.tsx');
    expect(card).toMatch(/useLiftAboveConsent\(barRef, barShown\)/);
    expect(card).toMatch(/bottom: barLift/);
  });
});

describe('шапка и подвал каталога', () => {
  it('/catalog — плоская шапка с SOS · 112; бронирование — настоящая ссылка без точки в адресе', () => {
    const page = src('app/catalog/(list)/page.tsx');
    expect(/<Header flat \/>/.test(page)).toBe(true);
    expect(page).not.toMatch(/bronirovanie-turov-kamchatka\.\u0060/);
    expect(/<Link href=\{BOOKING_PATH\}/.test(page)).toBe(true);
  });
});
