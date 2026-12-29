/**
 * Закрытый парк виден на карте и в списке мест (#4807, слово владельца 29.12).
 * Правило — вызовом, карточка списка и шторка карты — рендером.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import React from 'react';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock('@/components/routes/useAnchor', () => ({
  useAnchor: () => ({ anchor: { lat: 53.0195, lng: 158.6505 }, label: 'от Петропавловска', requestGeo: () => {} }),
}));
vi.mock('@/hooks/use-wishlist', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-wishlist')>()),
  useWishlist: () => ({ on: false, busy: false, error: null, localOnly: false, toggle: vi.fn() }),
}));

import { PARK_CLOSED_MARK, parkClosureMark } from '@/lib/safety/park-closure-mark';
import { PARK_SEASON_ANSWER } from '@/lib/safety/place-day-status';
import { parkPartialWords, parkUnknownWords } from '@/lib/services/safety/park-reopening';
import PlaceCatalogCard from '@/components/routes/PlaceCatalogCard';
import type { RouteItem } from '@/components/routes/RouteCard';
import { PlaceMapSheet } from '@/components/map/PlaceMapSheet';

const NOW = Date.parse('2026-12-29T06:00:00Z');
const FRESH = '2026-12-29T05:55:00Z';
const CLOSED = 'Закрыты природные парки: «Южно-Камчатский»';
const AVALANCHE = 'о лавинной опасности (до 29 декабря включительно);';
const rt = (over: Partial<Parameters<typeof parkClosureMark>[0]> = {}) => ({
  isOpen: true, status: 'red', reason: 'place_alert', updatedAt: FRESH, activeAlerts: [AVALANCHE, CLOSED], ...over,
});

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('parkClosureMark', () => {
  it('закрытие парка среди предупреждений места — пометка, даже если первым стоит другое', () => {
    expect(parkClosureMark(rt(), NOW)).toBe(PARK_CLOSED_MARK);
    // Жёлтый дала краевая сводка, а парк всё равно закрыт.
    expect(parkClosureMark(rt({ status: 'yellow', reason: 'regional_mchs' }), NOW)).toBe(PARK_CLOSED_MARK);
    expect(parkClosureMark(rt({ activeAlerts: ['Закрыты природные парки: &quot;Южно-Камчатский&quot;'] }), NOW)).toBe(PARK_CLOSED_MARK);
  });

  it('межсезонье — словами карточки места', () => {
    expect(parkClosureMark(rt({ status: 'yellow', reason: 'park_season' }), NOW)).toBe(PARK_SEASON_ANSWER);
  });

  it('устаревший или отсутствующий пересчёт, прочие предупреждения и «не известен» пометки не дают', () => {
    expect(parkClosureMark(rt({ updatedAt: '2026-12-28T05:55:00Z' }), NOW)).toBeNull();
    expect(parkClosureMark(rt({ updatedAt: null, status: null, activeAlerts: null }), NOW)).toBeNull();
    expect(parkClosureMark(rt({ activeAlerts: [AVALANCHE] }), NOW)).toBeNull();
    const basis = { base_iso: '2026-11-01T00:00:00Z', title: CLOSED, description: null };
    for (const words of [parkUnknownWords('Природный парк «Южно-Камчатский»', basis), parkPartialWords('Природный парк «Южно-Камчатский»', basis.base_iso)]) {
      expect(parkClosureMark(rt({ status: 'yellow', reason: 'park_unknown', activeAlerts: [words.title] }), NOW)).toBeNull();
    }
  });
});

describe('карточка в списке мест', () => {
  const item = (over: Partial<RouteItem>): RouteItem => ({
    id: '11111111-1111-4111-8111-111111111111', kind: 'place', urlSlug: 'test-mesto', category: 'vulkani',
    locationType: 'volcano', title: 'Тестовое место', description: '', lat: 52.5, lng: 158.1,
    difficulty: null, durationDays: null, hasRealImage: false, ...over,
  });

  it('парк закрыт — строка словами, без «Закрыто»; самому закрытому месту хватает «Закрыто»', () => {
    render(<PlaceCatalogCard route={item({ isOpen: true, parkClosure: PARK_CLOSED_MARK })} />);
    expect(screen.getByTestId('place-card-park-closed').textContent).toBe(PARK_CLOSED_MARK);
    expect(screen.queryByTestId('place-card-closed')).toBeNull();
    cleanup();
    render(<PlaceCatalogCard route={item({ isOpen: false, parkClosure: PARK_CLOSED_MARK })} />);
    expect(screen.getByTestId('place-card-closed')).toBeTruthy();
    expect(screen.queryByTestId('place-card-park-closed')).toBeNull();
    cleanup();
    const { container } = render(<PlaceCatalogCard route={item({ isOpen: true })} />);
    expect(screen.queryByTestId('place-card-park-closed')).toBeNull();
    // Об открытости молчим.
    expect(container.textContent).not.toMatch(/открыт/i);
  });
});

describe('шторка места на карте', () => {
  const show = (parkClosure: string | null) => render(
    <PlaceMapSheet
      initialData={{ id: 'p1', title: 'Горелый', locationType: 'volcano', lat: 52.5, lng: 158, description: '', parkClosure }}
      userPos={null} isOffline={false} onClose={() => {}} distLabel={null}
    />,
  );
  const answer = (realtime: Record<string, unknown>) => vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
    json: () => Promise.resolve({ success: true, data: { photoUrl: null, routes: [], realtime } }),
  }));

  it('до ответа — закрытие парка без чужого источника, после — рядом с главным предупреждением', async () => {
    answer({ isOpen: true, activeAlerts: [AVALANCHE, CLOSED], parkClosure: PARK_CLOSED_MARK, updatedAt: FRESH });
    show(PARK_CLOSED_MARK);
    expect(screen.getByTestId('sheet-safety-status').textContent).toBe(PARK_CLOSED_MARK);
    await waitFor(() => expect(screen.getByTestId('sheet-park-closed').textContent).toBe(PARK_CLOSED_MARK));
    expect(screen.getByTestId('sheet-safety-status').textContent).toContain('о лавинной опасности');
  });

  it('карта закрытия не передала, а ответ о месте его несёт — шторка говорит', async () => {
    answer({ isOpen: true, activeAlerts: [CLOSED], parkClosure: PARK_CLOSED_MARK, updatedAt: FRESH });
    show(null);
    await waitFor(() => expect(screen.getByTestId('sheet-park-closed')).toBeTruthy());
  });
});
