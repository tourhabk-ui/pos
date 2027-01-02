// @vitest-environment jsdom
/**
 * Нажатие на группу точек (#5065): немного мест — шторка со списком группы,
 * крупная группа — приближение, шторка не открывается. Решение одно у обеих карт;
 * страница показывает строки того же списка, что и «Список».
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';
import { actOnCluster, clusterGroupHeading, clusterTap, readClusterCount, toListIds } from '@/lib/map/cluster-sheet';
import { OFFERS_FIRST_NOTE } from '@/lib/map/place-list-order';

const seen = vi.hoisted(() => ({
  open: null as ((ids: string[]) => void) | null,
  zoomed: 0,
  tap: null as ((count: number, ids: string[]) => void) | null,
}));

vi.mock('next/dynamic', () => ({
  default: () => function Stub(p: Record<string, unknown>) {
    if (typeof p.onClusterPlaces !== 'function') return null;
    seen.open = p.onClusterPlaces as (ids: string[]) => void;
    return (
      <>
        <button type="button" onClick={() => seen.tap?.(7, SEVEN)}>группа из 7</button>
        <button type="button" onClick={() => seen.tap?.(189, MANY)}>группа из 189</button>
      </>
    );
  },
}));
vi.mock('@/components/map/IdleMount', () => ({ IdleMount: (p: { children: React.ReactNode }) => <>{p.children}</>, default: (p: { children: React.ReactNode }) => <>{p.children}</> }));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => React.createElement('a', { href, ...rest }, children),
}));
vi.mock('@/contexts/ThemeContext', () => ({ useTheme: () => ({ isDark: false, toggleTheme: () => {} }) }));
vi.mock('@/hooks/useMapQuakes', () => ({ MAP_QUAKE_HOURS: 24, useMapQuakes: () => ({ quakes: [], state: 'ok' }) }));
vi.mock('@/hooks/use-mesh', () => ({ useMesh: () => ({ peers: [] }) }));
vi.mock('@/hooks/useGeofence', () => ({ useGeofence: () => ({ breach: null, zonesAgeHours: null }) }));
vi.mock('@/hooks/usePlaceProximity', () => ({ usePlaceProximity: () => ({ nearbyPlace: null, dismiss: () => {} }) }));
vi.mock('@/lib/offline/db', () => ({ getAllOfflineRoutes: async () => [] }));
vi.mock('@/components/shared/BottomNav', () => ({ default: () => null }));
vi.mock('@/components/shared/EmergencyAction', () => ({ default: () => null }));
vi.mock('@/components/shared/AssistantButton', () => ({ AssistantButton: () => null }));
vi.mock('@/components/shared/Logo', () => ({ default: () => null }));
vi.mock('@/components/safety/GeofenceAlert', () => ({ GeofenceAlert: () => null }));
vi.mock('@/components/safety/SafetyReportPrompt', () => ({ SafetyReportPrompt: () => null }));

import MapPageClient from '@/app/map/_MapPageClient';

const place = (id: string, title: string, extra: Record<string, unknown> = {}) => ({
  id, placeId: `pl-${id}`, title, locationType: 'volcano', activityType: null, lat: 53.1, lng: 158.6,
  description: '', onRoute: false, urlSlug: id, placeTours: 0, ...extra,
});
const NAMES = ['Безымянный', 'Горелый', 'Дзензур', 'Елизово', 'Жупаново', 'Зеленовские', 'Ягодный'] as const;
const PLACES = [
  place('avacha', 'Авачинский вулкан'),
  ...NAMES.map((title, i) => place(`p${i}`, title, title === 'Ягодный' ? { placeTours: 2, onRoute: true } : {})),
];
const SEVEN = NAMES.map((_, i) => `pl-p${i}`);
const MANY = Array.from({ length: 189 }, (_, i) => `pl-x${i}`);

beforeEach(() => {
  localStorage.clear();
  seen.open = null;
  seen.zoomed = 0;
  seen.tap = (count, ids) => {
    void actOnCluster(
      { count, expansionZoom: 8, currentZoom: 4, maxZoom: 22 },
      {
        leaves: async () => ids.map((id) => ({ properties: { id } })),
        zoom: () => { seen.zoomed += 1; },
        open: (got) => seen.open?.(got),
      },
    );
  };
  vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => true);
  vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(
    String(url).startsWith('/api/routes')
      ? { success: true, data: PLACES }
      : { success: true, data: { hasAlert: false, activeCount: 0, alerts: [] }, zones: [] },
  ))));
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const row = (s: ReturnType<typeof within>, title: string) => s.getByRole('button', { name: new RegExp(`^${title}`) });

describe('нажатие на группу точек', () => {
  for (const [name, base] of [['своя карта', 'https://packs.test'], ['запасная', null]] as const) {
    it(`${name}: 7 мест открывают шторку, 189 — приближение`, async () => {
      render(<MapPageClient mapPackBaseUrl={base} />);
      await waitFor(() => expect(screen.getByRole('button', { name: 'группа из 7' })).toBeTruthy());
      fireEvent.click(screen.getByRole('button', { name: 'группа из 189' }));
      await act(async () => { await Promise.resolve(); });
      expect(seen.zoomed).toBe(1);
      expect(screen.queryByTestId('mobile-places-sheet')).toBeNull();

      fireEvent.click(screen.getByRole('button', { name: 'группа из 7' }));
      const sheet = await screen.findByTestId('mobile-places-sheet');
      const s = within(sheet);
      expect(s.getByRole('heading').textContent).toBe('Места в этой группе · 7');
      expect(sheet.getAttribute('data-size')).toBe('half');
      for (const title of NAMES) expect(row(s, title)).toBeTruthy();
      expect(s.queryByRole('button', { name: /^Авачинский/ })).toBeNull();
      expect(row(s, 'Ягодный').compareDocumentPosition(row(s, 'Безымянный')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(s.getByText(OFFERS_FIRST_NOTE)).toBeTruthy();

      fireEvent.click(s.getByRole('button', { name: 'Сбросить' }));
      expect(s.getByRole('heading').textContent).toBe('8 мест');
      expect(row(s, 'Авачинский вулкан')).toBeTruthy();
    });
  }

  it('широкий экран: список группы — в левой панели, шторка и запись «Назад» не появляются', async () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: /min-width/.test(q), media: q, addEventListener: () => {}, removeEventListener: () => {} }));
    const push = vi.spyOn(window.history, 'pushState');
    render(<MapPageClient mapPackBaseUrl={null} />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'группа из 7' })).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Свернуть панель мест' }));
    push.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'группа из 7' }));
    await waitFor(() => expect(screen.getByText('Места в этой группе · 7')).toBeTruthy());
    // Свёрнутая панель раскрылась: иначе список группы есть, а на экране его нет.
    expect(screen.getByRole('button', { name: 'Свернуть панель мест' })).toBeTruthy();
    expect(screen.queryByTestId('mobile-places-sheet')).toBeNull();
    expect(push).not.toHaveBeenCalled();
    expect(window.location.search).not.toContain('sheet');
  });
});

describe('правило группы', () => {
  const far = { expansionZoom: 8, currentZoom: 4, maxZoom: 22 };

  it('до 20 — список, больше и есть куда приближать — зум, на пределе — список', () => {
    expect(clusterTap({ count: 7, ...far })).toBe('list');
    expect(clusterTap({ count: 20, ...far })).toBe('list');
    expect(clusterTap({ count: 21, ...far })).toBe('zoom');
    expect(clusterTap({ count: 189, ...far })).toBe('zoom');
    expect(clusterTap({ count: 189, expansionZoom: 22, currentZoom: 22, maxZoom: 22 })).toBe('list');
    expect(clusterTap({ count: 189, expansionZoom: 6, currentZoom: 6, maxZoom: 22 })).toBe('list');
    expect(clusterTap({ count: null, ...far })).toBe('zoom');
    expect(readClusterCount('53')).toBe(53);
    expect(readClusterCount('53a')).toBeNull();
  });

  it('номер слоя переводится в номер списка, чужой не выдумывается', () => {
    expect(toListIds(['pl-a', 'b'], [{ id: 'a', placeId: 'pl-a' }, { id: 'b', placeId: 'pl-b' }])).toEqual(['a', 'b']);
    expect(toListIds(['нет'], [{ id: 'a', placeId: 'pl-a' }])).toEqual([]);
  });

  it('листья без номеров не открывают пустой список', async () => {
    const zoom = vi.fn();
    const open = vi.fn();
    const action = await actOnCluster(
      { count: 3, ...far },
      { leaves: async () => [{ properties: {} }], zoom, open },
    );
    expect(action).toBe('zoom');
    expect(zoom).toHaveBeenCalledOnce();
    expect(open).not.toHaveBeenCalled();
    expect(clusterGroupHeading(7)).toBe('Места в этой группе · 7');
  });
});
