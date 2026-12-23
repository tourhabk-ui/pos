// @vitest-environment jsdom
/**
 * Карточка маршрута /routes/[slug]: замечания Cursor Bugbot к #4321 и семь
 * правок Эскиза (подтверждены владельцем 13.12.2026).
 *
 * Bugbot: незнание (null) не превращается в «нет» в сигналах карточки; фильтр
 * заглушек «статус не известен» точный; фильтр «Лёгкий» согласован с бейджем;
 * фото-полоса 140 px — cover на десктопе; строка цены туров не зависит от
 * сетки фактов.
 * Эскиз: длинный голый URL не распирает колонку; выписка из паспорта под
 * <details>; «Не сегодня» без повторов; «2 сигнала»; «Гейзеры» вместо geyser и
 * компактные «Похожие» без фото; карта и «Навигация» в DOM один раз; подписи
 * высот отдельно от линии профиля.
 */
import React from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/routes/vachkazhets',
  useSearchParams: () => new URLSearchParams(),
}));
// dynamic() здесь настоящий по смыслу: грузит модуль и рисует его — иначе
// число карт в DOM не пересчитать.
vi.mock('next/dynamic', async () => {
  const React = await import('react');
  return {
    default: (loader: () => Promise<{ default: React.ComponentType<Record<string, unknown>> }>) =>
      function Dyn(props: Record<string, unknown>) {
        const [C, setC] = React.useState<React.ComponentType<Record<string, unknown>> | null>(null);
        React.useEffect(() => { void loader().then((m) => setC(() => m.default)); }, []);
        return C ? <C {...props} /> : null;
      },
  };
});
vi.mock('@/components/shared/LeafletMap', () => ({ default: () => <div data-testid="leaflet-map" /> }));
vi.mock('@/components/places/PlaceOwnRoute', () => ({ PlaceOwnRoute: () => <div data-testid="own-route" /> }));
vi.mock('@/components/layout/Header', () => ({ Header: () => <header /> }));
vi.mock('@/components/shared/BottomNav', () => ({ default: () => null }));
vi.mock('@/components/shared/EmergencyAction', () => ({ default: () => null, EmergencyAction: () => null }));
vi.mock('@/components/safety/SafetyWarnings', async () => {
  const actual = await vi.importActual<typeof import('@/components/safety/SafetyWarnings')>('@/components/safety/SafetyWarnings');
  return { ...actual, default: () => null };
});
vi.mock('@/components/shared/AssistantButton', () => ({ AssistantButton: () => null }));
vi.mock('@/hooks/useSourceTracker', () => ({ useSourceTracker: () => undefined }));
vi.mock('@/hooks/use-catalog-return', () => ({ useCatalogReturnHref: () => '/routes' }));

import RouteDetailClient, { type RouteDetail } from '@/app/routes/[id]/_RouteDetailClient';
import { routeCardVerdict, routePlaceAlerts, isUnknownStatusStub, type CardVerdictInput } from '@/lib/routes/route-card-status';
import type { RouteSignals } from '@/lib/routes/go-verdict';
import { verdictFactLines } from '@/lib/routes/verdict-facts';
import RouteVerdict from '@/components/routes/RouteVerdict';
import { signalsWord } from '@/components/safety/SafetyWarnings';
import { activityLabel, routeKindLabel } from '@/lib/tours/labels';
import { shortUrlLabel, splitUrls, splitDescription, visibleText } from '@/lib/routes/description-view';
import RouteDescription from '@/components/routes/RouteDescription';
import RoutePathCard from '@/components/routes/RoutePathCard';
import { RelatedRoutes } from '@/components/routes/RelatedRoutes';
import ReliefChart from '@/components/routes/ReliefChart';
import { HeroPhoto } from '@/components/media/HeroPhoto';
import { routeContradictedEasySql } from '@/lib/routes/catalog-query';

const ROOT = process.cwd();
const CLIENT = fs.readFileSync(path.join(ROOT, 'app/routes/[id]/_RouteDetailClient.tsx'), 'utf8');

const PDF = 'https://visitkamchatka.ru/upload/route_passports/vachkazhets_gora_passport_2024_final_version_long_name.pdf?download=1';

function route(over: Partial<RouteDetail>): RouteDetail {
  return {
    id: 'r1', category: 'trekking', locationType: null, activityType: 'hiking',
    title: 'Горный массив Вачкажец', description: 'Короткое описание.',
    lat: 53.1, lng: 158.2, sourceUrl: null, sourceName: null,
    priceFrom: null, season: null, difficulty: null, durationDays: null, bestMonths: null,
    altitude: null, groupSizeMax: null, dangerLevel: null, equipment: null, kuzmichReview: null,
    photos: ['https://vedarai.ru/x.jpg'], offers: [], hasRealImage: false, waypointPhotos: null,
    mchsRequired: false, mchsPhone: null, parkName: null, parkSlug: null, parkApprovalUrl: null,
    hazards: null, distanceKm: null, distanceNote: null, elevationGainM: null, elevationLossM: null,
    elevationMinM: null, elevationMaxM: null, surfaceTypes: null, durationHours: null,
    pdfUrl: null, officialPassportUrl: null, passportAgency: null,
    waypoints: [],
    ...over,
  } as RouteDetail;
}

const offer = {
  tourId: 7, tourName: 'Тур к Вачкажцу', shortDesc: null, priceBase: 12000, priceOld: null, priceUnit: 'per_person',
  durationHours: 6, durationType: 'single_day', multiDayCount: null, difficulty: null,
  maxGroupSize: 8, minGroupSize: 1, rating: null, reviewCount: null, included: [],
  seasonStart: null, seasonEnd: null,
  operator: { id: 'op1', name: 'Оператор', slug: null, isPublic: false, rating: null, reviewCount: null, verified: true },
  tourImage: null, operatorHeroImage: null, nextDeparture: null, nextSlots: null,
};

const calm: RouteSignals = { alerts: [], volcanoes: [], inSeason: true, weather: null, closures: [] };
const input = (s: Partial<RouteSignals>): CardVerdictInput => ({
  verdict: { status: 'caution', code: 'signals_unknown', reason: 'x', unknown: [], label: 'Осторожно' },
  signals: { ...calm, ...s },
});

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 503, json: async () => ({}) })));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('Bugbot 1: незнание не становится «нет» в сигналах карточки', () => {
  it('закрытая точка держит вердикт, а null остаётся null — не []', () => {
    const v = routeCardVerdict(input({
      alerts: null, volcanoes: null,
      weather: { severe: true, note: 'шторм' },
      closures: null,
    }));
    expect(v?.verdict.status).toBe('no');
    expect(v?.signals.alerts).toBeNull();
    expect(v?.signals.volcanoes).toBeNull();
    expect(v?.signals.closures).toBeNull();
    expect(v?.verdict.unknown).toEqual(['предупреждения', 'вулканы на маршруте', 'закрытые точки']);
    const facts = verdictFactLines(v!.signals, { screenWording: true });
    expect(facts.find((f) => f.label === 'Предупреждения')?.value).toBe('не смогли узнать');
    expect(facts.find((f) => f.label === 'Вулканы на маршруте')?.value).toBe('не смогли узнать');
    expect(facts.find((f) => f.label === 'Закрытые точки')?.value).toBe('не смогли узнать');
  });

  it('проверенный пустой список остаётся пустым: «Закрытий нет», «действующих нет»', () => {
    const v = routeCardVerdict(input({ weather: { severe: true, note: 'шторм' } }));
    expect(v?.signals.alerts).toEqual([]);
    expect(v?.signals.closures).toEqual([]);
    expect(v?.verdict.unknown).toEqual([]);
    const facts = verdictFactLines(v!.signals, { screenWording: true });
    expect(facts.find((f) => f.label === 'Закрытые точки')).toMatchObject({ value: 'Закрытий нет', bare: true });
    expect(facts.find((f) => f.label === 'Предупреждения')?.value).toBe('действующих нет');
  });

  it('реальные сигналы проходят как есть: закрытая точка, красный вулкан', () => {
    const closed = routeCardVerdict(input({ closures: [{ place: 'Вачкажец', reason: 'пожар' }] }));
    expect(closed?.verdict.status).toBe('no');
    expect(closed?.signals.closures).toEqual([{ place: 'Вачкажец', reason: 'пожар' }]);
    const red = routeCardVerdict(input({ volcanoes: [{ name: 'Мутновский', acc: 'red' }] }));
    expect(red?.verdict.reason).toContain('красный');
  });

  it('одно незнание по-прежнему не рисует блока', () => {
    expect(routeCardVerdict(input({ alerts: null, volcanoes: null, closures: null }))).toBeNull();
  });

  it('страна ответа старого сервера без closures: строки о закрытиях нет вовсе', () => {
    const legacy = { alerts: [], volcanoes: [], inSeason: false, weather: null } as unknown as RouteSignals;
    const v = routeCardVerdict({ ...input({}), signals: legacy });
    expect(v?.verdict.code).toBe('out_of_season');
    expect(verdictFactLines(v!.signals, { screenWording: true }).some((f) => f.label === 'Закрытые точки')).toBe(false);
  });
});

describe('Bugbot 2: routePlaceAlerts снимает только заглушки', () => {
  const base = { isOpen: true, activeAlerts: [] as string[], placeId: 'a', placeName: 'A', hiddenAlertsCount: 0, severity: 1 };
  it('заглушки узнаются', () => {
    for (const s of [
      'Статус парка «Налычево» не известен: последняя сезонная сводка от 20.11',
      'Статус парка на этот день не известен: сводка от 12.11',
      'Природный парк «Налычево»: статус не известен. Тропа',
      'не известен', 'Нет данных.', 'Статус не известен',
    ]) expect(isUnknownStatusStub(s), s).toBe(true);
  });

  it('настоящие тексты с теми же словами остаются', () => {
    for (const s of [
      'Тропа размыта, данных об открытии нет — идти нельзя',
      'Закрыто до июня, статус тропы не известен, уточняйте у парка',
      'Мост смыт: нет данных о сроках восстановления',
      'Парк закрыт для посещения',
    ]) expect(isUnknownStatusStub(s), s).toBe(false);
  });

  it('открытое место с настоящим сообщением не пропадает; заглушка и пустое — уходят', () => {
    const out = routePlaceAlerts([
      { ...base, placeId: 'real', message: 'Тропа размыта, данных об открытии нет' },
      { ...base, placeId: 'stub', message: 'Статус парка «Налычево» не известен: сводка от 20.11' },
      { ...base, placeId: 'chips', activeAlerts: ['Нет данных', 'Медведь у тропы'] },
      { ...base, placeId: 'closed', isOpen: false, message: 'нет данных' },
    ]);
    expect(out.map((a) => a.placeId)).toEqual(['real', 'chips', 'closed']);
    expect(out.find((a) => a.placeId === 'chips')?.activeAlerts).toEqual(['Медведь у тропы']);
    expect(out.find((a) => a.placeId === 'closed')?.message).toBeNull();
  });
});

describe('Bugbot 3: фильтр «Лёгкий» согласован с бейджем', () => {
  it('SQL исключает записи, которым «Лёгкий» опровергнут числами (≥10 км или ≥400 м)', () => {
    const sql = routeContradictedEasySql('ark');
    expect(sql).toContain('kamchatka_routes');
    expect(sql).toContain('distance_km >= 10');
    expect(sql).toContain('elevation_gain_m >= 400');
    expect(sql).toContain("ark.kind = 'route'");
  });
  it('queryCatalog применяет предикат только к easy', () => {
    const src = fs.readFileSync(path.join(ROOT, 'lib/routes/catalog-query.ts'), 'utf8');
    expect(src).toMatch(/if \(difficulty === 'easy'\) \{\s*conditions\.push\(`NOT \$\{routeContradictedEasySql\('ark'\)\}`\);/);
  });
});

describe('Bugbot 4: фото-полоса 140 px — cover и на десктопе', () => {
  it('HeroPhoto fitDesktop="cover": без lg:object-contain и без боковой маски', () => {
    const html = renderToStaticMarkup(<HeroPhoto src="https://vedarai.ru/x.jpg" alt="a" objectPosition="50% 50%" fitDesktop="cover" />);
    expect(html).toContain('object-cover');
    expect(html).not.toContain('lg:object-contain');
    expect(html).not.toContain('mask-image');
    const def = renderToStaticMarkup(<HeroPhoto src="https://vedarai.ru/x.jpg" alt="a" objectPosition="50% 50%" />);
    expect(def).toContain('lg:object-contain');
  });
  it('на странице маршрута полоса 140 px рисует кадр cover, без lg:object-contain', () => {
    const { container } = render(<RouteDetailClient id="r1" initialRoute={route({})} initialRelated={[]} />);
    const img = container.querySelector('[data-testid="route-hero"] img');
    expect(img?.className).toContain('object-cover');
    expect(img?.className).not.toContain('lg:object-contain');
  });
});

describe('Bugbot 5: строка цены туров не зависит от сетки фактов', () => {
  it('есть тур, фактов нет — строка «Туры по маршруту: от …» на месте', () => {
    render(<RouteDetailClient id="r1" initialRoute={route({ offers: [offer] })} initialRelated={[]} />);
    expect(screen.queryByTestId('route-facts')).toBeNull();
    expect(screen.getByTestId('route-tours-price').textContent).toMatch(/Туры по маршруту: от 12\s?000 ₽ · 1 тур/);
  });
  it('туров нет — строки нет', () => {
    render(<RouteDetailClient id="r1" initialRoute={route({})} initialRelated={[]} />);
    expect(screen.queryByTestId('route-tours-price')).toBeNull();
  });
});

describe('Эскиз 1–2: длинный URL и стена текста', () => {
  it('голый адрес — короткой подписью, полный адрес в href', () => {
    expect(shortUrlLabel(PDF)).toBe('Паспорт маршрута (PDF)');
    expect(shortUrlLabel('https://www.kamchatka.gov.ru/page/1')).toBe('kamchatka.gov.ru');
    const pieces = splitUrls(`Паспорт: ${PDF}. Далее по тропе`);
    expect(pieces.map((p) => p.kind)).toEqual(['text', 'link', 'text']);
    expect(pieces[1]).toMatchObject({ href: PDF, label: 'Паспорт маршрута (PDF)' });
    expect(pieces[2]).toMatchObject({ text: '. Далее по тропе' });
    expect(visibleText(`Паспорт: ${PDF}.`)).toBe('Паспорт: Паспорт маршрута (PDF).');
  });

  it('короткое описание не сворачивается; длинное — выжимка + остаток', () => {
    expect(splitDescription(['Коротко.'])).toEqual({ summary: ['Коротко.'], rest: [] });
    const long = ['Первый абзац про маршрут. Он идёт по долине. Дальше подъём к перевалу.', ...Array.from({ length: 12 }, (_, i) => `Пункт ${i + 1} выписки из паспорта: длинный текст про участок маршрута и его особенности.`)];
    const v = splitDescription(long);
    expect(v.summary.join(' ').length).toBeLessThanOrEqual(280);
    expect(v.summary[0]).toContain('Первый абзац');
    expect(v.rest.length).toBeGreaterThan(5);
    expect([...v.summary, ...v.rest].join(' ')).toContain('Пункт 12');
  });

  it('одно очень длинное предложение: обрезано по слову, полный текст — под раскрытием', () => {
    const one = 'слово '.repeat(120).trim() + '.';
    const v = splitDescription([one]);
    expect(v.summary[0].endsWith('…')).toBe(true);
    expect(v.summary[0].length).toBeLessThan(300);
    expect(v.rest).toEqual([one]);
  });

  it('RouteDescription: URL подписью, остаток — нативный <details> в SSR-разметке', () => {
    const paras = ['Горный массив Вачкажец — природный памятник.', `Паспорт маршрута: ${PDF}`,
      ...Array.from({ length: 10 }, (_, i) => `Раздел ${i + 1}. Подробный текст выписки из паспорта маршрута, он длинный.`)];
    const html = renderToStaticMarkup(<RouteDescription paragraphs={paras} fromPassport />);
    expect(html).not.toContain('>https://');
    expect(html).toContain(`href="${PDF}"`);
    expect(html).toContain('Паспорт маршрута (PDF)');
    expect(html).toContain('<details');
    expect(html).toContain('Полное описание из паспорта');
    expect(html).toContain('Раздел 10');
    expect(html).toContain('[overflow-wrap:anywhere]');
  });

  it('страница: описание с URL — без голого адреса в тексте, колонки minmax(0,…), min-w-0', () => {
    const description = `Вачкажец — природный памятник.\nПаспорт: ${PDF}\n` + Array.from({ length: 12 }, (_, i) => `Раздел ${i + 1}. Длинная выписка из паспорта маршрута про участок тропы.`).join('\n');
    const { container } = render(<RouteDetailClient id="r1" initialRoute={route({ description, pdfUrl: PDF })} initialRelated={[]} />);
    const d = screen.getByTestId('route-description');
    expect(d.textContent).not.toContain('https://');
    expect(d.textContent).toContain('Паспорт маршрута (PDF)');
    expect(container.querySelector('[data-testid="route-description-more"]')?.tagName).toBe('DETAILS');
    expect(CLIENT).toContain('grid-cols-1 lg:grid-cols-[minmax(0,1fr)_360px]');
    expect(CLIENT).toMatch(/\[overflow-wrap:anywhere\]/);
    expect(CLIENT).not.toContain('Читать полностью');
  });
});

describe('Эскиз 3: «Не сегодня» без повторов и админского жаргона', () => {
  it('нет «Не сегодня на сегодня», «вне сезона» один раз, «Закрытий нет»', () => {
    const data = routeCardVerdict({
      verdict: { status: 'no', code: 'out_of_season', reason: 'x', unknown: [], label: 'Не сегодня' },
      signals: { alerts: [], volcanoes: [], inSeason: false, weather: null, closures: [] },
    })!;
    expect(data.verdict.code).toBe('out_of_season');
    const html = renderToStaticMarkup(<RouteVerdict routeId="r1" data={data} cardWording />);
    expect(html).not.toMatch(/>\s*на сегодня\s*</i);
    expect(html).toContain('Не сегодня');
    expect(html.match(/вне (своего )?сезона/g)?.length).toBe(1);
    expect(html).toContain('Закрытий нет');
    expect(html).not.toContain('администратор не отмечал');
    // другие поверхности (проверка безопасности) — прежние слова
    expect(renderToStaticMarkup(<RouteVerdict routeId="r1" data={data} />)).toContain('администратор не отмечал');
  });
  it('«Осторожно» по-прежнему с «на сегодня»', () => {
    const data = routeCardVerdict(input({ alerts: [{ title: 'Медведь у тропы', severity: 1, type: 'bear', zonal: false }] }))!;
    expect(renderToStaticMarkup(<RouteVerdict routeId="r1" data={data} />)).toMatch(/на сегодня/);
  });
  it('ответ Кузьмича и MCP читает прежние слова', () => {
    expect(verdictFactLines(calm).find((f) => f.label === 'Закрытые точки')?.value).toBe('администратор не отмечал');
  });
});

describe('Эскиз 4: склонение «сигнал»', () => {
  it('1 сигнал / 2 сигнала / 5 сигналов / 11 / 21 / 22', () => {
    const w = (n: number) => `${n} ${signalsWord(n)}`;
    expect(w(1)).toBe('1 сигнал');
    expect(w(2)).toBe('2 сигнала');
    expect(w(4)).toBe('4 сигнала');
    expect(w(5)).toBe('5 сигналов');
    expect(w(11)).toBe('11 сигналов');
    expect(w(12)).toBe('12 сигналов');
    expect(w(21)).toBe('21 сигнал');
    expect(w(22)).toBe('22 сигнала');
    expect(w(0)).toBe('0 сигналов');
  });
  it('отступ перед плашкой безопасности', () => {
    expect(CLIENT).toMatch(/<div className="mt-10">\s*<SafetyWarnings routeId=\{route\.id\} \/>/);
  });
});

describe('Эскиз 5: «Похожие маршруты»', () => {
  const rel = (over: Record<string, unknown>) => ({
    id: 'x1', kind: 'route', category: 'trekking', activityType: 'geyser', title: 'Долина гейзеров',
    description: '', lat: null, lng: null, difficulty: null, durationDays: null, ...over,
  }) as never;

  it('geyser и wildlife — по-русски; нет латинских сырых слов', () => {
    expect(activityLabel('geyser')).toBe('Гейзеры');
    expect(activityLabel('wildlife')).toBe('Дикая природа');
    expect(routeKindLabel('geyser')).toBe('Гейзеры');
    expect(routeKindLabel('wildlife')).toBe('Дикая природа');
    expect(routeKindLabel('horse_riding_xyz')).toBe('Маршрут');
    expect(routeKindLabel(null)).toBe('Маршрут');
    expect(routeKindLabel('Дикая_природа')).toBe('Дикая_природа');
    const html = renderToStaticMarkup(<RoutePathCard route={rel({ activityType: 'wildlife' })} />);
    expect(html).not.toMatch(/wildlife|geyser/);
    expect(html).toContain('Дикая природа');
  });

  it('без фото в «Похожих» — компактная карточка: ни 240-пиксельной коробки, ни следов ботинок', () => {
    const html = renderToStaticMarkup(<RelatedRoutes routes={[rel({})]} activityType="hiking" />);
    expect(html).toContain('data-testid="route-card-compact"');
    expect(html).not.toContain('route-card-nophoto');
    expect(html).not.toContain('aspect-[16/10]');
    expect(html).toContain('Гейзеры');
    expect(html).toContain('Долина гейзеров');
  });

  it('с фото — обычная карточка', () => {
    const html = renderToStaticMarkup(<RelatedRoutes routes={[rel({ imageUrl: 'https://vedarai.ru/p.jpg' })]} activityType="hiking" />);
    expect(html).toContain('aspect-[16/10]');
    expect(html).not.toContain('route-card-compact');
  });

  it('каталог без compactNoPhoto — как было (заглушка той же пропорции)', () => {
    const html = renderToStaticMarkup(<RoutePathCard route={rel({})} />);
    expect(html).toContain('route-card-nophoto');
  });
});

describe('Эскиз 6: карта и «Навигация» в DOM один раз', () => {
  const track = { type: 'LineString', coordinates: [[53.1, 158.2], [53.2, 158.3]] };
  it('карта монтируется ровно один раз; блок «Навигация» — один', async () => {
    const { container } = render(<RouteDetailClient id="r1" initialRoute={route({ geometry: track as never })} initialRelated={[]} />);
    await waitFor(() => expect(screen.getAllByTestId('leaflet-map').length).toBeGreaterThan(0));
    expect(screen.getAllByTestId('leaflet-map')).toHaveLength(1);
    const navHeads = [...container.querySelectorAll('h2')].filter((h) => h.textContent?.trim() === 'Навигация');
    const mapHeads = [...container.querySelectorAll('h2')].filter((h) => h.textContent?.trim() === 'На карте');
    expect(mapHeads).toHaveLength(1);
    expect(navHeads.length).toBeLessThanOrEqual(1);
    expect(container.querySelectorAll('a[href$="export?format=gpx"]').length).toBeLessThanOrEqual(1);
  });
  it('в исходнике один <LeafletMap', () => {
    expect(CLIENT.match(/<LeafletMap\b/g)).toHaveLength(1);
    expect(CLIENT).not.toMatch(/<section className="lg:hidden">\s*<h2[^>]*>\s*<MapPin/);
  });
});

describe('Эскиз 7: подписи высот не под линией', () => {
  it('подписи — в отдельной колонке слева от графика', () => {
    const pts = [{ dM: 0, zM: 487 }, { dM: 500, zM: 489 }, { dM: 1000, zM: 490 }];
    const html = renderToStaticMarkup(<ReliefChart points={pts} minM={487} maxM={490} source={null} />);
    expect(html).toContain('data-testid="relief-axis"');
    expect(html).toContain('490 м');
    expect(html).toContain('487 м');
    const axis = html.indexOf('relief-axis');
    const svg = html.indexOf('<svg');
    expect(axis).toBeGreaterThan(-1);
    expect(axis).toBeLessThan(svg);
    expect(html).not.toMatch(/class="absolute left-1\.5/);
  });
});

describe('кнопка «Начать навигацию»: подпись читается на заливке', () => {
  it('цвет подписи — токен для текста на акценте, а не цвет текста страницы', () => {
    render(<RouteDetailClient id="r1" initialRoute={route({ track: [[53.1, 158.2], [53.2, 158.3]] })} initialRelated={[]} />);
    const style = screen.getByRole('button', { name: /Начать навигацию/ }).getAttribute('style');
    expect(style).toMatch(/background: var\(--accent\)/);
    expect(style).toMatch(/color: var\(--on-accent\)/);
  });
});
