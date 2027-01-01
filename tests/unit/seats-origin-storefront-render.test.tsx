/**
 * Дата, которую открыл Ведар (метка 1543, план броней, пункт 0.8, часть
 * «витрины»): страницы рисуют слова сервера вместо числа мест. Судит рендер
 * на ответе той формы, что отдают сборки и API (их самих —
 * seats-origin-storefront.test.ts):
 *  - карточка тура на странице маршрута — «дата · места не подтверждены
 *    оператором», без «N мест» и без зелёной галочки; форма заявки получает
 *    строку о дате;
 *  - календарь /calendar — у тура дня пометка вместо «N мест» и без
 *    «Мало/Много мест», шапка дня без суммы мест; форма — предел группы тура
 *    и строка о дате;
 *  - поиск туров агента-партнёра — пометка и предел группы вместо «Мест: N/M»,
 *    объяснение одно;
 *  - окно заявки этих страниц (настоящее, с настоящей формой) — строка о дате
 *    доходит до формы, когда выбрана дата Ведара.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react';

const modal = vi.hoisted(() => ({ props: [] as Array<Record<string, unknown>> }));
const search = vi.hoisted(() => ({ params: new URLSearchParams() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/routes/r1',
  useSearchParams: () => search.params,
}));
vi.mock('next/dynamic', () => ({ default: () => function Stub() { return null; } }));
vi.mock('@/components/layout/Header', () => ({ Header: () => null }));
vi.mock('@/components/shared/BottomNav', () => ({ default: () => null }));
vi.mock('@/components/shared/EmergencyAction', () => ({ default: () => null, EmergencyAction: () => null }));
vi.mock('@/components/safety/SafetyWarnings', () => ({ default: () => null }));
vi.mock('@/components/shared/AssistantButton', () => ({ AssistantButton: () => null }));
vi.mock('@/hooks/useSourceTracker', () => ({ useSourceTracker: () => undefined }));
vi.mock('@/hooks/use-catalog-return', () => ({ useCatalogReturnHref: () => '/routes' }));
vi.mock('@/components/booking/TourPaymentModal', () => ({
  default: (p: Record<string, unknown>) => { modal.props.push(p); return null; },
}));

import RouteDetailClient, { type RouteDetail } from '@/app/routes/[id]/_RouteDetailClient';
import CalendarClient from '@/app/calendar/_CalendarClient';
import FindToursClient from '@/app/hub/agent/find/_FindToursClient';
import { VEDAR_SEATS_DATE_TEXT, VEDAR_SEATS_TAG, VEDAR_SEATS_TOURIST_NOTE } from '@/lib/tours/seats-origin';

const WORDS = { tag: VEDAR_SEATS_TAG, dateNote: VEDAR_SEATS_DATE_TEXT };

function stubFetch(handler: (url: string) => unknown) {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const body = handler(String(url));
    return { ok: body !== null, status: body !== null ? 200 : 503, json: async () => body ?? {} };
  }));
}

beforeEach(() => { modal.props = []; search.params = new URLSearchParams(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('карточка маршрута: тур с датой, которую открыл Ведар', () => {
  const offer = (tourId: number, over: Record<string, unknown>) => ({
    tourId, tourSlug: null, tourName: `Тур ${tourId}`, shortDesc: null, priceBase: 9000, priceOld: null, priceUnit: 'per_person',
    durationHours: 8, durationType: 'single_day', multiDayCount: null, difficulty: null, maxGroupSize: 10, minGroupSize: 1,
    groupSizeUnlimited: false, rating: null, reviewCount: null, included: [], seasonStart: null, seasonEnd: null,
    operator: { id: `p${tourId}`, name: `Компания ${tourId}`, slug: null, isPublic: null, rating: null, reviewCount: null, verified: false },
    tourImage: null, operatorHeroImage: null, nextDeparture: '2027-07-18', nextSlots: null, nextVedarSeats: null, datesState: 'ok',
    ...over,
  });
  const route = (offers: unknown[]): RouteDetail => ({
    id: 'r1', category: 'trekking', locationType: null, activityType: 'boat', title: 'Бухты', description: '',
    lat: null, lng: null, sourceUrl: null, sourceName: null, priceFrom: null, season: null, difficulty: null,
    durationDays: null, bestMonths: null, altitude: null, groupSizeMax: null, dangerLevel: null, equipment: null,
    kuzmichReview: null, photos: null, offers, hasRealImage: false, waypointPhotos: null, mchsRequired: false,
    mchsPhone: null, parkName: null, parkSlug: null, parkApprovalUrl: null, hazards: null, distanceKm: null,
    distanceNote: null, elevationGainM: null, elevationLossM: null, elevationMinM: null, elevationMaxM: null,
    surfaceTypes: null, durationHours: null, pdfUrl: null, officialPassportUrl: null, passportAgency: null,
  } as unknown as RouteDetail);

  it('пометка у даты вместо «N мест», без зелёной галочки; у даты оператора — предупреждение без числа мест', () => {
    stubFetch(() => null);
    render(<RouteDetailClient id="r1" initialRoute={route([
      offer(1, { nextVedarSeats: WORDS }),
      offer(2, { nextSlots: undefined, lowAvailability: true }),
    ])} initialRelated={[]} />);
    const marked = Array.from(document.querySelectorAll('[data-vedar-seats]'));
    expect(marked.length).toBeGreaterThan(0);
    for (const el of marked) {
      expect(el.textContent).toContain(VEDAR_SEATS_TAG);
      expect(el.textContent).not.toMatch(/мест ·/);
      expect(el.querySelector('svg')).toBeNull();
    }
    // Тур оператора с 2 местами — предупреждение без числа.
    expect(screen.getAllByText(/мало мест ·/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/2 мест ·/)).toBeNull();
  });

  // 30.12: тур к месту на пути — не тур «на маршрут», карточка так и говорит.
  it('тур к месту пути подписан местом, и заголовок это называет; прямой тур — «на маршрут»', () => {
    stubFetch(() => null);
    const heads = () => screen.getAllByRole('heading', { level: 2 }).map((h) => (h.textContent ?? '').split(' · ')[0]).filter((t) => /^\d+ тур/.test(t));
    render(<RouteDetailClient id="r1" initialRoute={route([offer(1, { viaPlace: 'Авачинский перевал' }), offer(2, {})])} initialRelated={[]} />);
    expect(new Set(heads())).toEqual(new Set(['2 тура к местам маршрута']));
    expect(screen.getByTestId('route-tours-price').textContent).toMatch(/^Туры к местам маршрута: от/);
    expect(screen.getAllByText('К месту на этом маршруте: Авачинский перевал').length).toBe(heads().length);
    cleanup();
    render(<RouteDetailClient id="r1" initialRoute={route([offer(2, {})])} initialRelated={[]} />);
    expect(new Set(heads())).toEqual(new Set(['1 тур на маршрут']));
    expect(screen.queryByText(/К месту на этом маршруте/)).toBeNull();
  });

  it('«Отправить заявку» у такого тура — форма получает строку и все даты Ведара тура, а не одну ближайшую', () => {
    stubFetch(() => null);
    const booking = { dateNote: VEDAR_SEATS_DATE_TEXT, dates: ['2027-07-18', '2027-07-25'] };
    render(<RouteDetailClient id="r1" initialRoute={route([offer(1, { nextVedarSeats: WORDS, bookingVedarSeats: booking })])} initialRelated={[]} />);
    fireEvent.click(screen.getAllByRole('button', { name: 'Отправить заявку' })[0]!);
    expect(modal.props.at(-1)!.vedarSeats).toEqual(booking);
  });

  // 01.01: в колонке 360px карточка стояла в ряд с фото, и «15 000 ₽» ломалось по цифре в строке.
  it('в боковой колонке карточка стоит столбцом, цена не переносится', () => {
    stubFetch(() => null);
    render(<RouteDetailClient id="r1" initialRoute={route([offer(1, { priceBase: 15000 })])} initialRelated={[]} />);
    const cards = Array.from(document.querySelectorAll<HTMLElement>('[data-offer-card]'));
    expect(cards.length).toBeGreaterThan(0);
    for (const card of cards) {
      // В ряд — только с верхней границей lg: без неё ряд доходит до боковой колонки.
      expect([...card.classList].filter((c) => c.endsWith('flex-row'))).toEqual(['md:max-lg:flex-row']);
      expect(within(card).getByText(/^15\s000 ₽$/).classList.contains('whitespace-nowrap')).toBe(true);
    }
  });

  it('у тура оператора форма строки о дате не получает', () => {
    stubFetch(() => null);
    render(<RouteDetailClient id="r1" initialRoute={route([offer(2, { nextSlots: 6 })])} initialRelated={[]} />);
    fireEvent.click(screen.getAllByRole('button', { name: 'Отправить заявку' })[0]!);
    expect(modal.props.at(-1)!.vedarSeats).toBeNull();
  });
});

describe('календарь /calendar: тур дня с датой, которую открыл Ведар', () => {
  const tour = (id: number, over: Record<string, unknown>) => ({
    tourId: id, title: `Тур ${id}`, description: null, activityType: 'boat', activityLabel: 'Морская прогулка',
    locationName: null, price: 9000, priceUnit: 'per_person', durationHours: 8, durationType: null,
    availabilityLevel: 'many', vedarSeats: null, weatherStatus: 'ok',
    operator: { id: 'p1', name: 'Компания', verified: true, rating: null, reviewCount: null, slug: null, isPublic: null },
    ...over,
  });
  const MONTH = (free: number | null) => ({
    success: true, activities: [],
    days: [{ date: '2026-11-17', tourCount: 2, freeSlots: free, priceFrom: 9000, activities: ['boat'], operators: 2 }],
  });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-16T12:00:00'));
  });

  it('пометка вместо «N мест» и без «Мало/Много мест»; шапка дня без суммы мест', async () => {
    stubFetch((url) => url.startsWith('/api/availability/day')
      ? { success: true, tours: [tour(1, { freeSlots: null, availableSlots: null, bookedSlots: null, vedarSeats: WORDS }), tour(2, {})] }
      : MONTH(null));
    render(<CalendarClient />);
    const first = (await screen.findByText('Тур 1')).closest('.ds-card') as HTMLElement;
    const second = screen.getByText('Тур 2').closest('.ds-card') as HTMLElement;
    expect(within(first).getByText(VEDAR_SEATS_TAG)).toBeTruthy();
    expect(first.textContent).not.toMatch(/\d+ мест|Мало мест|Есть места|Много мест/);
    expect(within(second).getByText('Есть места')).toBeTruthy();
    expect(second.textContent).not.toMatch(/\d+ мест/);
    expect(within(second).getAllByText('Есть места')).toHaveLength(1);
    expect(within(second).queryByText('Много мест')).toBeNull();
    // Шапка дня — «2 тура · от 9 000 ₽»: без суммы мест и без висячего «мест» (ревью #4212).
    const header = screen.getByText((_, el) => el?.tagName === 'DIV' && el.children.length === 0 && /^2 тура\s*·/.test(el.textContent ?? ''));
    expect(header.textContent).toMatch(/^2 тура · от /);
    expect(header.textContent).not.toMatch(/мест/);
  });

  it('пришли и число, и пометка — карточка числа не показывает: слова сервера главнее', async () => {
    // Панель дня числа на такой дате не отдаёт (seats-origin-storefront.test.ts);
    // карточка держит то же правило сама, чтобы новый источник числа не открыл его.
    stubFetch((url) => url.startsWith('/api/availability/day')
      ? { success: true, tours: [tour(1, { vedarSeats: WORDS })] }
      : MONTH(null));
    render(<CalendarClient />);
    const card = (await screen.findByText('Тур 1')).closest('.ds-card') as HTMLElement;
    expect(within(card).getByText(VEDAR_SEATS_TAG)).toBeTruthy();
    expect(card.textContent).not.toMatch(/\d+ мест|Мало мест|Есть места|Много мест/);
  });

  it('день без меток — в шапке тоже нет суммы мест', async () => {
    stubFetch((url) => url.startsWith('/api/availability/day') ? { success: true, tours: [tour(2, {})] } : MONTH(14));
    render(<CalendarClient />);
    await screen.findByText('Тур 2');
    expect(document.body.textContent).toContain('2 тура');
    expect(document.body.textContent).not.toContain('14 мест');
  });

  it('заявка на такой тур — форма без предела группы тура, строка о дате есть', async () => {
    stubFetch((url) => url.startsWith('/api/availability/day')
      ? { success: true, tours: [tour(1, { freeSlots: null, availableSlots: null, bookedSlots: null, vedarSeats: WORDS, bookingVedarSeats: { dateNote: VEDAR_SEATS_DATE_TEXT, dates: ['2026-11-17', '2026-11-20'] } })] }
      : MONTH(null));
    render(<CalendarClient />);
    const card = (await screen.findByText('Тур 1')).closest('.ds-card') as HTMLElement;
    fireEvent.click(within(card).getByRole('button', { name: /Заявка на/ }));
    const last = modal.props.at(-1)!;
    expect(last).not.toHaveProperty('maxGroupSize');
    // В форме дату можно сменить: строка нужна на любой дате Ведара тура.
    expect(last.vedarSeats).toEqual({ dateNote: VEDAR_SEATS_DATE_TEXT, dates: ['2026-11-17', '2026-11-20'] });
  });

  it('заявка на тур оператора — форма без числа мест на дату, строки о дате нет', async () => {
    stubFetch((url) => url.startsWith('/api/availability/day') ? { success: true, tours: [tour(2, {})] } : MONTH(14));
    render(<CalendarClient />);
    const card = (await screen.findByText('Тур 2')).closest('.ds-card') as HTMLElement;
    fireEvent.click(within(card).getByRole('button', { name: /Заявка на/ }));
    const last = modal.props.at(-1)!;
    expect(last).not.toHaveProperty('maxGroupSize');
    expect(last.vedarSeats).toBeNull();
  });
});

describe('поиск туров агента-партнёра', () => {
  const slot = (id: number, over: Record<string, unknown>) => ({
    tour_id: id, title: `Тур ${id}`, description: null, activity_type: 'boat', duration_hours: 8, max_participants: 12,
    difficulty: null, operator_id: 1, operator_name: 'Компания', operator_phone: null, available_date: '2099-07-18',
    available_spots: 5, price: '9000', price_unit: 'per_person', ...over,
  });

  it('пометка и предел группы вместо «Мест: N/M»; объяснение — словами сервера, одно', async () => {
    search.params = new URLSearchParams('date_from=2099-07-18');
    stubFetch(() => ({
      success: true,
      data: [slot(1, { available_spots: null, seats_note: VEDAR_SEATS_TAG }), slot(2, {})],
      meta: { seats_note_explain: VEDAR_SEATS_TOURIST_NOTE },
    }));
    render(<FindToursClient />);
    const first = (await screen.findByText('Тур 1')).closest('.ds-card') as HTMLElement;
    const second = screen.getByText('Тур 2').closest('.ds-card') as HTMLElement;
    expect(first.textContent).toContain(`${VEDAR_SEATS_TAG}, группа до 12`);
    expect(first.textContent).not.toMatch(/Мест:/);
    expect(second.textContent).toMatch(/Мест:\s*5\s*\/12/);
    expect(screen.getAllByText(VEDAR_SEATS_TOURIST_NOTE)).toHaveLength(1);
  });

  it('меток нет — объяснения нет', async () => {
    search.params = new URLSearchParams('date_from=2099-07-18');
    stubFetch(() => ({ success: true, data: [slot(2, {})], meta: {} }));
    render(<FindToursClient />);
    await screen.findByText('Тур 2');
    expect(screen.queryByText(VEDAR_SEATS_TOURIST_NOTE)).toBeNull();
  });
});

describe('окно заявки (карточка маршрута, календарь): слова о дате доходят до формы', () => {
  // Выше окно подменено, чтобы читать, что ему передают. Здесь — настоящее
  // окно с настоящей формой: правка, которая потеряет слова по дороге, видна.
  // Форму окно догружает само: здесь нужен настоящий next/dynamic, а не заглушка файла.
  const realModal = async () => {
    vi.doUnmock('next/dynamic');
    vi.resetModules();
    return (await vi.importActual<typeof import('@/components/booking/TourPaymentModal')>(
      '@/components/booking/TourPaymentModal',
    )).default;
  };
  const base = {
    open: true, onClose: () => undefined, tourId: 7, tourName: 'Бухты', operatorName: 'Компания',
    priceBase: 9000, priceUnit: 'per_person', maxGroupSize: 6, nextDeparture: '2099-07-18',
  };

  it('выбрана дата Ведара — форма говорит строку о дате', async () => {
    stubFetch(() => null);
    const Modal = await realModal();
    render(<Modal {...base} vedarSeats={{ dateNote: VEDAR_SEATS_DATE_TEXT, dates: ['2099-07-18'] }} />);
    await screen.findByTestId('booking-date-value');
    expect(document.querySelector('[data-vedar-seats-date]')?.textContent).toBe(VEDAR_SEATS_DATE_TEXT);
  });

  it('дата оператора — строки нет', async () => {
    stubFetch(() => null);
    const Modal = await realModal();
    render(<Modal {...base} vedarSeats={null} />);
    await screen.findByTestId('booking-date-value');
    expect(document.querySelector('[data-vedar-seats-date]')).toBeNull();
    cleanup();
    render(<Modal {...base} vedarSeats={{ dateNote: VEDAR_SEATS_DATE_TEXT, dates: ['2099-07-20'] }} />);
    await screen.findByTestId('booking-date-value');
    expect(document.querySelector('[data-vedar-seats-date]')).toBeNull();
    // Строки нет, потому что выбрана другая дата, а не потому что дата не выбрана.
    expect((document.querySelector('[data-testid="booking-date-value"]') as HTMLInputElement | null)?.value).toBe('2099-07-18');
  });
});
