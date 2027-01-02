// @vitest-environment jsdom
/**
 * Карточка маршрута /routes/[slug] по макету Эскиза v2 (слово владельца 12.12):
 * плоская шапка, компактное фото ~140 px, факты 2×2, явная SSR-ссылка на
 * место, честный статус (только ограничения этого маршрута, без «статус не
 * известен» и ленты края), никакой нижней плашки 112 / МЧС, «Лёгкий» не на
 * 37–45 км.
 */
import React from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/routes/avachinskij-pereval',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('next/dynamic', () => ({ default: () => function Stub() { return null; } }));
vi.mock('@/components/layout/Header', () => ({
  Header: (p: { flat?: boolean; overPhoto?: boolean }) => <header data-testid="hdr" data-flat={p.flat ? '1' : '0'} data-over={p.overPhoto ? '1' : '0'} />,
}));
vi.mock('@/components/shared/BottomNav', () => ({ default: () => null }));
vi.mock('@/components/shared/EmergencyAction', () => ({ default: () => null, EmergencyAction: () => null }));
vi.mock('@/components/safety/SafetyWarnings', () => ({ default: () => null }));
vi.mock('@/components/shared/AssistantButton', () => ({ AssistantButton: () => null }));
vi.mock('@/hooks/useSourceTracker', () => ({ useSourceTracker: () => undefined }));
vi.mock('@/hooks/use-catalog-return', () => ({ useCatalogReturnHref: () => '/routes' }));

import RouteDetailClient, { type RouteDetail } from '@/app/routes/[id]/_RouteDetailClient';
import { routeCardVerdict, routeEmergencyLine, routePlaceAlerts, kmWords, isRouteSpecificAlert, type CardVerdictInput } from '@/lib/routes/route-card-status';
import { routeFactCells } from '@/lib/routes/route-facts-grid';
import { contradictedEasy, difficultyIfNotContradicted, shownDifficultyCode } from '@/lib/routes/difficulty-scale';
import type { RouteSignals } from '@/lib/routes/go-verdict';

const ROOT = process.cwd();
const CLIENT = fs.readFileSync(path.join(ROOT, 'app/routes/[id]/_RouteDetailClient.tsx'), 'utf8');

function route(over: Partial<RouteDetail>): RouteDetail {
  return {
    id: 'r1', category: 'trekking', locationType: null, activityType: 'hiking',
    title: 'Авачинский перевал (база Три вулкана)', description: 'Седловина на высоте 940 м.',
    lat: null, lng: null, sourceUrl: null, sourceName: null,
    priceFrom: null, season: 'июнь – сентябрь, зима', difficulty: 'easy', durationDays: 1, bestMonths: null,
    altitude: null, groupSizeMax: 12, dangerLevel: null, equipment: null, kuzmichReview: null,
    photos: ['https://vedarai.ru/x.jpg'], offers: [], hasRealImage: false, waypointPhotos: null,
    mchsRequired: false, mchsPhone: null, parkName: null, parkSlug: null, parkApprovalUrl: null,
    hazards: null, distanceKm: 5, distanceNote: null, elevationGainM: null, elevationLossM: null,
    elevationMinM: null, elevationMaxM: null, surfaceTypes: null, durationHours: null,
    pdfUrl: null, officialPassportUrl: null, passportAgency: null,
    waypoints: [
      { position: 0, isStart: true, isEnd: false, notes: null, placeId: 'p1', placeSlug: 'avachinskij-pereval',
        placeName: 'Авачинский перевал', locationType: 'mountain', lat: null, lng: null, altitudeM: null,
        hazardTypes: [], linkKind: 'waypoint' },
      { position: 1, isStart: false, isEnd: false, notes: null, placeId: 'p2', placeSlug: 'muzej-lososya',
        placeName: 'Музей лосося', locationType: 'museum', lat: null, lng: null, altitudeM: null,
        hazardTypes: [], linkKind: 'nearby' },
    ],
    ...over,
  } as RouteDetail;
}

const calm: RouteSignals = { alerts: [], volcanoes: [], inSeason: true, weather: null, closures: [] };
const input = (s: Partial<RouteSignals>): CardVerdictInput => ({
  verdict: { status: 'caution', code: 'signals_unknown', reason: 'x', unknown: [], label: 'Осторожно' },
  signals: { ...calm, ...s },
});

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 503, json: async () => ({}) })));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('страница: каркас макета v2', () => {
  it('плоская шапка без фото под ней, <main>, крошки и H1', () => {
    const { container } = render(<RouteDetailClient id="r1" initialRoute={route({})} initialRelated={[]} />);
    const hdr = screen.getByTestId('hdr');
    expect(hdr.getAttribute('data-flat')).toBe('1');
    expect(hdr.getAttribute('data-over')).toBe('0');
    expect(container.querySelector('main#route-main')).not.toBeNull();
    const crumbs = container.querySelector('nav[aria-label="Хлебные крошки"]');
    expect(crumbs?.querySelector('a[href="/routes"]')?.textContent).toBe('Маршруты');
    expect(container.querySelector('main h1')?.textContent).toContain('Авачинский перевал');
  });

  it('фото — полоса 140 px; без фото контейнера нет', () => {
    render(<RouteDetailClient id="r1" initialRoute={route({})} initialRelated={[]} />);
    expect(screen.getByTestId('route-hero').style.height).toBe('140px');
    cleanup();
    render(<RouteDetailClient id="r1" initialRoute={route({ photos: null })} initialRelated={[]} />);
    expect(screen.queryByTestId('route-hero')).toBeNull();
  });

  it('явная ссылка <a href="/places/..."> на место пути, не на место «рядом»', () => {
    render(<RouteDetailClient id="r1" initialRoute={route({})} initialRelated={[]} />);
    const a = screen.getByTestId('route-place-link');
    expect(a.tagName).toBe('A');
    expect(a.getAttribute('href')).toBe('/places/avachinskij-pereval');
    expect(a.textContent).toContain('Авачинский перевал');
  });

  it('нижней плашки «112 · Экстренно / МЧС · 101» нет', () => {
    const { container } = render(<RouteDetailClient id="r1" initialRoute={route({})} initialRelated={[]} />);
    expect(container.textContent).not.toMatch(/112 · Экстренно|МЧС · 101/);
    expect(CLIENT).not.toMatch(/className="[^"]*\bfixed\b[^"]*\bbottom-0\b[^"]*"/);
  });

  it('без стекла и 3D на карточке', () => {
    expect(CLIENT).not.toMatch(/backdrop-blur|backdrop-filter|backdropFilter|perspective\(|rotate3d|preserve-3d/);
  });

  it('без «статус не известен»: при отказе сети блока вердикта нет', () => {
    const { container } = render(<RouteDetailClient id="r1" initialRoute={route({})} initialRelated={[]} />);
    expect(container.textContent).not.toMatch(/не известен|Данных мало|Нет связи с сервером/);
    expect(container.querySelector('section[aria-label="Вердикт на сегодня"]')).toBeNull();
  });
});

describe('честный статус карточки (routeCardVerdict)', () => {
  it('нет ответа / одно незнание — блока нет', () => {
    expect(routeCardVerdict(null)).toBeNull();
    expect(routeCardVerdict(input({ alerts: null, volcanoes: null, closures: null, park: null }))).toBeNull();
  });

  it('«статус парка не известен» — не ограничение', () => {
    const v = routeCardVerdict(input({
      alerts: [{ title: 'Статус парка «Налычево» не известен: последняя сезонная сводка от 20.11', severity: 1, type: 'park_status_unknown', zonal: false }],
    }));
    expect(v).toBeNull();
  });

  it('предупреждение края по зоне (важность 1–2) — не на карточке; цунами (3) — да', () => {
    expect(routeCardVerdict(input({ alerts: [{ title: 'Лёд на водоёмах края', severity: 1, type: 'info', zonal: true }] }))).toBeNull();
    expect(routeCardVerdict(input({ alerts: [{ title: 'Шторм в крае', severity: 2, type: 'weather', zonal: true }] }))).toBeNull();
    const t = routeCardVerdict(input({ alerts: [{ title: 'Угроза цунами', severity: 3, type: 'tsunami', zonal: true }] }));
    expect(t?.verdict.status).toBe('no');
    expect(t?.verdict.reason).toContain('цунами');
  });

  it('незнание не прячет настоящее: закрытая точка пути — «Не сегодня»', () => {
    const v = routeCardVerdict(input({ alerts: null, closures: [{ place: 'Авачинский перевал', reason: 'лавиноопасно' }] }));
    expect(v?.verdict.status).toBe('no');
    expect(v?.verdict.label).toBe('Не сегодня');
    expect(v?.verdict.reason).toContain('Авачинский перевал');
    // Незнание названо, а не обнулено (Bugbot к #4321): блок честно говорит, чего не знает.
    expect(v?.verdict.unknown).toEqual(['предупреждения']);
    expect(v?.signals.alerts).toBeNull();
  });

  it('свое предупреждение маршрута и оранжевый код — «Осторожно»', () => {
    expect(routeCardVerdict(input({ alerts: [{ title: 'Медведь у тропы', severity: 1, type: 'bear', zonal: false }] }))?.verdict.status).toBe('caution');
    expect(routeCardVerdict(input({ volcanoes: [{ name: 'Авачинский', acc: 'orange' }] }))?.verdict.reason).toContain('оранжевый');
  });

  it('спокойный день — блока нет', () => {
    expect(routeCardVerdict(input({}))).toBeNull();
  });

  it('isRouteSpecificAlert', () => {
    expect(isRouteSpecificAlert({ severity: 2, type: 'road_closure', zonal: false })).toBe(true);
    expect(isRouteSpecificAlert({ severity: 1, type: 'park_status_unknown' })).toBe(false);
    expect(isRouteSpecificAlert({ severity: 2, zonal: true })).toBe(false);
  });

  it('ограничения мест: без «не известен», закрытая точка остаётся', () => {
    const out = routePlaceAlerts([
      { placeId: 'a', placeName: 'A', isOpen: true, message: null, activeAlerts: ['Статус парка «Налычево» не известен: …'], hiddenAlertsCount: 0, severity: 1 },
      { placeId: 'b', placeName: 'B', isOpen: false, message: null, activeAlerts: [], hiddenAlertsCount: 0, severity: 2 },
      { placeId: 'c', placeName: 'C', isOpen: true, message: 'Тропа размыта', activeAlerts: [], hiddenAlertsCount: 0, severity: 1 },
    ]);
    expect(out.map((a) => a.placeId)).toEqual(['b', 'c']);
  });

  it('километры словами: 3,8 км, а не 3.841648953943846 км', () => {
    expect(kmWords(3.841648953943846)).toBe('3,8 км');
    expect(kmWords(12.4)).toBe('12 км');
  });
});

describe('экстренное предупреждение МЧС — одной строкой (слово владельца 02.01.2027)', () => {
  const COMPLEX = 'Экстренное предупреждение на 2-4 января 2027 г. (комплекс метеорологических явлений)';
  const SEA = 'Экстренное предупреждение на 3 января 2027 г. (опасное волнение моря)';
  const krai = { severity: 2, type: 'weather', zonal: true } as const;
  const ORANGE = { ...krai, title: 'Росгидромет: ветер — оранжевый уровень (юг края)' };
  const YELLOW = { ...krai, severity: 1, title: 'Росгидромет: снег — жёлтый уровень (юг края)' };
  const line = (s: Partial<RouteSignals>) => { const d = input(s); return routeEmergencyLine(d, routeCardVerdict(d)); };
  const show = (alerts: RouteSignals['alerts']) => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => (String(url).includes('/verdict')
      ? { ok: true, status: 200, json: async () => input({ alerts }) }
      : { ok: false, status: 503, json: async () => ({}) })));
    return render(<RouteDetailClient id="r1" initialRoute={route({})} initialRelated={[]} />);
  };

  it('на карточке одна строка со ссылкой на список; оранжевый и жёлтый уровни скрыты, вердикта от неё нет', async () => {
    const { container } = show([ORANGE, { ...krai, title: COMPLEX, emergency: COMPLEX }, { ...krai, title: SEA, emergency: SEA }, YELLOW]);
    const a = await screen.findByTestId('route-emergency');
    expect(screen.getAllByTestId('route-emergency')).toHaveLength(1);
    expect(a.textContent).toBe('МЧС, экстренно: 2–4\u00a0января, комплекс метеорологических явлений ·\u00a0ещё\u00a01');
    expect(a.getAttribute('href')).toBe('/safety#safety-alerts');
    expect(container.textContent).not.toMatch(/Росгидромет/);
    expect(container.querySelector('section[aria-label="Вердикт на сегодня"]')).toBeNull();
  });

  it('только уровни Росгидромета — строки нет', async () => {
    const { container } = show([ORANGE, YELLOW]);
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.some(([u]) => String(u).includes('/verdict'))).toBe(true));
    await new Promise((r) => setTimeout(r, 20));
    expect(container.querySelector('[data-testid="route-emergency"]')).toBeNull();
    expect(line({ alerts: [ORANGE, YELLOW] })).toBeNull();
  });

  it('сведённый повтор называется словами МЧС; нет ответа и «не смогли узнать» — строки нет', () => {
    expect(line({ alerts: [{ ...krai, title: 'О лавинной опасности по краю', emergency: 'Экстренное предупреждение на 2-5 января (лавинная опасность)' }] }))
      .toEqual({ text: 'МЧС, экстренно: 2–5\u00a0января, лавинная опасность', more: 0 });
    expect(line({ alerts: null })).toBeNull();
    expect(routeEmergencyLine(null, null)).toBeNull();
  });

  it.each([
    ['Экстренное предупреждение на 3 января 2027 г. (опасное волнение моря)', 'МЧС, экстренно: 3 января, опасное волнение моря'],
    ['Экстренное предупреждение на 19- 21 декабря 2026 г. (лавинная опасность)', 'МЧС, экстренно: 19–21 декабря, лавинная опасность'],
    ['Экстренное предупреждение на 30 ноября - 2 декабря 2026 г. (ураганный ветер на акваториях)', 'МЧС, экстренно: 30 ноября – 2 декабря, ураганный ветер на акваториях'],
    ['Экстренное предупреждение на 31 декабря 2026 г. - 2 января 2027 г. (метель)', 'МЧС, экстренно: 31 декабря – 2 января, метель'],
    ['Экстренное предупреждение (сильный ветер)', 'МЧС, экстренно: сильный ветер'],
    // Другая форма — слова МЧС целиком, ничего не отрезано.
    ['Экстренное предупреждение на 16-20 июля 2026 г.', 'МЧС: экстренное предупреждение на 16-20 июля 2026 г.'],
    ['Экстренное предупреждение на 27 октября 2026 г. (опасное волнение моря) отменено', 'МЧС: экстренное предупреждение на 27 октября 2026 г. (опасное волнение моря) отменено'],
    ['Экстренное предупреждение: очень сильный дождь', 'МЧС: экстренное предупреждение: очень сильный дождь'],
  ])('короткие слова (#5185): %s', (title, want) => {
    expect(line({ alerts: [{ ...krai, title, emergency: title }] })?.text.replace(/\u00a0/g, ' ')).toBe(want);
  });

  it('уже названное причиной «Не сегодня» второй раз не повторяется, остальные — остаются', () => {
    const ban = { title: COMPLEX, emergency: COMPLEX, severity: 2, type: 'weather', zonal: false };
    expect(line({ alerts: [ban] })).toBeNull();
    expect(line({ alerts: [ban, { ...krai, title: SEA, emergency: SEA }] })?.text).toContain('волнение моря');
  });
});

describe('«Лёгкий» на 37–45 км', () => {
  it('Авачинский–Центральный (37 км, +1218 м) и Бухта Ольга (45 км) — не лёгкие', () => {
    expect(contradictedEasy('easy', 37, 1218)).toBe(true);
    expect(contradictedEasy('лёгкий', 45, null)).toBe(true);
    expect(shownDifficultyCode('easy', 37, 1218)).toBeNull();
    expect(difficultyIfNotContradicted('easy', 45, null)).toBeNull();
  });

  it('настоящий лёгкий и прочие ступени не трогаются', () => {
    expect(contradictedEasy('easy', 5, null)).toBe(false);
    expect(contradictedEasy('easy', null, null)).toBe(false);
    expect(shownDifficultyCode('hard', 37, 1218)).toBe('hard');
    expect(difficultyIfNotContradicted('средней сложности', 45, null)).toBe('средней сложности');
  });

  it('сетка фактов: опровергнутый «Лёгкий» не показывается, верный — показывается', () => {
    const long = routeFactCells({ distanceKm: 37, durationText: null, difficulty: 'easy', elevationGainM: 1218, season: null });
    expect(long.map((c) => c.key)).toEqual(['distance', 'gain']);
    const short = routeFactCells({ distanceKm: 5, durationText: '1 день', difficulty: 'easy', elevationGainM: null, season: 'июнь – сентябрь, зима' });
    expect(short.map((c) => [c.label, c.value])).toEqual([
      ['Длина', '5 км'], ['Длительность', '1 день'], ['Сложность', 'Лёгкий'], ['Сезон', 'июнь – сентябрь, зима'],
    ]);
    expect(short.every((c) => !c.wide)).toBe(true);
  });

  it('на странице маршрута 37 км «Лёгкий» не рисуется', () => {
    render(<RouteDetailClient id="r1" initialRoute={route({ distanceKm: 37, elevationGainM: 1218, difficulty: 'easy' })} initialRelated={[]} />);
    expect(screen.getByTestId('route-facts').textContent).not.toContain('Лёгкий');
  });
});
