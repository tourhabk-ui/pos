// @vitest-environment jsdom
/**
 * /hub/admin/seo-geo рендером: сбой блока назван, «не измерено» — не ноль,
 * задача закрывается подходящим замером.
 */
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import SeoGeoClient from '@/app/hub/admin/seo-geo/_SeoGeoClient';
import type { MeasurementRow, SeoGeoOverview } from '@/lib/seo-geo/types';
import type { TaskRow } from '@/lib/seo-geo/types';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }), usePathname: () => '/hub/admin', useSearchParams: () => new URLSearchParams() }));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); push.mockClear(); });

const M: MeasurementRow = {
  id: 1, kind: 'ai', measured_on: '2026-12-20', engine: 'alisa', lang: 'ru', question_set_sha256: 'b'.repeat(64), capture_path: 'приложение',
  repeats: 3, web_search: true, model: null, location_note: null, window_days: null, status: 'measured', status_reason: null, impressions: null, clicks: null,
  avg_position: null, answers_total: 40, cited_domain: 4, cited_link: 2, brand_name_only: 5, questions_total: 20, questions_any: 3,
  questions_all: 1, wilson_low: 0.04, wilson_high: 0.23, source_routine: 'alisa',
};
const MISS: TaskRow = {
  id: 9, measurement_id: 1, engine: 'alisa', measured_on: '2026-12-20', target_url: 'https://vedarai.ru/safety', target_query: null, reason: 'ai_miss',
  details: { questions: ['Опасны ли вулканы?'] }, owner: 'syschik', status: 'open', check_after: '2026-12-25', overdue: true,
  closed_by_measurement_id: null, notes: null, created_on: '2026-12-20', closers: [{ id: 3, engine: 'alisa', measured_on: '2026-12-26' }],
};
const DATA: SeoGeoOverview = {
  tasks: { ok: true, data: { tasks: [MISS], total: 1 } },
  measurements: { ok: true, data: [
    { ...M, id: 3, measured_on: '2026-12-26' },
    { ...M, id: 4, engine: 'gigachat', measured_on: '2026-12-26', web_search: false },
    { ...M, id: 2, kind: 'search', engine: 'yandex', status: 'not_measured', status_reason: 'HOST_NOT_LOADED', answers_total: null },
    M,
  ] },
  utm: { ok: true, data: [] },
  crawl: { ok: true, data: { journal_days: 5, window_days: 30, pages: [{ url: 'https://vedarai.ru/safety', hits_7d: 0, hits_30d: 0 }], top: [{ url: 'https://vedarai.ru/fish', hits_7d: 4, hits_30d: 12 }] } },
  mcp: { ok: false },
};

function open(data: SeoGeoOverview | null) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return data ? Response.json({ success: true, data }) : Response.json({ success: false, error: 'Forbidden' }, { status: 403 });
  }));
  render(<SeoGeoClient />);
  return calls;
}
const section = async (name: string) => (await screen.findByRole('heading', { level: 2, name })).closest('section')!;

describe('экран SEO и ИИ-поиск', () => {
  it('замер назван словами, несостоявшийся — «Не измерено» с причиной и без нулей', async () => {
    open(DATA);
    const log = await section('Журнал замеров');
    expect(within(log).getAllByText(/vedarai\.ru — в 4 из 40 ответов \(10%, вероятный разброс 4%–23%\)/).length).toBeGreaterThan(0);
    expect(within(log).getByText(/^GigaChat/).closest('li')!.textContent).toContain('без поиска в интернете');
    const yandex = within(log).getByText(/^Яндекс/).closest('li')!;
    expect(yandex.textContent).toContain('Не измерено: HOST_NOT_LOADED');
    expect(yandex.textContent).not.toMatch(/Показы|клики/);
  });

  it('не прочитавшийся блок говорит о сбое, соседние на месте', async () => {
    open(DATA);
    const access = await section('Доступ для ИИ');
    expect(within(access).getByRole('alert').textContent).toContain('сбой чтения');
    expect(access.textContent).toContain('ведётся 5 дн. из 30');
  });

  it('задач нет — видно, что ИИ-роботы открывают чаще всего', async () => {
    open({ ...DATA, crawl: { ok: true, data: { journal_days: 6, window_days: 30, pages: [], top: [{ url: 'https://vedarai.ru/fish', hits_7d: 4, hits_30d: 12 }] } } });
    const access = await section('Доступ для ИИ');
    expect(access.textContent).toContain('Приоритетных страниц нет');
    expect(access.textContent).toContain('Что ИИ-роботы открывают чаще всего');
    expect(within(access).getByRole('link', { name: '/fish' }).closest('li')!.textContent).toContain('4 за 7 дней, 12 за 30');
  });

  it('закрыть задачу можно только замером из её списка; выбор уходит на сервер', async () => {
    const calls = open(DATA);
    const tasks = await section('Задачи');
    expect(tasks.textContent).toContain('Следующее действие: /safety');
    const select = within(tasks).getByLabelText('Замер после правки') as HTMLSelectElement;
    expect([...select.options].map((o) => o.value)).toEqual(['', '3']);
    const done = within(tasks).getByRole('button', { name: 'Готово' }) as HTMLButtonElement;
    expect(done.disabled).toBe(true);
    fireEvent.change(select, { target: { value: '3' } });
    fireEvent.click(done);
    await waitFor(() => expect(calls.some((c) => c.init?.method === 'PATCH')).toBe(true));
    const patch = calls.find((c) => c.init?.method === 'PATCH')!;
    expect(patch.url).toBe('/api/admin/seo-geo/tasks/9');
    expect(JSON.parse(String(patch.init!.body))).toEqual({ status: 'done', closed_by_measurement_id: 3 });
  });

  it('с главной админки на экран ведёт плитка «SEO и ИИ-поиск»', async () => {
    const metric = { value: 0, change: 0, trend: 'flat' };
    const dashboard = { metrics: { totalRevenue: metric, totalBookings: metric, activeUsers: metric, conversionRate: metric }, charts: { topTours: [] }, recentActivities: [] };
    vi.stubGlobal('fetch', vi.fn((url: string) => (String(url).startsWith('/api/admin/dashboard')
      ? Promise.resolve(Response.json({ success: true, data: dashboard })) : new Promise(() => {}))));
    const { default: AdminDashboard } = await import('@/app/hub/admin/page');
    render(<AdminDashboard />);
    fireEvent.click(await screen.findByRole('button', { name: 'SEO и ИИ-поиск' }));
    expect(push).toHaveBeenCalledWith('/hub/admin/seo-geo');
  });

  it('отказ всего запроса — сообщение и «Повторить», а не пустой экран', async () => {
    open(null);
    expect((await screen.findByRole('alert')).textContent).toContain('Данные не загрузились: Forbidden');
    expect(screen.getByRole('button', { name: 'Повторить' })).toBeTruthy();
  });
});
