// @vitest-environment jsdom
/**
 * Переключатель периода на обзоре админки (слово владельца 29.12, снимки экрана:
 * «7 дн», «30 дн» и «90 дн» показывали одни и те же числа) — рендером страницы.
 * Границы окон в SQL — tests/integration/admin-day-counts.pg.test.ts.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, cleanup, within, fireEvent, waitFor } from '@testing-library/react';
import { NextRequest } from 'next/server';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/hub/admin',
  useSearchParams: () => new URLSearchParams(),
}));

const PEOPLE: Record<number, [number, number]> = { 1: [48, 152], 7: [611, 590], 30: [2400, 1800], 90: [5100, 0] };

function summary(days: number) {
  const [cur, prev] = PEOPLE[days];
  const starts = { people: '2026-11-15', mcp: '2026-08-20', a2a: null, kuzmich: '2026-10-15', requests: '2026-12-01', drafts: '2026-12-01' };
  return {
    today: '2026-12-23', yesterday: days === 90 ? '2026-07-03' : days === 30 ? '2026-10-31' : '2026-12-16', days,
    ...(days > 1 ? { starts } : {}),
    people: { ok: true, today: { visitors: cur, views: 77, bot_views: 543 }, yesterday: { visitors: prev, views: 1, bot_views: 1 } },
    mcp: { ok: true, today: { calls: 28, callers: 21 }, yesterday: { calls: 103, callers: 9 } },
    a2a: { ok: true, today: { requests: 0, callers: 0 }, yesterday: { requests: 0, callers: 0 } },
    kuzmich: { ok: true, today: { answers: 46, by_surface: { web: 28 } }, yesterday: { answers: 19, by_surface: { a2a: 18 } } },
    requests: { ok: false, error: 'не загрузилось' },
    drafts: { ok: false, error: 'не загрузилось' },
  };
}

const metric = (value: number) => ({ value, change: 0, trend: 'neutral' });
const dashboard = (days: number) => ({
  metrics: { totalRevenue: metric(0), totalBookings: metric(days), activeUsers: metric(0), conversionRate: metric(0) },
  charts: { topTours: [] }, recentActivities: [],
});

let urls: string[] = [];
/** Ответы, которые тест держит у себя: адрес → «отпустить». */
let held: Map<string, () => void>;
let hold: (url: string) => boolean;

beforeEach(() => {
  urls = []; held = new Map(); hold = () => false;
  vi.stubGlobal('fetch', vi.fn((input: string) => {
    const url = String(input);
    urls.push(url);
    const n = Number(/(?:days|period)=(\d+)/.exec(url)?.[1]);
    const data = url.includes('day-summary') ? summary(n) : url.includes('/dashboard') ? dashboard(n) : null;
    if (!data) return new Promise(() => {});
    const res = { ok: true, status: 200, json: async () => ({ success: true, data }) };
    if (!hold(url)) return Promise.resolve(res);
    return new Promise((ok) => { held.set(url, () => ok(res)); });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.resetModules(); });

async function open() {
  const { default: Page } = await import('@/app/hub/admin/page');
  render(React.createElement(Page));
  await screen.findByRole('region', { name: 'За сутки' });
}
const people = (region: string) => within(within(screen.getByRole('region', { name: region })).getByRole('link', { name: /^Люди/ }));
const press = (name: string) => fireEvent.click(within(screen.getByRole('group', { name: 'Период обзора' })).getByRole('button', { name }));

describe('период на обзоре админки', () => {
  it('открывается за сутки; нажатие меняет числа, подпись и блок броней', async () => {
    await open();
    expect(people('За сутки').getByText('48')).toBeTruthy();
    expect(people('За сутки').getByText('вчера 152')).toBeTruthy();
    expect(screen.getByText(/^Последние 24 часа/)).toBeTruthy();

    press('7 дн');
    await screen.findByRole('region', { name: 'За 7 дней' });
    expect(people('За 7 дней').getByText('611')).toBeTruthy();
    expect(people('За 7 дней').getByText('прошлые 7 дней 590')).toBeTruthy();
    expect(screen.getByText('За 7 дней по Камчатке')).toBeTruthy();
    expect(screen.getByText(/^Последние 7 дней: /)).toBeTruthy();
    expect(within(await screen.findByRole('link', { name: /^Бронирования/ })).getByText('7')).toBeTruthy();
    expect(screen.queryByText(/вчера/)).toBeNull();
    // Отпечаток вызывающего суточный: «разных» за неделю сказать нельзя.
    expect(screen.getByText('вызовов · вызывающих по дням 21')).toBeTruthy();
    expect(screen.getByRole('button', { name: '7 дн' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('пока новый период не пришёл, чисел прежнего под новой подписью нет', async () => {
    await open();
    hold = (u) => u.includes('=30');
    press('30 дн');
    expect(screen.queryByText('48')).toBeNull();
    expect(screen.getByLabelText('За 30 дней: загрузка')).toBeTruthy();
    expect(screen.queryByRole('link', { name: /^Бронирования/ })).toBeNull();
    held.forEach((go) => go());
    await screen.findByRole('region', { name: 'За 30 дней' });
    expect(people('За 30 дней').getByText('2400')).toBeTruthy();
  });

  it('опоздавший ответ прежнего периода числа нового не затирает', async () => {
    await open();
    hold = (u) => u.includes('=30');
    press('30 дн');
    press('7 дн');
    await screen.findByRole('region', { name: 'За 7 дней' });
    await screen.findByRole('link', { name: /^Бронирования/ });
    held.forEach((go) => go());
    await new Promise((r) => setTimeout(r, 20));
    expect(people('За 7 дней').getByText('611')).toBeTruthy();
    expect(within(screen.getByRole('link', { name: /^Бронирования/ })).getByText('7')).toBeTruthy();
  });

  it('учёт моложе прошлого периода — сказано словами, а не «было 0»', async () => {
    await open();
    press('90 дн');
    await screen.findByRole('region', { name: 'За 90 дней' });
    expect(people('За 90 дней').getByText('сравнить не с чем: полный учёт с 15.11')).toBeTruthy();
    const region = within(screen.getByRole('region', { name: 'За 90 дней' }));
    expect(within(region.getByRole('link', { name: /^A2A/ })).getByText('сравнить не с чем: полного учёта ещё нет')).toBeTruthy();
    expect(within(region.getByRole('link', { name: /^Кузьмич/ })).queryByText(/раньше/)).toBeNull();
    expect(region.queryByText(/прошлые 90 дней 0/)).toBeNull();
  });

  it('«Обновить» в шапке перечитывает и карточки, и брони', async () => {
    await open();
    urls = [];
    fireEvent.click(screen.getByRole('button', { name: 'Обновить' }));
    await waitFor(() => expect(urls.filter((u) => /day-summary\?days=1$|dashboard\?period=1$/.test(u))).toHaveLength(2));
  });
});

describe('GET /api/admin/analytics/day-summary?days=', () => {
  it('период идёт в счёт; чужое значение — 400 словами', async () => {
    const readDaySummary = vi.fn(async () => ({}));
    vi.doMock('@/lib/auth/middleware', () => ({ requireAdmin: async () => ({ userId: 'a' }) }));
    vi.doMock('@/lib/analytics/day-summary', () => ({ readDaySummary }));
    const { GET } = await import('@/app/api/admin/analytics/day-summary/route');
    const get = (q: string) => GET(new NextRequest('http://localhost/api/admin/analytics/day-summary' + q));
    expect((await get('')).status).toBe(200);
    expect((await get('?days=30')).status).toBe(200);
    expect(readDaySummary.mock.calls.map((c) => (c as unknown[])[1])).toEqual([1, 30]);
    for (const bad of ['?days=5', '?days=abc', '?days=']) expect((await get(bad)).status).toBe(400);
    expect(readDaySummary).toHaveBeenCalledTimes(2);
    vi.doUnmock('@/lib/auth/middleware'); vi.doUnmock('@/lib/analytics/day-summary');
  });
});
