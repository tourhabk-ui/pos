/**
 * «Ещё туры» на десктопной главной (слово владельца 07.12, разбор Эскиза).
 *
 * Держит:
 *   - список — туры витрины с индексами 4–7 из уже загруженных plates (без
 *     повтора первых четырёх из «Можно поехать», без нового запроса);
 *   - строка: название ссылкой + «оператор · вид», без цен и размера группы;
 *   - «Все туры (N)» — тот же счётчик, что у «Можно поехать»;
 *   - ряд видов — только живые виды из сводки каталога, ссылки на фильтр;
 *   - место: после «Обстановки сегодня», до DeskHelp; только десктоп-дерево.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Plate } from '@/app/_home/data';
import { liveActivityLinks, moreTourMeta, moreTourPlates } from '@/lib/home/more-tours';
import { DeskMoreTours } from '@/components/homepage/desk/DeskMoreTours';

const plate = (i: number, over: Partial<Plate> = {}): Plate => ({
  id: String(i), slug: `tour-${i}`, kind: 'tour', title: `Тур номер ${i}`, description: 'Описание',
  imageUrl: '/x.jpg', priceFrom: 15000, category: 'thermal', locationType: null, volcanoStatus: null,
  priceUnit: null, operatorName: `Оператор ${i}`, operatorSlug: null, operatorPublic: null,
  durationType: null, multiDayCount: null, durationHours: null, cancellationPolicy: null,
  partnerId: `p-${i}`, nearestFreeDate: null, anyDayOpen: null, acceptsAnyDate: false, availability: 'dates',
  ...over,
} as Plate);

afterEach(() => { vi.resetModules(); vi.restoreAllMocks(); });

const eight = Array.from({ length: 8 }, (_, i) => plate(i));

describe('moreTourPlates', () => {
  it('индексы 4–7; первые четыре («Можно поехать») не повторяются', () => {
    expect(moreTourPlates(eight).map((p) => p.id)).toEqual(['4', '5', '6', '7']);
  });
  it('витрина короче — сколько есть; четыре и меньше — пусто', () => {
    expect(moreTourPlates(eight.slice(0, 6)).map((p) => p.id)).toEqual(['4', '5']);
    expect(moreTourPlates(eight.slice(0, 4))).toEqual([]);
  });
});

describe('moreTourMeta', () => {
  it('«оператор · вид» строчной; без вида — только оператор', () => {
    expect(moreTourMeta(plate(1))).toBe('Оператор 1 · термальные источники');
    expect(moreTourMeta(plate(1, { category: 'tour' }))).toBe('Оператор 1');
  });
});

describe('liveActivityLinks', () => {
  it('только живые и известные виды, по числу туров; ссылка на фильтр каталога', () => {
    const links = liveActivityLinks([
      { activity_type: 'jeep_safari', count: 19 },
      { activity_type: 'fishing', count: 6 },
      { activity_type: 'unknown_kind', count: 3 },
      { activity_type: 'rafting', count: 0 },
    ]);
    expect(links.map((l) => l.label)).toEqual(['Джип-сафари', 'Рыбалка']);
    expect(links[1].href).toBe('/catalog?activity_type=fishing');
  });
  it('синонимы — одна подпись, ссылка на написание с большим числом туров (фильтр точный)', () => {
    const links = liveActivityLinks([{ activity_type: 'jeep', count: 2 }, { activity_type: 'jeep_safari', count: 5 }, { activity_type: 'fishing', count: 6 }]);
    expect(links.map((l) => l.label)).toEqual(['Джип-сафари', 'Рыбалка']);
    expect(links[0].href).toBe('/catalog?activity_type=jeep_safari');
  });
  it('в ряду «Туры по видам» короткие подписи (на 360 полные не помещаются)', () => {
    const links = liveActivityLinks([
      { activity_type: 'thermal', count: 5 },
      { activity_type: 'helicopter', count: 8 },
      { activity_type: 'bears', count: 4 },
      { activity_type: 'fishing', count: 6 },
    ]);
    expect(links.map((l) => l.label)).toEqual(['Вертолёт', 'Рыбалка', 'Термальные', 'Медведи']);
    expect(links.some((l) => l.label.includes('экскурсия') || l.label.includes('источники') || l.label.includes('Наблюдение'))).toBe(false);
  });
  it('сводки нет — ряда нет', () => {
    expect(liveActivityLinks(null)).toEqual([]);
  });
});

describe('DeskMoreTours — серверный рендер', () => {
  const html = renderToStaticMarkup(
    <DeskMoreTours plates={eight} total={76} byActivity={[{ activity_type: 'thermal', count: 5 }, { activity_type: 'helicopter', count: 8 }]} />,
  );
  const text = html.replace(/<[^>]+>/g, ' ');

  it('H2, четыре ссылки на туры 5–8, «Все туры (76)», ряд видов', () => {
    expect(html).toMatch(/<h2[^>]*>Ещё туры<\/h2>/);
    for (const i of [4, 5, 6, 7]) expect(html).toContain(`href="/catalog/tours/tour-${i}"`);
    for (const i of [0, 1, 2, 3]) expect(html).not.toContain(`href="/catalog/tours/tour-${i}"`);
    expect(text).toContain('Все туры (76)');
    expect(html).toContain('href="/catalog?activity_type=helicopter"');
    expect(html.indexOf('helicopter')).toBeLessThan(html.indexOf('activity_type=thermal'));
    expect(text).toContain('Вертолёт');
    expect(text).toContain('Термальные');
    expect(text).not.toContain('Вертолётная экскурсия');
    expect(text).not.toContain('Термальные источники');
    expect(html).not.toMatch(/<img|<button/i);
    expect(html).toContain('min-h-[44px]');
    expect(html).toContain('lg:grid-cols-2');
  });

  it('без цен и размера группы', () => {
    expect(text).not.toMatch(/₽|руб|15\s?000|цена/i);
    expect(text).not.toMatch(/человек|чел\.|групп/i);
  });

  it('туров после первых четырёх нет — блока нет', () => {
    expect(renderToStaticMarkup(<DeskMoreTours plates={eight.slice(0, 4)} total={76} />)).toBe('');
  });

  it('счётчика нет — «Все туры» без числа', () => {
    expect(renderToStaticMarkup(<DeskMoreTours plates={eight} total={null} />)).toContain('Все туры<');
  });
});

describe('место на главной — рендер страницы', () => {
  // Страница рендерится целиком, данные и соседние блоки подменены метками
  // `data-stub`; «Ещё туры» — настоящий компонент. Порядок и состав берём из
  // получившегося HTML, а не из исходника app/page.tsx.
  const UA = { desktop: 'Mozilla/5.0 (X11; Linux x86_64) Chrome/120', googlebot: 'Googlebot/2.1 (+http://www.google.com/bot.html)', phone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148' };

  async function renderHome(userAgent: string, summary: unknown = { total: 76, byActivity: [{ activity_type: 'helicopter', count: 8 }] }) {
    vi.resetModules();
    vi.doMock('next/headers', () => ({ headers: async () => new Headers({ 'user-agent': userAgent }) }));
    const stub = (name: string) => {
      const Stub = () => <div data-stub={name} />;
      Stub.displayName = `Stub(${name})`;
      return Stub;
    };
    vi.doMock('@/components/layout/Header', () => ({ Header: stub('header') }));
    vi.doMock('@/components/layout/Footer', () => ({ Footer: stub('footer') }));
    vi.doMock('@/components/geo/OnSiteBanner', () => ({ OnSiteBanner: stub('onsite') }));
    vi.doMock('@/components/shared/BottomNav', () => ({ default: stub('bottomnav') }));
    vi.doMock('@/components/landings/KamchatkaGuide', () => ({ KamchatkaGuide: stub('guide') }));
    vi.doMock('@/components/homepage/desk/DeskHero', () => ({ DeskHero: stub('hero') }));
    vi.doMock('@/components/homepage/desk/DeskTours', () => ({ DeskTours: stub('tours') }));
    vi.doMock('@/components/homepage/desk/DeskPlanChanges', () => ({ DeskPlanChanges: stub('plan-changes') }));
    vi.doMock('@/components/homepage/desk/DeskVolcanoBoard', () => ({ DeskVolcanoBoard: stub('volcano-board') }));
    vi.doMock('@/components/homepage/desk/DeskHelp', () => ({ DeskHelp: stub('help') }));
    vi.doMock('@/components/homepage/desk/DeskAbout', () => ({ DeskAbout: stub('about') }));
    vi.doMock('@/app/_home/_HomeV8Client', () => ({ default: stub('mobile-home') }));
    vi.doMock('@/app/_home/data', () => ({
      getHomeV8Data: async () => ({}),
      fetchPlates: async () => eight,
      fetchTransferPlate: async () => null,
      fetchStayPlate: async () => null,
    }));
    vi.doMock('@/lib/weather/home-widget', () => ({ loadHomeWeatherWithin: async () => null }));
    vi.doMock('@/lib/search', () => ({ queryCatalogSummaryForPage: async () => summary }));
    vi.doMock('@/lib/home/desk-brief', () => ({ loadDeskBrief: async () => ({ changes: [], svodka: null, safetyTrusted: false }) }));
    vi.doMock('@/lib/stats/platform-counts', () => ({ getPlatformCounts: async () => null }));
    const Page = (await import('@/app/page')).default;
    return renderToStaticMarkup(await Page());
  }
  const order = (html: string) => [...html.matchAll(/data-stub="([^"]+)"|data-testid="(desk-more-tours)"/g)].map((m) => m[1] ?? m[2]);

  it('десктоп: после «Обстановки сегодня» и табло вулканов, до Кузьмича (DeskHelp)', async () => {
    const html = await renderHome(UA.desktop);
    const seq = order(html);
    const more = seq.indexOf('desk-more-tours');
    expect(more).toBeGreaterThan(-1);
    expect(more).toBeGreaterThan(seq.indexOf('volcano-board'));
    expect(more).toBeGreaterThan(seq.indexOf('tours'));
    expect(more).toBeLessThan(seq.indexOf('help'));
    expect(html).toContain('aria-label="Обстановка сегодня"');
    expect(html.indexOf('aria-label="Обстановка сегодня"')).toBeLessThan(html.indexOf('data-testid="desk-more-tours"'));
  });

  it('десктоп: тот же счётчик «Все туры (76)», ссылки на туры 5–8 и на вид из сводки', async () => {
    const html = await renderHome(UA.desktop);
    expect(html.replace(/<[^>]+>/g, ' ')).toContain('Все туры (76)');
    for (const i of [4, 5, 6, 7]) expect(html).toContain(`href="/catalog/tours/tour-${i}"`);
    expect(html).toContain('href="/catalog?activity_type=helicopter"');
    expect(html).toContain('aria-label="Туры по видам"');
    expect(html).toContain('aria-labelledby="desk-more-tours-title"');
  });

  it('сводки каталога нет — «Все туры» без числа, блок на месте', async () => {
    const html = await renderHome(UA.desktop, null);
    expect(html).toContain('data-testid="desk-more-tours"');
    expect(html.replace(/<[^>]+>/g, ' ')).not.toMatch(/Все туры \(/);
  });

  it('бот получает то же десктоп-дерево с блоком (в первом HTML, без JS)', async () => {
    const html = await renderHome(UA.googlebot);
    expect(html).toContain('data-testid="desk-more-tours"');
    expect(html).toContain('href="/catalog/tours/tour-4"');
  });

  it('в телефонном дереве блока нет', async () => {
    const html = await renderHome(UA.phone);
    expect(html).toContain('data-stub="mobile-home"');
    expect(html).not.toContain('desk-more-tours');
    expect(html).not.toContain('Ещё туры');
  });
});
