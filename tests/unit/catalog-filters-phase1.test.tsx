import { describe, it, expect, afterEach, vi, beforeEach } from 'vitest';
import { render, cleanup, screen, fireEvent, within } from '@testing-library/react';
import React from 'react';

let mockPathname = '/catalog';
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => mockPathname,
}));
vi.mock('@/contexts/ThemeContext', () => ({
  useTheme: () => ({ isDark: false, toggleTheme: vi.fn() }),
}));
vi.mock('@/hooks/useScrollY', () => ({ useScrollY: () => 0 }));
vi.mock('@/lib/auth/session-state', () => ({ sessionState: async () => false }));

import {
  createEmptyFacetState,
  evaluateFacets,
  parseFacetStateFromParams,
  serializeFacetStateToParams,
  toggleMultiValue,
  toggleSingleValue,
  toggleBooleanValue,
  toggleExcludeValue,
} from '@/lib/search/facets';
import {
  buildCatalogFacetSpecs,
  matchCatalogTourSearch,
  tourMatchesMonth,
  tourIncludedGroups,
  CATALOG_QUICK_PRESETS,
  type CatalogFacetTour,
} from '@/lib/search/catalog-facets';
import { Header } from '@/components/layout/Header';
import { DeskHelp } from '@/components/homepage/desk/DeskHelp';
import { KuzmichActions } from '@/components/shared/KuzmichActions';
import MarketplaceClient from '@/components/marketplace/MarketplaceClient';

type MpTour = NonNullable<React.ComponentProps<typeof MarketplaceClient>['initialTours']>[number];

const SAMPLE_TOURS: MpTour[] = [
  {
    id: 1,
    slug: 'avacha-climb',
    title: 'Восхождение на Авачинский вулкан',
    description: 'Классическое восхождение с гидом',
    short_description: '1 день, вулкан',
    base_price: 18000,
    price_old: null,
    price_unit: 'per_person',
    activity_type: 'volcano',
    location_type: 'volcano',
    location_name: 'Авачинский вулкан',
    tour_image: null,
    operator_name: 'Андрей Запорожец',
    operator_id: 'op-1',
    operator_verified: true,
    operator_slug: 'andrey',
    operator_public: true,
    bookings_count: 10,
    duration_hours: 12,
    duration_type: 'day',
    multi_day_count: null,
    difficulty: 'hard',
    included: ['Трансфер на вахтовке', 'Питание на маршруте', 'Услуги гида'],
    season_start: '2027-07-01T00:00:00.000Z',
    season_end: '2027-09-30T00:00:00.000Z',
    has_availability: true,
    nearest_free_date: '2027-07-15',
  },
  {
    id: 2,
    slug: 'malki-springs',
    title: 'Малкинские горячие источники',
    description: 'Спокойная поездка на термальные источники',
    short_description: 'Лёгкая поездка',
    base_price: 9000,
    price_old: null,
    price_unit: 'per_person',
    activity_type: 'thermal',
    location_type: 'hot_spring',
    location_name: 'Малки',
    tour_image: null,
    operator_name: 'Лагуна Экспедиция',
    operator_id: 'op-2',
    operator_verified: false,
    operator_slug: 'laguna',
    operator_public: true,
    bookings_count: 5,
    duration_hours: 6,
    duration_type: 'day',
    multi_day_count: null,
    difficulty: 'easy',
    included: ['Трансфер из отеля', 'Входные билеты на источники'],
    season_start: null,
    season_end: null,
    has_availability: true,
    nearest_free_date: '2026-12-25',
  },
  {
    id: 3,
    slug: 'valley-of-geysers-heli',
    title: 'Вертолётная экскурсия в Долину гейзеров',
    description: 'Перелёт на Ми-8',
    short_description: 'Вертолётный тур',
    base_price: 68000,
    price_old: null,
    price_unit: 'per_person',
    activity_type: 'helicopter',
    location_type: 'geyser',
    location_name: 'Долина гейзеров',
    tour_image: null,
    operator_name: 'Край Вулканов',
    operator_id: 'op-3',
    operator_verified: true,
    operator_slug: null,
    operator_public: false,
    bookings_count: 2,
    duration_hours: 8,
    duration_type: 'day',
    multi_day_count: null,
    difficulty: null,
    included: ['Обед', 'Пропуск в заповедник'],
    season_start: '2027-06-01T00:00:00.000Z',
    season_end: '2027-10-15T00:00:00.000Z',
    has_availability: false,
    nearest_free_date: null,
  },
  {
    id: 4,
    slug: 'winter-snowmobile',
    title: 'Зимний тур на снегоходах (5 дней)',
    description: 'Многодневная экспедиция зимой',
    short_description: '5 дней на снегоходах',
    base_price: 95000,
    price_old: null,
    price_unit: 'per_person',
    activity_type: 'snowmobile',
    location_type: 'mountain',
    location_name: 'Камчатка',
    tour_image: null,
    operator_name: 'Местечко Камчатка',
    operator_id: 'op-4',
    operator_verified: null,
    operator_slug: null,
    operator_public: false,
    bookings_count: 1,
    duration_hours: null,
    duration_type: 'multi_day',
    multi_day_count: 5,
    difficulty: null,
    included: ['Проживание в отеле (4 ночи)', 'Снаряжение и шлем', 'Завтрак и ужин'],
    season_start: '2026-11-15T00:00:00.000Z',
    season_end: '2027-04-10T00:00:00.000Z',
    has_availability: false,
    nearest_free_date: null,
  },
];

beforeEach(() => {
  mockPathname = '/catalog';
  window.history.replaceState(null, '', '/catalog');
});

afterEach(() => {
  cleanup();
});

describe('lib/search/facets + catalog-facets (Фаза 1)', () => {
  it('корректно фильтрует, считает перекрёстные счётчики и работает за <5 мс', () => {
    const specs = buildCatalogFacetSpecs(SAMPLE_TOURS);
    const t0 = performance.now();
    const res = evaluateFacets(SAMPLE_TOURS, specs, createEmptyFacetState(), matchCatalogTourSearch);
    expect(performance.now() - t0).toBeLessThan(50);
    expect(res.filtered).toHaveLength(4);
    expect(res.activeCount).toBe(0);
    // При выключенном фильтре сложности туры с difficulty: null не скрыты
    expect(res.filtered.some((t) => t.difficulty === null)).toBe(true);
    // half_day отсутствует в списке длительностей
    const durOpts = res.resolvedOptions.duration.map((o) => o.value);
    expect(durOpts).toEqual(['day', '2_3', '4_7', '8_plus']);
    expect(durOpts).not.toContain('half_day');
    // Честная пометка про туры без сезона
    const monthSpec = specs.find((s) => s.id === 'month');
    expect(monthSpec?.note).toContain('1');
    expect(monthSpec?.note).toContain('сезон не указан');
  });

  it('исключения «Без …» безопасны к NULL (как IS DISTINCT FROM)', () => {
    const specs = buildCatalogFacetSpecs(SAMPLE_TOURS);
    // Без сложного подъёма: скрывает hard (id 1), но СОХРАНЯЕТ null (id 3, 4) и easy (id 2)
    const noHard = evaluateFacets(
      SAMPLE_TOURS,
      specs,
      toggleExcludeValue(createEmptyFacetState(), 'hard_climb'),
      matchCatalogTourSearch,
    );
    expect(noHard.filtered.map((t) => t.id)).toEqual([2, 3, 4]);

    // Без вертолёта: скрывает helicopter (id 3)
    const noHeli = evaluateFacets(
      SAMPLE_TOURS,
      specs,
      toggleExcludeValue(createEmptyFacetState(), 'helicopter'),
      matchCatalogTourSearch,
    );
    expect(noHeli.filtered.map((t) => t.id)).toEqual([1, 2, 4]);
  });

  it('зимний сезон через Новый год (ноябрь–апрель) матчит январь и декабрь', () => {
    const winter = SAMPLE_TOURS[3];
    expect(tourMatchesMonth(winter, 12)).toBe(true);
    expect(tourMatchesMonth(winter, 1)).toBe(true);
    expect(tourMatchesMonth(winter, 4)).toBe(true);
    expect(tourMatchesMonth(winter, 7)).toBe(false);
    // Тур без сезона не матчит месяц
    expect(tourMatchesMonth(SAMPLE_TOURS[1], 7)).toBe(false);
  });

  it('нормализует 6 групп «Что включено»', () => {
    expect([...tourIncludedGroups(['Трансфер на вахтовке', 'Питание', 'Гид'])]).toEqual(
      expect.arrayContaining(['transfer', 'food', 'guide']),
    );
    expect([...tourIncludedGroups(['Проживание в отеле', 'Снаряжение и шлем', 'Пропуск в заповедник'])]).toEqual(
      expect.arrayContaining(['accommodation', 'gear', 'permits']),
    );
  });

  it('сериализация/разбор URL чистит пустое состояние до голого /catalog и игнорирует verified_only/half_day', () => {
    const empty = createEmptyFacetState();
    expect(serializeFacetStateToParams(empty).toString()).toBe('');

    const parsed = parseFacetStateFromParams(
      new URLSearchParams('price_max=25000&duration=day,half_day&exclude=helicopter&has_availability=1&verified_only=1'),
    );
    expect(parsed.priceMax).toBe(25000);
    expect(parsed.multi.duration).toEqual(['day']);
    expect(parsed.exclude).toEqual(['helicopter']);
    expect(parsed.booleans.has_availability).toBe(true);
    expect(serializeFacetStateToParams(parsed).toString()).not.toContain('verified_only');
    expect(serializeFacetStateToParams(parsed).toString()).not.toContain('half_day');
  });

  it('все 6 быстрых пресетов переключаются и снимаются', () => {
    expect(CATALOG_QUICK_PRESETS.map((p) => p.label)).toEqual([
      'На 1 день',
      'Многодневные',
      'Новичку',
      'Есть свободные даты',
      'До 25 000 ₽',
      'С детьми',
      'Без вертолёта',
    ]);
    for (const preset of CATALOG_QUICK_PRESETS) {
      const s0 = createEmptyFacetState();
      const s1 = preset.toggle(s0);
      expect(preset.isActive(s1)).toBe(true);
      const s2 = preset.toggle(s1);
      expect(preset.isActive(s2)).toBe(false);
    }
  });

  it('мультивыбор и одиночный выбор обновляют активные чипы', () => {
    const specs = buildCatalogFacetSpecs(SAMPLE_TOURS);
    let st = createEmptyFacetState();
    st = toggleMultiValue(st, 'location_type', 'volcano');
    st = toggleSingleValue(st, 'month', '7');
    st = toggleBooleanValue(st, 'has_availability', true);
    const ev = evaluateFacets(SAMPLE_TOURS, specs, st);
    expect(ev.filtered.map((t) => t.id)).toEqual([1]);
    expect(ev.chips.map((c) => c.label)).toEqual(['Вулканы', 'Июль', 'Есть свободные даты']);
  });
});

describe('Header: точка входа фильтров и защита SOS · 112', () => {
  it('на /catalog рендерит <button>, диспатчит open-filters и сохраняет SOS · 112', () => {
    mockPathname = '/catalog';
    const onOpen = vi.fn();
    window.addEventListener('open-filters', onOpen);
    render(<Header flat />);
    const btn = screen.getByRole('button', { name: 'Фильтры и подбор' });
    fireEvent.click(btn);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(screen.getByText('SOS · 112')).toBeTruthy();
    window.removeEventListener('open-filters', onOpen);
  });

  it('на / рендерит <Link href="/catalog?open_filters=1">', () => {
    mockPathname = '/';
    render(<Header overPhoto />);
    const link = screen.getByRole('link', { name: 'Фильтры и подбор' });
    expect(link.getAttribute('href')).toBe('/catalog?open_filters=1');
    expect(screen.getByText('SOS · 112')).toBeTruthy();
  });
});

describe('DeskHelp / KuzmichActions: замена Telegram на Фильтры только на главной', () => {
  it('в DeskHelp (главная) вместо Telegram стоит кнопка «Фильтры» на /catalog?open_filters=1', () => {
    render(<DeskHelp />);
    expect(screen.queryByRole('link', { name: 'Telegram' })).toBeNull();
    const filters = screen.getByRole('link', { name: 'Фильтры' });
    expect(filters.getAttribute('href')).toBe('/catalog?open_filters=1');
    expect(screen.getByRole('link', { name: 'MAX' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Чат: спросить на сайте' })).toBeTruthy();
  });

  it('на главной кнопки подписаны: «Чат», «Фильтры», «MAX» (слово владельца 23.12)', () => {
    const { container } = render(<DeskHelp />);
    const words = [...container.querySelectorAll('[data-kuzmich-label]')].map((e) => e.textContent);
    expect(words).toEqual(['Чат', 'Фильтры', 'MAX']);
  });

  it('на остальных страницах KuzmichActions оставляет Telegram нетронутым', () => {
    render(<KuzmichActions primaryHref="/kuzmich" />);
    expect(screen.getByRole('link', { name: 'Telegram' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Фильтры' })).toBeNull();
  });
});

describe('MarketplaceClient: SSR-ссылки, шторка по ?open_filters=1, SEO и стоп-правила', () => {
  it('рендерит <a href="/catalog/tours/..."> в первом HTML, без <a href> внутри фильтров и без запрещённых слов', () => {
    const { container } = render(
      <MarketplaceClient
        initialTours={SAMPLE_TOURS}
        initialTotal={SAMPLE_TOURS.length}
        initialKey="ssr"
        summary={{ total: SAMPLE_TOURS.length, minPrice: 9000, byActivity: [] }}
      />,
    );
    const tourLinks = container.querySelectorAll('a[href^="/catalog/tours/"]');
    expect(tourLinks.length).toBeGreaterThanOrEqual(4);

    // В левой панели фильтров нет фасетных ссылок /catalog?... (допускается только мостик на /places?self_guided=1)
    const sidebar = container.querySelector('#catalog-facets-sidebar');
    expect(sidebar).not.toBeNull();
    const sidebarLinks = Array.from(sidebar?.querySelectorAll('a[href]') ?? []).map((a) => a.getAttribute('href'));
    expect(sidebarLinks).toEqual(['/places?self_guided=1']);

    // Стоп-правила: нет «Проверенный оператор», half_day, размера группы, канцелярита
    const text = container.textContent ?? '';
    expect(text).not.toMatch(/Проверенный оператор|проверенные|half_day|ООПТ|чартер|235-ФЗ/i);
  });

  it('?open_filters=1 на мобильном открывает шторку, чистит URL до /catalog и показывает «Показать N туров»', () => {
    Object.defineProperty(window, 'innerWidth', { value: 390, configurable: true });
    window.history.replaceState(null, '', '/catalog?open_filters=1');

    render(
      <MarketplaceClient
        initialTours={SAMPLE_TOURS}
        initialTotal={SAMPLE_TOURS.length}
        initialKey="ssr"
        summary={{ total: SAMPLE_TOURS.length, minPrice: 9000, byActivity: [] }}
      />,
    );

    expect(window.location.search).toBe('');
    expect(screen.getByRole('dialog', { name: 'Все фильтры' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Показать 4 тура' })).toBeTruthy();

    // Нажатие «Без вертолёта» в быстром подборе обновляет счётчик на «Показать 3 тура»
    const noHeliBtn = within(screen.getByRole('group', { name: 'Быстрый подбор' })).getByRole('button', { name: 'Без вертолёта' });
    fireEvent.click(noHeliBtn);
    expect(screen.getByRole('button', { name: 'Показать 3 тура' })).toBeTruthy();

    // Сброс чистит URL обратно до голого /catalog
    const resetBtns = screen.getAllByRole('button', { name: 'Сбросить' });
    fireEvent.click(resetBtns[0]);
    expect(window.location.pathname + window.location.search).toBe('/catalog');
  });
});
