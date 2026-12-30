/**
 * Карточка маршрута целиком: снятое описание (1261) — словами, а не пустым
 * местом; переписанное — текстом, без объяснения.
 *
 * Компонент объяснения проверен отдельно (route-descriptions-withdrawn);
 * здесь — что карточка его действительно ставит и кормит признаком из
 * загрузчика. Без этого рендера объяснение могло бы лежать в файле, не
 * доходя до экрана (решение владельца 13.10: сторож судит поведение).
 */
import React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/routes/r1',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('next/dynamic', () => ({ default: () => function Stub() { return null; } }));
vi.mock('@/components/layout/Header', () => ({ Header: () => null }));
vi.mock('@/components/shared/BottomNav', () => ({ default: () => null }));
vi.mock('@/components/shared/EmergencyAction', () => ({ default: () => null, EmergencyAction: () => null }));
vi.mock('@/components/safety/SafetyWarnings', () => ({ default: () => null }));
vi.mock('@/components/shared/AssistantButton', () => ({ AssistantButton: () => null }));
vi.mock('@/hooks/useSourceTracker', () => ({ useSourceTracker: () => undefined }));
vi.mock('@/hooks/use-catalog-return', () => ({ useCatalogReturnHref: () => '/routes' }));

import RouteDetailClient, { type RouteDetail } from '@/app/routes/[id]/_RouteDetailClient';

const NOTICE = /Описание этого маршрута было написано не по источникам/;

function route(over: Partial<RouteDetail>): RouteDetail {
  return {
    id: 'r1', category: 'trekking', locationType: null, activityType: 'hiking',
    title: 'Авачинский вулкан: путь на вершину', description: '',
    lat: null, lng: null, sourceUrl: null, sourceName: null,
    priceFrom: null, season: null, difficulty: null, durationDays: null, bestMonths: null,
    altitude: null, groupSizeMax: null, dangerLevel: null, equipment: null, kuzmichReview: null,
    photos: null, offers: [], hasRealImage: false, waypointPhotos: null,
    mchsRequired: false, mchsPhone: null, parkName: null, parkSlug: null, parkApprovalUrl: null,
    hazards: null, distanceKm: null, elevationGainM: null, elevationLossM: null,
    elevationMinM: null, elevationMaxM: null, surfaceTypes: null, durationHours: null,
    pdfUrl: null, officialPassportUrl: null, passportAgency: null,
    ...over,
  } as RouteDetail;
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 503, json: async () => ({}) })));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('карточка маршрута: снятое описание', () => {
  it('описание снято и не переписано — объяснение словами', () => {
    render(<RouteDetailClient id="r1" initialRoute={route({ description: '', descriptionWithdrawn: true })} initialRelated={[]} />);
    expect(screen.getByText(NOTICE)).toBeTruthy();
  });

  it('переписанное по источникам — текстом, без объяснения', () => {
    render(<RouteDetailClient id="r1" initialRoute={route({ description: 'Подъём от Авачинского перевала по паспорту маршрута.', descriptionWithdrawn: false })} initialRelated={[]} />);
    expect(screen.queryByText(NOTICE)).toBeNull();
    expect(screen.getByText(/по паспорту маршрута/)).toBeTruthy();
  });

  it('описания нет, место из имени описано — текст о месте; своё описание есть — блока о месте нет', () => {
    const goalPlace = { name: 'Опала', slug: 'opala', paragraphs: ['Опала — вулкан на юге Камчатки.'] };
    const { container, unmount } = render(<RouteDetailClient id="r1" initialRoute={route({ description: '', goalPlace })} initialRelated={[]} />);
    expect(container.querySelector('[data-route-goal-place]')?.textContent).toContain('Опала — вулкан на юге Камчатки.');
    unmount();
    const own = render(<RouteDetailClient id="r1" initialRoute={route({ description: 'Подъём по паспорту маршрута.', goalPlace })} initialRelated={[]} />);
    expect(own.container.querySelector('[data-route-goal-place]')).toBeNull();
  });

  it('не снятое и пустое — без объяснения: молчание тут не наша правка', () => {
    render(<RouteDetailClient id="r1" initialRoute={route({ description: '' })} initialRelated={[]} />);
    expect(screen.queryByText(NOTICE)).toBeNull();
  });
});

describe('маршрут без описания: первым — факты, а не слова об убранном тексте (23.12)', () => {
  const wp = (placeName: string, linkKind: 'waypoint' | 'nearby' | 'unknown') => ({
    position: 0, isStart: false, isEnd: false, notes: null, placeId: placeName, placeName,
    locationType: null, lat: null, lng: null, altitudeM: null, hazardTypes: [], linkKind,
  });
  const RELIEF = {
    reliable: true, elevationSource: 'dem', minM: 170, maxM: 1541,
    points: [{ dM: 0, zM: 170 }, { dM: 31900, zM: 1541 }],
  };
  const bare = (over: Partial<RouteDetail> = {}) => route({
    title: 'Чистинские (Аагские) нарзаны', descriptionWithdrawn: true, distanceKm: 31.9, elevationGainM: 1163,
    relief: RELIEF, waypoints: [wp('Экструзия Верблюд', 'waypoint'), wp('Неразмеченная', 'unknown'), wp('Музей', 'nearby')],
    ...over,
  });
  const show = (r: RouteDetail) => render(<RouteDetailClient id="r1" initialRoute={r} initialRelated={[]} />).container;
  const lead = (c: HTMLElement) => c.querySelector('[data-route-fact-lead]')?.textContent?.replace(/\s/g, ' ') ?? null;

  it('длина, набор, высоты и точки пути; строка об убранном — после фактов', () => {
    const c = show(bare());
    expect(lead(c)).toBe('Чистинские (Аагские) нарзаны — маршрут на Камчатке: длина 31,9 км, набор высоты 1 163 м. '
      + 'Высота по линии маршрута — от 170 до 1 541 м над уровнем моря (по модели рельефа). Точки на пути: Экструзия Верблюд.');
    const el = c.querySelector('[data-route-fact-lead]')!;
    const after = (sel: Element) => Boolean(el.compareDocumentPosition(sel) & Node.DOCUMENT_POSITION_FOLLOWING);
    const note = c.querySelector('[data-route-withdrawn]')!;
    const points = [...c.querySelectorAll('h2')].find((h) => h.textContent === 'Точки маршрута')!;
    expect(after(points)).toBe(true);
    expect(Boolean(points.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
  });

  it('время, сложность и территория — когда записаны; точка из имени не повторяется', () => {
    const text = lead(show(bare({
      title: 'Вулкан Асача', durationHours: 6, difficulty: 'hard', parkName: 'Природный парк «Налычево»',
      relief: null, waypoints: [wp('Асача', 'waypoint')],
    })))!;
    expect(text).toMatch(/время в пути 6 ч/);
    expect(text).toMatch(/^Вулкан Асача — маршрут на Камчатке: сложный, длина/);
    expect(text).toMatch(/Территория: Природный парк «Налычево»\.$/);
    expect(text).not.toMatch(/Точки на пути|Высота по линии/);
  });

  it('фактов нет — абзаца нет, строка об убранном остаётся', () => {
    const c = show(bare({ distanceKm: null, elevationGainM: null, relief: null, waypoints: [] }));
    expect(lead(c)).toBeNull();
    expect(c.querySelector('[data-route-withdrawn]')).not.toBeNull();
  });

  it('описание есть — ни абзаца из фактов, ни строки', () => {
    const c = show(bare({ description: 'Подъём от перевала по паспорту.', descriptionWithdrawn: false }));
    expect(lead(c)).toBeNull();
    expect(c.querySelector('[data-route-withdrawn]')).toBeNull();
  });

  it('в длину вошёл подъезд — сказано; длина из паспорта — не говорим; чужая линия — без её высот', () => {
    // Место — у конца линии, начало линии в десятках километров от него.
    const track: [number, number][] = Array.from({ length: 41 }, (_, i) => [53 + i * 0.01, 158]);
    const near = { track, geometrySource: 'external', lat: 53.4, lng: 158 };
    expect(lead(show(bare(near)))).toMatch(/Длина посчитана по всей записанной линии, вместе с дорогой до места\./);
    cleanup();
    expect(lead(show(bare({ ...near, distanceNote: 'в одну сторону' })))).not.toMatch(/дорогой до места/);
    cleanup();
    const c = show(bare({ ...near, lat: 53.4, lng: 158.06 }));
    expect(c.textContent).toMatch(/Линия записана, но проходит/);
    expect(lead(c)).not.toMatch(/Высота по линии/);
  });
});
