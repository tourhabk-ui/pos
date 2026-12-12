/**
 * Тур принимает заявку на любую дату — витрина говорит это словами (слово
 * владельца 02.12 «1»: «давай сделаем свободные места на пустые и пусть
 * оператор сам уже решает по туристам»).
 *
 * У тура без календаря, у которого нет и окна сезона (сезон не записан,
 * кончился или короче самого тура, правило 08.10), дату туриста не запрещает
 * ничто: места подтверждает оператор. До 02.12 карточка писала «Даты по
 * запросу» или «Сезон завершён, даты по запросу», и читалось это как «дат
 * нет». Теперь — «Любая дата — места подтвердит оператор».
 *
 * Свободных мест строка не обещает (§0, §4.0): сколько их, не записано.
 * Тур с календарём, где места кончились, любую дату не принимает — строки нет.
 * Поле календаря не пришло — «не знаем», строка прежняя.
 *
 * Судится рендером каталога и обеих главных. Что строка стоит ровно у туров,
 * которые «Пульс» считает строкой «Туры: заявка на любую дату», держит сцена
 * на настоящей базе в tests/integration/tour-dates-open.pg.test.ts.
 */
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, screen } from '@testing-library/react';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/catalog',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/lib/auth/session-state', () => ({ sessionState: () => Promise.resolve(false) }));
vi.mock('@/components/layout/Header', () => ({ Header: () => null }));
vi.mock('@/components/shared/BottomNav', () => ({ default: () => null }));

import MarketplaceClient from '@/components/marketplace/MarketplaceClient';
import { DeskTours } from '@/components/homepage/desk/DeskTours';
import HomeV8Client from '@/app/_home/_HomeV8Client';
import type { HomeV8Data, Plate } from '@/app/_home/data';
import type { HomeWeather } from '@/lib/weather/home-widget-types';
import { ANY_DATE_LINE, acceptsAnyDate } from '@/lib/tours/request-window';
import { kamchatkaDate } from '@/lib/analytics/kamchatka-day';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const today = kamchatkaDate(new Date());
const DAY = 86_400_000;
const day = (days: number) => new Date(Date.now() + days * DAY).toISOString().slice(0, 10);
const base = { duration_type: 'single_day', multi_day_count: null, duration_hours: 8 };

describe('acceptsAnyDate: календаря нет и окна сезона нет', () => {
  it.each([
    ['сезон не записан', { keeps_schedule: false, season_start: null, season_end: null }, true],
    ['сезон кончился', { keeps_schedule: false, season_start: '2020-06-01', season_end: '2020-09-15' }, true],
    ['сезон короче тура', { keeps_schedule: false, season_start: day(10), season_end: day(10), multi_day_count: 5 }, true],
    ['сезон идёт — окно сезона', { keeps_schedule: false, season_start: day(-10), season_end: day(60) }, false],
    ['сезон впереди — окно сезона', { keeps_schedule: false, season_start: day(100), season_end: day(200) }, false],
    ['календарь есть', { keeps_schedule: true, season_start: null, season_end: null }, false],
    ['календарь не прочитан (null)', { keeps_schedule: null, season_start: null, season_end: null }, false],
    ['поля календаря нет', { season_start: null, season_end: null }, false],
  ] as const)('%s → %s', (_name, t, expected) => {
    expect(acceptsAnyDate({ ...base, ...t }, today)).toBe(expected);
  });
});

type Tour = NonNullable<React.ComponentProps<typeof MarketplaceClient>['initialTours']>[number];
const tour = (n: number, extra: Partial<Tour>): Tour => ({
  id: n, slug: `tur-${n}`, title: `Тур ${n}`, description: 'Описание', short_description: null,
  base_price: 25000, price_old: null, price_unit: 'per_person', activity_type: 'jeep_safari', location_type: 'volcano',
  location_name: 'Вулкан', tour_image: '/images/activities/jeep.jpg', operator_name: 'Компания', operator_id: 'p1',
  operator_verified: null, operator_slug: 'op', operator_public: true, bookings_count: 0,
  duration_hours: 8, duration_type: 'single_day', multi_day_count: null, difficulty: 'easy', included: null,
  season_start: null, season_end: null, has_availability: false, ...extra,
});
const KEY = JSON.stringify({ search: '', activityFilter: '', sort: 'recommended', difficulty: '', priceRange: '', durationType: '' });

/** Текст карточки тура: ссылка-подложка карточки подписана названием, её родитель — сама карточка. */
function cardText(title: string): string {
  const link = screen.getByRole('link', { name: title });
  return (link.parentElement?.textContent ?? '').replace(/\s+/g, ' ');
}

describe('карточка каталога', () => {
  it('у тура, который принимает любую дату, — «Любая дата — места подтвердит оператор»; у остальных — прежнее', () => {
    const list = [
      tour(1, { keeps_schedule: false }),
      tour(2, { keeps_schedule: false, season_start: '2020-06-01', season_end: '2020-09-15' }),
      tour(3, { keeps_schedule: true }),
      tour(4, {}),
      tour(5, { keeps_schedule: false, season_start: day(-10), season_end: day(60) }),
      tour(6, { keeps_schedule: true, has_availability: true, season_start: day(-10), season_end: day(60) }),
    ];
    render(<MarketplaceClient initialTours={list} initialTotal={list.length} initialKey={KEY} summary={null} />);

    // Сезон не записан и сезон кончился — любая дата.
    for (const t of ['Тур 1', 'Тур 2']) {
      expect(cardText(t), t).toContain(ANY_DATE_LINE);
      expect(cardText(t), t).not.toMatch(/Даты по запросу|Сезон завершён/);
    }
    // Календарь есть, свободных дат нет — любую дату тур не принимает.
    expect(cardText('Тур 3')).toContain('Даты по запросу');
    expect(cardText('Тур 3')).not.toContain(ANY_DATE_LINE);
    // Поле календаря не пришло — не знаем, строка прежняя.
    expect(cardText('Тур 4')).toContain('Даты по запросу');
    expect(cardText('Тур 4')).not.toContain(ANY_DATE_LINE);
    // Сезон идёт — окно сезона, его строка.
    expect(cardText('Тур 5')).toMatch(/Сезон .+, даты — по запросу у оператора/);
    expect(cardText('Тур 5')).not.toContain(ANY_DATE_LINE);
    // Есть даты — строки статуса на карточке нет (11.12: «Есть даты» убрано), и «любая дата» тоже не сказана.
    expect(cardText('Тур 6')).not.toContain('Есть даты');
    expect(cardText('Тур 6')).not.toMatch(/Даты по запросу|Сезон/);
    expect(cardText('Тур 6')).not.toContain(ANY_DATE_LINE);
  });

  it('тур «в любой день сезона», открытый сейчас, говорит своё, а не «любая дата»', () => {
    const list = [tour(7, { keeps_schedule: false, any_day_open: true, season_start: day(-10), season_end: day(60) })];
    render(<MarketplaceClient initialTours={list} initialTotal={1} initialKey={KEY} summary={null} />);
    expect(cardText('Тур 7')).not.toContain(ANY_DATE_LINE);
  });

  it('строка не обещает мест: ни числа, ни слова «свободно»', () => {
    expect(ANY_DATE_LINE).not.toMatch(/\d|свобод/i);
  });
});

const plate = (id: string, extra: Partial<Plate>): Plate => ({
  id, slug: `tour-${id}`, kind: 'tour', title: `Тур ${id}`, description: 'Описание', imageUrl: `/images/${id}.jpg`,
  priceFrom: 10000, category: 'jeep_safari', locationType: null, volcanoStatus: null, priceUnit: 'per_person',
  operatorName: 'Оператор', operatorSlug: null, operatorPublic: null, durationType: null, multiDayCount: null,
  durationHours: 8, cancellationPolicy: null, availability: 'season_over', ...extra,
});

describe('главная', () => {
  it('десктоп: у тура с любой датой — та же строка, у тура с кончившимся сезоном и календарём — прежняя', () => {
    const plates = [
      plate('a', { acceptsAnyDate: true }),
      plate('b', { acceptsAnyDate: true, availability: 'on_request' }),
      plate('c', { acceptsAnyDate: false }),
    ];
    const { container } = render(<DeskTours plates={plates} total={3} rentalDoor={false} />);
    const text = (container.textContent ?? '').replace(/\s+/g, ' ');
    expect(text.split(ANY_DATE_LINE).length - 1).toBe(2);
    expect(text).toContain('Сезон завершён, даты по запросу');
    expect(text).not.toContain('Даты по запросу ·');
  });

  it('телефон: у тура с кончившимся сезоном, который принимает любую дату, — строка «любая дата», а не «сезон завершён»', () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));
    // С двумя турами лента включает дрейф и спрашивает «меньше движения»: в jsdom такого нет.
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
    const weather: HomeWeather = { kind: 'failed' };
    const data: HomeV8Data = {
      safety: { activeCount: 0, maxSeverity: 0, alerts: [], volcanoes: [], updatedAt: null },
      seismic: { events: [], source: 'none', updatedAt: null, checkedAt: null },
      radar: { hazards: [], center: { lat: 53.04, lng: 158.65, label: 'Петропавловск-Камчатский' } },
      zones: { open: 0, total: 0, updatedAt: null },
      plates: [plate('a', { acceptsAnyDate: true }), plate('b', { acceptsAnyDate: false })],
      transfer: null, stay: null, explore: [], feed: [], stats: [], elements: [],
    };
    const { container } = render(<HomeV8Client data={data} weather={weather} />);
    const head = [...container.querySelectorAll('h2')].find((h) => h.textContent === 'Туры сезона');
    const section = head!.closest('section')!;
    const lines = [...section.querySelectorAll('.avail')].map((el) => el.textContent);
    // Лента карусели может повторять карточки: судим по набору строк.
    expect(new Set(lines)).toEqual(new Set([ANY_DATE_LINE, 'Сезон завершён, даты по запросу']));
  });
});
