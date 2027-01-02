// @vitest-environment jsdom
/**
 * #5066: «Хочу сюда» в строке списка, без открытия места.
 * Сторож судит рендер: нажатие на сердечко меняет aria-pressed и не выбирает
 * место; отметка видна и на странице места (одно хранилище); фильтр
 * «Отложенные» показывает ровно отмеченные места.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';
import { MobilePlacesSheet, type SheetPlace } from '@/components/map/MobilePlacesSheet';
import PlaceActionsRow from '@/components/places/PlaceActionsRow';
import { placeReach } from '@/lib/map/place-reach';
import { flushPendingWishlist } from '@/lib/wishlist/client';
import { savedPlaceFeatures } from '@/lib/map/saved-place-mark';
import type { MapSearchState } from '@/components/map/MapDesktopPanel';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) =>
    React.createElement('a', { href, ...rest }, children),
}));

const search: MapSearchState = {
  reading: null,
  asTyped: false,
  aliasesKnown: false,
  onAsTyped: () => {},
  mark: null,
  catalog: { state: 'idle' },
};

function place(id: string, title: string): SheetPlace {
  return { id, title, locationType: 'volcano', lat: 53, lng: 158, description: '' };
}

const PLACES = [place('avacha', 'Авачинский вулкан'), place('mutnovsky', 'Мутновский вулкан'), place('gorely', 'Горелый')];

function renderSheet(onPick = vi.fn()) {
  render(
    <MobilePlacesSheet
      places={PLACES}
      catalog={PLACES}
      allCount={3}
      onRouteCount={0}
      loading={false}
      search={search}
      start={{ recent: [], kinds: [], near: null, onPickRecent: () => {}, onRemoveRecent: () => {}, onPickKind: () => {}, onPick: () => {} }}
      onSearchFocus={() => {}}
      routesKnown
      searchQuery=""
      onSearchChange={() => {}}
      activeFilter="all"
      top16Active={false}
      withTours={false}
      onWithTours={() => {}}
      area={{ hereCount: null, on: false, onTake: () => {}, onClear: () => {} }}
      categoryOptions={[]}
      onSelectPreset={() => {}}
      onSelectCategory={() => {}}
      reach={placeReach(null)}
      onPick={onPick}
      onClose={() => {}}
      size="half"
      onSize={() => {}}
    />,
  );
  return onPick;
}

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ success: true }), { status: 200 })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('«Хочу сюда» в списке мест', () => {
  it('нажатие на сердечко меняет aria-pressed и не выбирает место', async () => {
    const onPick = renderSheet();
    const heart = screen.getByRole('button', { name: 'Хочу сюда: Авачинский вулкан' });
    expect(heart.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(heart);
    await waitFor(() => expect(heart.getAttribute('aria-pressed')).toBe('true'));
    expect(onPick).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /^Авачинский вулкан/ })).toBeTruthy();
  });

  it('отметка видна и на странице места — одно хранилище', async () => {
    renderSheet();
    render(<PlaceActionsRow placeId="avacha" name="Авачинский вулкан" />);
    const pageHeart = screen.getByRole('button', { name: 'Хочу сюда' });
    expect(pageHeart.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(screen.getByRole('button', { name: 'Хочу сюда: Авачинский вулкан' }));
    await waitFor(() => expect(pageHeart.getAttribute('aria-pressed')).toBe('true'));
  });

  it('фильтр «Отложенные» показывает ровно отмеченные места', async () => {
    localStorage.setItem('wishlist_local', JSON.stringify(['place:avacha', 'place:gorely']));
    renderSheet();
    const sheet = within(screen.getByTestId('mobile-places-sheet'));
    const chip = sheet.getByRole('button', { name: 'Отложенные · 2' });
    expect(chip.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(chip);
    expect(chip.getAttribute('aria-pressed')).toBe('true');
    const titles = sheet.getAllByRole('button', { name: /вулкан|Горелый/ })
      .map((b) => b.textContent ?? '')
      .filter((t) => !t.startsWith('Хочу'));
    expect(titles.some((t) => t.includes('Авачинский'))).toBe(true);
    expect(titles.some((t) => t.includes('Горелый'))).toBe(true);
    expect(titles.some((t) => t.includes('Мутновский'))).toBe(false);
    expect(sheet.getAllByRole('button', { name: /^Хочу сюда:/ })).toHaveLength(2);
  });
});

describe('без входа', () => {
  const calls: Array<[string, string]> = [];
  let status = 401;
  beforeEach(() => {
    calls.length = 0;
    status = 401;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
      calls.push([init?.method ?? 'GET', String(init?.body)]);
      return new Response(JSON.stringify({ success: status === 200 }), { status });
    }));
  });

  it('отметка остаётся на устройстве, страница не меняется, человеку сказано о входе', async () => {
    const at = window.location.href;
    renderSheet();
    fireEvent.click(screen.getByRole('button', { name: 'Хочу сюда: Горелый' }));
    const heart = await screen.findByRole('button', { name: /Хочу сюда: Горелый\. .*Войдёте/ });
    expect(heart.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Отложенные · 1' }));
    expect(screen.getByText(/Сохранено на этом устройстве\. Войдёте/)).toBeTruthy();
    expect(window.location.href).toBe(at);
  });

  it('после входа отметка доезжает до аккаунта и больше ничего не ждёт', async () => {
    renderSheet();
    fireEvent.click(screen.getByRole('button', { name: 'Хочу сюда: Горелый' }));
    await screen.findByRole('button', { name: /Войдёте/ });
    status = 200;
    calls.length = 0;
    await expect(flushPendingWishlist({ afterLogin: true })).resolves.toEqual({ sent: 1, left: 0 });
    expect(calls).toEqual([['POST', JSON.stringify({ itemType: 'place', itemId: 'gorely' })]]);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Хочу сюда: Горелый' }).getAttribute('aria-pressed')).toBe('true'));
  });

  it('гость с долгом не засыпает сервер: один запрос, а не по одному на кнопку', async () => {
    localStorage.setItem('wishlist_pending', JSON.stringify([{ type: 'place', id: 'gorely', on: true }, { type: 'place', id: 'avacha', on: true }]));
    await flushPendingWishlist({ afterLogin: true });
    calls.length = 0;
    renderSheet();
    await flushPendingWishlist();
    expect(calls).toEqual([]);
    expect(JSON.parse(localStorage.getItem('wishlist_pending') ?? '[]')).toHaveLength(2);
  });
});

describe('отметка на точке карты', () => {
  it('в слой попадают только отмеченные места, с их координатами', () => {
    const features = savedPlaceFeatures([
      { id: 'avacha', title: 'Авачинский вулкан', lat: 53.25, lng: 158.83 },
    ]);
    expect(features).toEqual([{
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [158.83, 53.25] },
      properties: { id: 'avacha', title: 'Авачинский вулкан' },
    }]);
  });
});
