/**
 * Карточка места (слово владельца 19.12):
 * 1) «В закладки» → «Хочу сюда» (с сохранением в tourist_wishlist);
 * 2) Компактная плашка «Туры сюда от … ₽» поверх фото с переходом к #tours
 *    строго по турам операторов к этому месту (без Tripster);
 * 3) Блок «Навигатор» показывает реальную сводку по месту (протяжённость,
 *    сложность, что необходимо) рядом с расчётом пути (mayNavigate: false).
 */
import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import type { PlaceData, PlaceTour } from '@/components/places/types';
import { placeRouteBrief, placeToursBadge } from '@/components/places/place-route-brief';
import PlaceHero from '@/components/places/PlaceHero';
import { PlaceOwnRoute } from '@/components/places/PlaceOwnRoute';
import PlaceActionsRow from '@/components/places/PlaceActionsRow';

const wishlistMock = vi.hoisted(() => ({
  on: false,
  toggle: vi.fn(),
  localOnly: false,
  localHint: null as string | null,
}));

vi.mock('@/hooks/use-wishlist', () => ({
  useWishlist: () => wishlistMock,
  WISHLIST_LOCAL_ONLY_HINT: 'Сохранено на этом устройстве, ждёт связи',
}));
vi.mock('@/lib/share', () => ({ shareLink: async () => 'copied', shareOutcomeMessage: () => null }));
vi.mock('next/image', () => ({
  default: (p: { src: string; alt: string; className?: string }) =>
    React.createElement('img', { src: p.src, alt: p.alt, className: p.className }),
}));
vi.mock('next/link', () => ({
  default: (p: { href: string; children: React.ReactNode; className?: string; 'aria-label'?: string }) =>
    React.createElement('a', { href: p.href, className: p.className, 'aria-label': p['aria-label'] }, p.children),
}));
vi.mock('@/components/shared/LeafletMap', () => ({
  default: () => React.createElement('div', { 'data-testid': 'leaflet-map-stub' }),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  wishlistMock.on = false;
  wishlistMock.localOnly = false;
  wishlistMock.localHint = null;
  wishlistMock.toggle.mockReset();
});

function tour(over: Partial<PlaceTour> = {}): PlaceTour {
  return {
    id: 't1',
    slug: 't1',
    title: 'Тур к вулкану',
    basePrice: 18000,
    priceUnit: 'per_person',
    durationType: 'day',
    multiDayCount: null,
    durationHours: 8,
    seasonStart: null,
    seasonEnd: null,
    nearestFreeDate: null,
    anyDayOpen: null,
    keepsSchedule: true,
    partnerId: 'p1',
    operatorName: 'Оператор',
    operatorSlug: 'operator',
    operatorPublic: true,
    partnerVerified: true,
    linkKind: 'main_place',
    ...over,
  };
}

function placeSafetyEco(
  safetyOver: Partial<PlaceData['safety']> = {},
  ecoOver: Partial<NonNullable<PlaceData['eco']>> | null = null,
): Pick<PlaceData, 'safety' | 'eco'> {
  return {
    safety: {
      source: 'manual',
      difficultyLevel: null,
      altitudeM: null,
      altitudeDiffM: null,
      distanceKm: null,
      terrainType: null,
      nearestMedicalKm: null,
      emergencyAccess: null,
      phoneRangerMches: null,
      satCommunicatorRequired: null,
      rulesRequired: null,
      weatherThreshold: null,
      hazardTypes: [],
      capacityPerDay: null,
      optimalGroupSize: null,
      openFromDate: null,
      openToDate: null,
      requiredGear: [],
      connectivity: null,
      registrationRequired: false,
      medicalInfo: null,
      ...safetyOver,
    },
    eco: ecoOver
      ? { zone: 'natural_park', permitRequired: null, rules: null, permitUrl: null, ...ecoOver }
      : null,
  };
}

describe('PlaceActionsRow: кнопка «Хочу сюда»', () => {
  it('показывает «Хочу сюда», держит aria-pressed и вызывает toggle из useWishlist', () => {
    render(<PlaceActionsRow placeId="p1" name="Вулкан Авачинский" />);
    const btn = screen.getByRole('button', { name: 'Хочу сюда' });
    expect(btn.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(btn);
    expect(wishlistMock.toggle).toHaveBeenCalledTimes(1);
  });

  it('в активном состоянии сохраняет короткую подпись «Хочу сюда» и aria-pressed=true', () => {
    wishlistMock.on = true;
    wishlistMock.localOnly = true;
    wishlistMock.localHint = 'Сохранено на этом устройстве. Войдёте — появится и в аккаунте';
    render(<PlaceActionsRow placeId="p1" name="Вулкан Авачинский" />);
    const btn = screen.getByRole('button', { name: /^Хочу сюда\. Сохранено на этом устройстве/ });
    expect(btn.getAttribute('aria-pressed')).toBe('true');
    expect(btn.textContent).toBe('Хочу сюда');
  });
});

describe('placeToursBadge и PlaceHero: плашка «Туры сюда от … ₽»', () => {
  it('берёт минимальную положительную цену только среди main_place и waypoint', () => {
    const badge = placeToursBadge(
      [
        tour({ id: 'u', basePrice: 5000, linkKind: 'unknown' }),
        tour({ id: 'a', basePrice: 18000, linkKind: 'main_place' }),
        tour({ id: 'b', basePrice: 10000, linkKind: 'waypoint' }),
        tour({ id: 'c', basePrice: null, linkKind: 'main_place' }),
      ],
      'ok',
    );
    expect(badge).toEqual({
      href: '#tours',
      label: `Туры сюда от ${(10000).toLocaleString('ru-RU')} ₽`,
    });
  });

  it('если туры операторов к месту есть, но цена не записана — показывает «Туры сюда» без цены', () => {
    const badge = placeToursBadge(
      [tour({ basePrice: null, linkKind: 'main_place' }), tour({ id: 't2', basePrice: 0, linkKind: 'waypoint' })],
      'ok',
    );
    expect(badge).toEqual({ href: '#tours', label: 'Туры сюда' });
  });

  it('не смешивает несовместимые единицы цены и подписывает единицу для per_tour', () => {
    const mixed = placeToursBadge(
      [
        tour({ id: 'g', basePrice: 8000, priceUnit: 'per_day_per_person' }),
        tour({ id: 'p', basePrice: 18000, priceUnit: 'per_person' }),
      ],
      'ok',
    );
    expect(mixed).toEqual({
      href: '#tours',
      label: `Туры сюда от ${(18000).toLocaleString('ru-RU')} ₽`,
    });

    const onlyGroup = placeToursBadge([tour({ basePrice: 48000, priceUnit: 'per_tour' })], 'ok');
    expect(onlyGroup).toEqual({
      href: '#tours',
      label: `Туры сюда от ${(48000).toLocaleString('ru-RU')} ₽/группа`,
    });

    const incompatible = placeToursBadge(
      [
        tour({ id: 'g', basePrice: 48000, priceUnit: 'per_tour' }),
        tour({ id: 'd', basePrice: 12000, priceUnit: 'per_day_per_person' }),
      ],
      'ok',
    );
    expect(incompatible).toEqual({ href: '#tours', label: 'Туры сюда' });

    const unknownUnit = placeToursBadge([tour({ basePrice: 15000, priceUnit: null })], 'ok');
    expect(unknownUnit).toEqual({ href: '#tours', label: 'Туры сюда' });
  });

  it('не показывает плашку, если туров нет, все unknown или toursState !== ok', () => {
    expect(placeToursBadge([], 'empty')).toBeNull();
    expect(placeToursBadge([tour({ linkKind: 'unknown' })], 'ok')).toBeNull();
    expect(placeToursBadge([tour({ basePrice: 10000 })], 'failed')).toBeNull();
    expect(placeToursBadge([tour({ basePrice: 10000 })], 'empty')).toBeNull();
  });

  it('PlaceHero в компактном режиме рисует кликабельную плашку <a href="#tours"> поверх фото', () => {
    const badge = placeToursBadge([tour({ basePrice: 18000 })], 'ok');
    render(
      <PlaceHero
        compact
        placeId="avacha"
        name="Вулкан Авачинский"
        locationType="volcano"
        lat={53.255}
        lng={158.836}
        photoUrl="https://example.test/avacha.jpg"
        photoCount={1}
        toursBadge={badge}
      />,
    );
    const link = screen.getByRole('link', { name: /Туры сюда от 18\s000 ₽/ });
    expect(link.getAttribute('href')).toBe('#tours');
    expect(link.hasAttribute('data-place-tours-badge')).toBe(true);
  });

  it('PlaceHero не рисует плашку, если toursBadge равен null', () => {
    const { container } = render(
      <PlaceHero
        compact
        placeId="akvarium"
        name="Урочище Аквариум"
        locationType="other"
        lat={53.1}
        lng={158.2}
        photoUrl="https://example.test/akvarium.jpg"
        photoCount={1}
        toursBadge={null}
      />,
    );
    expect(container.querySelector('[data-place-tours-badge]')).toBeNull();
  });
});

describe('placeRouteBrief и PlaceOwnRoute: сводка пути в «Навигаторе»', () => {
  it('собирает только реально записанные поля (сложность, протяжённость, что необходимо)', () => {
    const brief = placeRouteBrief(
      placeSafetyEco(
        {
          difficultyLevel: 4,
          distanceKm: 16,
          requiredGear: ['треккинговые ботинки', 'тёплая одежда'],
          registrationRequired: true,
          satCommunicatorRequired: true,
        },
        { permitRequired: true },
      ),
    );
    expect(brief).toEqual({
      difficulty: 'Сложный',
      distanceKm: 16,
      required: ['треккинговые ботинки', 'тёплая одежда', 'пропуск в ООПТ', 'регистрация в МЧС', 'спутниковый мессенджер'],
    });
  });

  it('возвращает null, если у места ничего из сводки не записано', () => {
    expect(placeRouteBrief(placeSafetyEco())).toBeNull();
  });

  it('показывает сводку сразу при запуске «Навигатора» (даже при отказе геолокации) и не рисует «Начать маршрут»', async () => {
    vi.stubGlobal('navigator', {
      geolocation: {
        getCurrentPosition: (_ok: unknown, err: (e: { code: number }) => void) => err({ code: 1 }),
      },
    });
    const brief = placeRouteBrief(
      placeSafetyEco({ difficultyLevel: 3, distanceKm: 12, requiredGear: ['треккинговые палки'] }),
    );
    const { container } = render(
      <PlaceOwnRoute lat={53.255} lng={158.836} name="Вулкан Авачинский" brief={brief} />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Построить путь/ }));
    await waitFor(() => {
      expect(container.querySelector('[data-place-route-brief]')).not.toBeNull();
    });
    const box = container.querySelector('[data-place-route-brief]')!;
    expect(box.textContent).toContain('Протяжённость:');
    expect(box.textContent).toContain('12 км');
    expect(box.textContent).toContain('Сложность:');
    expect(box.textContent).toContain('Средний');
    expect(box.textContent).toContain('Что необходимо:');
    expect(box.textContent).toContain('треккинговые палки');
    expect(screen.queryByText(/Начать маршрут/i)).toBeNull();
  });

  it('сохраняет сводку при переключении на вкладку режима с отказом', async () => {
    vi.stubGlobal('navigator', {
      geolocation: {
        getCurrentPosition: (ok: (p: { coords: { latitude: number; longitude: number } }) => void) =>
          ok({ coords: { latitude: 53.0, longitude: 158.0 } }),
      },
    });
    vi.stubGlobal('fetch', vi.fn((_url: string, init: { body: string }) => {
      const mode = (JSON.parse(init.body) as { mode: 'foot' | 'car' }).mode;
      if (mode === 'foot') {
        return Promise.resolve({
          json: () => Promise.resolve({ success: true, result: { status: 'not_found', reason: 'Тропы нет' } }),
        });
      }
      return Promise.resolve({
        json: () => Promise.resolve({
          success: true,
          result: {
            status: 'found',
            options: [{
              id: 'calculated-car',
              title: 'Вулкан Авачинский',
              distanceKm: 25,
              lineGrade: null,
              difficulty: null,
              elevationGainM: null,
              waypointNames: [],
              calculated: {
                geometry: { type: 'LineString', coordinates: [[158.0, 53.0], [158.836, 53.255]] },
                distanceM: 25000,
                durationS: 2400,
                originSnapped: { lat: 53.0, lon: 158.0, snapDistanceM: 10 },
                destinationSnapped: { lat: 53.255, lon: 158.836, snapDistanceM: 10 },
                provider: 'Ведар — свой дорожный граф Камчатки',
                builtAt: new Date().toISOString(),
                traffic: false,
                mayDisplay: true,
                mayNavigate: false,
                mayPersist: false,
                travelMode: 'car',
              },
            }],
          },
        }),
      });
    }));

    const brief = placeRouteBrief(placeSafetyEco({ difficultyLevel: 4, requiredGear: ['кошки'] }));
    const { container } = render(
      <PlaceOwnRoute lat={53.255} lng={158.836} name="Вулкан Авачинский" brief={brief} />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Построить путь/ }));
    await waitFor(() => {
      expect(screen.getByText(/Пешком — нет/)).toBeTruthy();
    });
    fireEvent.click(screen.getByText(/Пешком — нет/));
    expect(container.querySelector('[data-place-route-brief]')?.textContent).toContain('кошки');
    expect(container.querySelector('[data-place-route-brief]')?.textContent).toContain('Сложный');
  });
});
