// @vitest-environment jsdom
/** Трек пишут и без выбранной цели: «повернуть до …» на экране есть и тогда (#5174). */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/planning', useSearchParams: () => new URLSearchParams('mode=trail'), useParams: () => ({}),
}));
vi.mock('@/lib/offline/useOfflineRegion', () => ({
  useOfflineRegion: () => ({ status: 'idle', progress: null, regionMeta: null, error: null, download: vi.fn(), remove: vi.fn() }),
}));
vi.mock('next/dynamic', () => ({ default: () => () => null }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: null, isLoading: false, isAuthenticated: false }) }));
/** Прерванная запись: два часа на север, вверх на 600 м. */
const T0 = Date.parse('2027-01-02T09:00:00+12:00');
vi.mock('@/lib/offline/db', async (load) => ({
  ...(await load<typeof import('@/lib/offline/db')>()),
  saveTrackDraft: async () => undefined,
  getTrackDraft: async () => ({
    id: 'current', name: 'Выход', startedAt: T0, dropped: {}, lengthM: 4000,
    points: Array.from({ length: 41 }, (_, i) => [53 + i * 0.0009, 158.6, 200 + i * 15, T0 + i * 180_000]),
  }),
}));

beforeEach(() => {
  localStorage.clear();
  window.history.replaceState(null, '', '/planning?mode=trail');
  vi.useFakeTimers({ shouldAdvanceTime: true, now: T0 + 7_200_000 });
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404 })));
  Object.defineProperty(navigator, 'geolocation', { configurable: true, value: {
    getCurrentPosition: () => undefined, watchPosition: () => 1, clearWatch: () => undefined,
  } });
});
afterEach(() => {
  cleanup(); vi.useRealTimers(); vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'geolocation'); window.history.replaceState(null, '', '/');
});

it('маршрут не выбран, запись идёт — строка на экране', { timeout: 30_000 }, async () => {
  const { PlanningClient } = await import('@/app/planning/_PlanningClient');
  render(<PlanningClient />);
  await screen.findByText('Куда хотите пойти?', {}, { timeout: 10_000 });
  expect((await screen.findByText(/повернуть до \d+:\d\d/)).textContent).toContain('столько же, сколько сюда');
});
