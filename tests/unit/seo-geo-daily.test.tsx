// @vitest-environment jsdom
/**
 * Аналитическая сводка /hub/admin/seo-geo на дневных данных.
 * Числа Google и Яндекса — настоящие дневные точки источников (Search Console,
 * история Вебмастера), взятые кусками; пропуски не становятся нулями.
 */
import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import AnalyticsSummary from '@/app/hub/admin/seo-geo/_AnalyticsSummary';
import { engineDays, enginePeriod, movers, periodWindow, totalsOf, referralPeriod } from '@/lib/seo-geo/daily';
import { yandexDailyFromHistory, aiReferralsFromMetrika, yandexItemsFromAnalytics } from '@/lib/seo-geo/daily-collect';
import type { DailyStats } from '@/lib/seo-geo/daily-types';

afterEach(cleanup);

const range = (from: string, to: string) => {
  const out: string[] = [];
  for (let d = from; d <= to; d = new Date(Date.parse(d + 'T00:00:00Z') + 86_400_000).toISOString().slice(0, 10)) out.push(d);
  return out;
};

// Яндекс: история отдаёт хвостовые нули за 24–27.12, хотя данных ещё нет.
const yandexHistory = {
  indicators: {
    TOTAL_SHOWS: [
      { date: '2026-12-20T00:00:00.000+03:00', value: 566 }, { date: '2026-12-21T00:00:00.000+03:00', value: 948 },
      { date: '2026-12-22T00:00:00.000+03:00', value: 1390 }, { date: '2026-12-23T00:00:00.000+03:00', value: 1142 },
      { date: '2026-12-24T00:00:00.000+03:00', value: 0 }, { date: '2026-12-25T00:00:00.000+03:00', value: 0 },
    ],
    TOTAL_CLICKS: [
      { date: '2026-12-20T00:00:00.000+03:00', value: 3 }, { date: '2026-12-21T00:00:00.000+03:00', value: 8 },
      { date: '2026-12-22T00:00:00.000+03:00', value: 28 }, { date: '2026-12-23T00:00:00.000+03:00', value: 13 },
      { date: '2026-12-24T00:00:00.000+03:00', value: 0 }, { date: '2026-12-25T00:00:00.000+03:00', value: 0 },
    ],
    AVG_SHOW_POSITION: [
      { date: '2026-12-20T00:00:00.000+03:00', value: 8.55 }, { date: '2026-12-21T00:00:00.000+03:00', value: 8.05 },
      { date: '2026-12-22T00:00:00.000+03:00', value: 6.25 }, { date: '2026-12-23T00:00:00.000+03:00', value: 5.2 },
    ],
  },
};

describe('дневные данные Яндекса', () => {
  it('хвостовые нули ещё не отданных дней не записываются', () => {
    const r = yandexDailyFromHistory(yandexHistory);
    expect(r.coverage).toEqual({ from: '2026-12-20', to: '2026-12-23' });
    expect(r.dropped_tail).toEqual(['2026-12-24', '2026-12-25']);
    expect(r.days.map((d) => d.impressions)).toEqual([566, 948, 1390, 1142]);
  });

  it('строки аналитики запросов раскладываются по дням, путь становится адресом', () => {
    const r = yandexItemsFromAnalytics([
      { text_indicator: { value: '/flights' }, statistics: [{ date: '2026-12-07', field: 'IMPRESSIONS', value: 245 }, { date: '2026-12-07', field: 'CLICKS', value: 1 }, { date: '2026-12-07', field: 'POSITION', value: 6.3 }] },
    ], 'URL');
    expect(r.coverage).toEqual({ from: '2026-12-07', to: '2026-12-07' });
    expect(r.items).toEqual([{ day: '2026-12-07', item: 'https://vedarai.ru/flights', impressions: 245, clicks: 1, avg_position: 6.3 }]);
  });

  it('из Метрики берутся только переходы из ИИ', () => {
    const rows = aiReferralsFromMetrika({ data: [
      { dimensions: [{ name: 'chatgpt.com' }, { name: '2026-12-22' }], metrics: [1] },
      { dimensions: [{ name: 'Yandex' }, { name: '2026-12-22' }], metrics: [10] },
    ] });
    expect(rows).toEqual([{ day: '2026-12-22', source: 'chatgpt.com', visits: 1 }]);
  });
});

function stats(): DailyStats {
  const gDays = range('2026-12-10', '2026-12-25');
  const yDays = range('2026-12-01', '2026-12-23');
  return {
    search: [
      // Google: 18.12 нет строки — внутри покрытия это день без показов.
      ...gDays.filter((d) => d !== '2026-12-18').map((day, i) => ({ engine: 'google' as const, day, impressions: 100 + i, clicks: 2, avg_position: 10 })),
      ...yDays.map((day) => ({ engine: 'yandex' as const, day, impressions: day === '2026-12-05' ? 0 : 50, clicks: 1, avg_position: day === '2026-12-05' ? null : 7 })),
    ],
    items: [
      { engine: 'google', dimension: 'page', day: '2026-12-20', item: 'https://vedarai.ru/flights', impressions: 100, clicks: 5, avg_position: 8 },
      { engine: 'google', dimension: 'page', day: '2026-12-12', item: 'https://vedarai.ru/flights', impressions: 80, clicks: 2, avg_position: 8 },
      { engine: 'google', dimension: 'page', day: '2026-12-12', item: 'https://vedarai.ru/map', impressions: 40, clicks: 4, avg_position: 6 },
      { engine: 'google', dimension: 'page', day: '2026-12-21', item: 'https://vedarai.ru/map', impressions: 30, clicks: 1, avg_position: 6 },
    ],
    ai_referrals: [{ day: '2026-12-22', source: 'chatgpt.com', visits: 1 }],
    coverage: [
      { source_key: 'google', coverage_from: '2026-12-10', coverage_to: '2026-12-25', note: null },
      { source_key: 'yandex', coverage_from: '2026-12-01', coverage_to: '2026-12-23', note: null },
      { source_key: 'google_items', coverage_from: '2026-12-10', coverage_to: '2026-12-25', note: null },
      { source_key: 'yandex_items', coverage_from: '2026-12-07', coverage_to: '2026-12-20', note: null },
      { source_key: 'metrika_ai', coverage_from: '2026-06-25', coverage_to: '2026-12-27', note: null },
    ],
  };
}

describe('счёт сводки', () => {
  it('период общий: кончается последним днём, который есть у обоих поисковиков', () => {
    const w = periodWindow(stats(), 7)!;
    expect(w).toEqual({ days: 7, from: '2026-12-17', to: '2026-12-23', prevFrom: '2026-12-10', prevTo: '2026-12-16' });
  });

  it('Google: день без строки внутри покрытия — ноль показов; вне покрытия — нет данных, итог не считается', () => {
    const s = stats();
    const inside = engineDays(s, 'google', '2026-12-17', '2026-12-19');
    expect(inside[1]).toMatchObject({ day: '2026-12-18', impressions: 0, state: 'known' });
    const w = periodWindow(s, 28)!;
    const p = enginePeriod(s, 'google', w);
    expect(p.current.complete).toBe(false);
    expect(p.current.impressions).toBeNull();
  });

  it('Яндекс: пропуск внутри покрытия остаётся пропуском', () => {
    const s = stats();
    s.search = s.search.filter((r) => !(r.engine === 'yandex' && r.day === '2026-12-15'));
    const pts = engineDays(s, 'yandex', '2026-12-14', '2026-12-16');
    expect(pts[1]).toMatchObject({ day: '2026-12-15', state: 'missing', impressions: null });
    expect(totalsOf(pts).complete).toBe(false);
  });

  it('растущие и падающие: только если оба периода целиком есть в строках', () => {
    const s = stats();
    const w7 = periodWindow(s, 7)!;
    const g = movers(s, 'google', 'page', w7);
    expect(g.available).toBe(true);
    expect(g.rising.map((x) => [x.item, x.delta])).toEqual([['https://vedarai.ru/flights', 3]]);
    expect(g.falling.map((x) => [x.item, x.delta])).toEqual([['https://vedarai.ru/map', -3]]);
    const y = movers(s, 'yandex', 'page', w7);
    expect(y.available).toBe(false);
    expect(y.why).toContain('07.12.2026');
  });

  it('переходы из ИИ: сумма за период и прошлый период', () => {
    const s = stats();
    const r = referralPeriod(s, periodWindow(s, 7)!);
    expect(r.visits).toBe(1);
    expect(r.previous).toBe(0);
  });
});

describe('сводка на экране', () => {
  it('период, плитки с кликами по умолчанию, «нет данных» вместо нуля, переключатели', () => {
    render(<AnalyticsSummary daily={{ ok: true, data: stats() }} aiRows={[]} tasksTotal={32} />);
    expect(screen.getByText(/17\.12\.2026–23\.12\.2026, сравнение с 10\.12\.2026–16\.12\.2026/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'К задачам · 32' }).getAttribute('href')).toBe('#seo-geo-tasks');
    const search = document.querySelector('[data-summary="search"]') as HTMLElement;
    const clicks = within(search).getByRole('button', { name: /^Клики/ });
    expect(clicks.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: '28 дней' }));
    expect(within(search).getAllByText('нет данных').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: '7 дней' }));
    fireEvent.click(within(search).getByRole('button', { name: 'Яндекс' }));
    expect(within(search).getByRole('button', { name: /^Клики/ }).textContent).toContain('7');
  });
});
