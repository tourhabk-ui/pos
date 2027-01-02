// @vitest-environment jsdom
/**
 * Без связи человек видит список карточек, которые откроются (01.01.2027).
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { CATEGORY_PAGES } from '@/lib/routes/category-meta';
import { loadSavedPages, ROUTE_SECTIONS, savedPageTitle } from '@/lib/offline/saved-pages';
import { SavedPages } from '@/components/PWA/SavedPages';

vi.mock('@/components/safety/SosQrScanner', () => ({ SosQrScanner: () => null }));
vi.mock('@/components/safety/RescueChat', () => ({ default: () => null }));
vi.mock('@/components/PWA/PushSafetyOffer', () => ({ PushSafetyOffer: () => null }));

interface Entry { url: string; title?: string; date?: string; type?: string }
function storage(byCache: Record<string, Entry[]>) {
  return {
    keys: async () => Object.keys(byCache),
    open: async (name: string) => ({
      keys: async () => byCache[name]!.map((e) => ({ url: `https://vedarai.ru${e.url}` })),
      match: async (r: { url: string }) => {
        const e = byCache[name]!.find((x) => `https://vedarai.ru${x.url}` === r.url)!;
        const h = new Map([['content-type', e.type ?? 'text/html; charset=utf-8'], ...(e.date ? [['date', e.date] as const] : [])]);
        return { headers: { get: (k: string) => h.get(k) ?? null }, text: async () => `<head><title>${e.title ?? ''}</title></head>` };
      },
    }),
  } as unknown as CacheStorage;
}

const D = (day: number) => `Fri, 0${day} Jan 2027 03:00:00 GMT`;
const FULL = {
  main: [
    { url: '/routes/gorelyj', title: 'Вулкан Горелый — маршрут на Камчатке | Ведар', date: D(1) },
    { url: '/places/vachkazhec', title: 'Вачкажец | Ведар', date: D(3) },
    { url: '/routes/gorelyj?_rsc=1', title: 'данные', date: D(4) },
    { url: '/places/vachkazhec/review', title: 'форма', date: D(4) },
    { url: '/hub/operator', title: 'кабинет', date: D(4) },
    { url: '/routes/json', type: 'text/x-component', date: D(4) },
  ],
  trips: [{ url: '/trip/11111111-2222-3333-4444-555555555555', title: 'Неделя у моря' }],
};

afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.history.replaceState(null, '', '/'); });

describe('сохранённые карточки', () => {
  it('только карточки, новые первыми; данные, формы и кабинеты — нет', async () => {
    expect((await loadSavedPages(storage(FULL)))!.map((p) => [p.kind, p.title, p.path])).toEqual([
      ['place', 'Вачкажец', '/places/vachkazhec'],
      ['route', 'Вулкан Горелый', '/routes/gorelyj'],
      ['trip', 'Неделя у моря', '/trip/11111111-2222-3333-4444-555555555555'],
    ]);
  });

  it('погода и каталог — в списке, если они в памяти (#5121)', async () => {
    const pages = await loadSavedPages(storage({ main: [
      { url: '/weather', title: 'Погода на Камчатке | Ведар', date: D(2) }, { url: '/catalog', title: 'Туры на Камчатку | Ведар', date: D(1) },
      { url: '/catalog?activity=fishing', title: 'фильтр', date: D(4) }, { url: '/catalog/compare', title: 'сравнение', date: D(4) },
    ] }));
    expect(pages!.map((p) => [p.kind, p.title, p.path])).toEqual([['weather', 'Погода на Камчатке', '/weather'], ['catalog', 'Туры на Камчатку', '/catalog']]);
  });

  it('имя тура — без срока и цены: она на день сохранения', () => {
    for (const tail of [': тур 4,5 ч, 7 000 ₽ за человека', ': тур 1 день, 9 000 ₽', ': тур Полдня', ' — 9 000 ₽ за человека']) {
      expect(savedPageTitle(`<title>Халактырский пляж${tail} | Ведар</title><meta property="og:title" content="Халактырский пляж"/>`, 'tour')).toBe('Халактырский пляж');
    }
    expect(savedPageTitle('<title>Малки &amp; Дачные — маршрут | Ведар</title>', 'route')).toBe('Малки & Дачные');
    expect(savedPageTitle('<title>Вачкажец: туры, как добраться, опасности | Ведар</title><meta property="og:title" content="Вачкажец"/>', 'place')).toBe('Вачкажец');
    // План-черновик наследует og:title сайта — имя берётся из <title>.
    expect(savedPageTitle('<title>Неделя у моря — маршрут по Камчатке | Ведар</title><meta property="og:title" content="Ведар Камчатка — информационный портал"/>', 'trip')).toBe('Неделя у моря');
  });

  it('раздел каталога — не маршрут, и список разделов совпадает с каталогом', async () => {
    expect([...ROUTE_SECTIONS].sort()).toEqual(Object.keys(CATEGORY_PAGES).sort());
    expect(await loadSavedPages(storage({ main: [{ url: '/routes/vulkani', title: 'Туры на вулканы', date: D(1) }] }))).toEqual([]);
  });

  it('две копии одной страницы — названа та, что откроется: первая по порядку памяти', async () => {
    const pages = await loadSavedPages(storage({
      old: [{ url: '/places/a', title: 'Прежняя копия', date: D(1) }],
      fresh: [{ url: '/places/a', title: 'Новая копия', date: D(4) }],
    }));
    expect(pages!.map((p) => p.title)).toEqual(['Прежняя копия']);
  });

  it('памяти нет или она не читается — null, а не пусто', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await loadSavedPages(undefined)).toBeNull();
    expect(await loadSavedPages({ keys: async () => { throw new Error('denied'); } } as unknown as CacheStorage)).toBeNull();
  });
});

async function openList() {
  const d = document.querySelector('details')!;
  d.open = true;
  fireEvent(d, new Event('toggle'));
}

describe('список на экране', () => {
  it('карточка — ссылкой с датой сохранения', async () => {
    vi.stubGlobal('caches', storage(FULL));
    render(<SavedPages />);
    await openList();
    const link = await screen.findByRole('link', { name: /Вулкан Горелый/ });
    expect(link.getAttribute('href')).toBe('/routes/gorelyj');
    expect(link.textContent).toMatch(/Маршрут · сохранено 1 января/);
  });

  it('пусто — сказано, как сохранить; сбой — своими словами', async () => {
    vi.stubGlobal('caches', storage({}));
    render(<SavedPages />);
    await openList();
    expect(await screen.findByText(/Сохранённых карточек пока нет/)).toBeTruthy();
    cleanup();
    vi.stubGlobal('caches', undefined);
    render(<SavedPages />);
    await openList();
    expect(await screen.findByText(/не удалось/)).toBeTruthy();
  });

  it('стоит на экране SOS, открытом вместо страницы, после звонка 112; открыли сами — нет', async () => {
    const { default: SosPage } = await import('@/app/sos/page');
    window.history.replaceState(null, '', '/sos#from=%2Froutes');
    const { container } = render(<SosPage />);
    const list = await screen.findByText('Что открывается без связи');
    const call = container.querySelector('a[href="tel:112"]')!;
    expect(call.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    cleanup();
    window.history.replaceState(null, '', '/sos');
    render(<SosPage />);
    expect(screen.queryByText('Что открывается без связи')).toBeNull();
  });
});
