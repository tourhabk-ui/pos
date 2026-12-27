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
import { engineDays, enginePeriod, engineWindow, mergeCoverage, movers, periodWindow, totalsOf, referralPeriod, sortMovers, buildMovers } from '@/lib/seo-geo/daily';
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
  it('режим «Оба»: общий период кончается последним днём, который есть у обоих поисковиков', () => {
    const w = periodWindow(stats(), 7)!;
    expect(w).toEqual({ days: 7, from: '2026-12-17', to: '2026-12-23', prevFrom: '2026-12-10', prevTo: '2026-12-16' });
  });

  it('режим одного поисковика: период кончается его собственным последним днём', () => {
    const s = stats();
    expect(engineWindow(s, 'google', 7)).toEqual({ days: 7, from: '2026-12-19', to: '2026-12-25', prevFrom: '2026-12-12', prevTo: '2026-12-18' });
    expect(engineWindow(s, 'yandex', 7)).toEqual({ days: 7, from: '2026-12-17', to: '2026-12-23', prevFrom: '2026-12-10', prevTo: '2026-12-16' });
  });

  it('Google: день без строки внутри покрытия — ноль показов; вне покрытия — нет данных, итог не считается', () => {
    const s = stats();
    const inside = engineDays(s, 'google', '2026-12-17', '2026-12-19');
    expect(inside[1]).toMatchObject({ day: '2026-12-18', impressions: 0, state: 'known' });
    const w = periodWindow(s, 28)!;
    const p = enginePeriod(s, 'google', w);
    expect(p.current.complete).toBe(false);
    // Итог за доступные дни считается, плитка подписывает даты.
    expect(p.current.knownDays).toBeGreaterThan(0);
    expect(p.current.impressions).toBe(s.search.filter((r) => r.engine === 'google' && r.day >= w.from && r.day <= w.to).reduce((a, r) => a + r.impressions, 0));
  });

  it('Яндекс: пропуск внутри покрытия остаётся пропуском', () => {
    const s = stats();
    s.search = s.search.filter((r) => !(r.engine === 'yandex' && r.day === '2026-12-15'));
    const pts = engineDays(s, 'yandex', '2026-12-14', '2026-12-16');
    expect(pts[1]).toMatchObject({ day: '2026-12-15', state: 'missing', impressions: null });
    expect(totalsOf(pts).complete).toBe(false);
  });

  it('растущие и падающие Google: отрезки выбранной длины до последнего дня строк Google', () => {
    const g = movers(stats(), 'google', 'page', 7);
    expect(g.available).toBe(true);
    expect(g.window).toEqual({ from: '2026-12-19', to: '2026-12-25', prevFrom: '2026-12-12', prevTo: '2026-12-18', basis: 'selected' });
    expect(sortMovers(g.changes, 'clicks', 'rising').map((x) => [x.item, x.delta])).toEqual([['https://vedarai.ru/flights', 3]]);
    expect(sortMovers(g.changes, 'clicks', 'falling').map((x) => [x.item, x.delta])).toEqual([['https://vedarai.ru/map', -3]]);
  });

  it('растущие и падающие Яндекса: две последние доступные недели строк, а не общий период', () => {
    const y = movers(stats(), 'yandex', 'page', 7);
    expect(y.available).toBe(true);
    expect(y.window).toEqual({ from: '2026-12-14', to: '2026-12-20', prevFrom: '2026-12-07', prevTo: '2026-12-13', basis: 'selected' });
    const y28 = movers(stats(), 'yandex', 'query', 28);
    expect(y28.window).toEqual({ from: '2026-12-14', to: '2026-12-20', prevFrom: '2026-12-07', prevTo: '2026-12-13', basis: 'weeks' });
  });

  it('рост по показам считается отдельно от кликов', () => {
    const s = stats();
    s.items.push({ engine: 'google', dimension: 'page', day: '2026-12-22', item: 'https://vedarai.ru/safety', impressions: 300, clicks: 0, avg_position: 9 });
    const g = movers(s, 'google', 'page', 7);
    expect(sortMovers(g.changes, 'impressions', 'rising').map((x) => x.item)).toContain('https://vedarai.ru/safety');
    expect(sortMovers(g.changes, 'clicks', 'rising').map((x) => x.item)).not.toContain('https://vedarai.ru/safety');
  });

  it('переходы из ИИ: до последнего полного дня Метрики, сегодняшний день не входит', () => {
    const s = { ...stats(), today: '2026-12-27' };
    const r = referralPeriod(s, 7);
    expect(r.window).toEqual({ days: 7, from: '2026-12-20', to: '2026-12-26', prevFrom: '2026-12-13', prevTo: '2026-12-19' });
    expect(r.visits).toBe(1);
    expect(r.previous).toBe(0);
  });

  it('покрытие: скользящее окно расширяет накопленное, разрыв не объявляет пропущенные дни известными', () => {
    expect(mergeCoverage({ from: '2026-12-01', to: '2026-12-14' }, { from: '2026-12-07', to: '2026-12-20' })).toEqual({ from: '2026-12-01', to: '2026-12-20', gap: false });
    expect(mergeCoverage({ from: '2026-12-01', to: '2026-12-14' }, { from: '2026-12-15', to: '2026-12-28' })).toEqual({ from: '2026-12-01', to: '2026-12-28', gap: false });
    expect(mergeCoverage({ from: '2026-12-01', to: '2026-12-10' }, { from: '2026-12-15', to: '2026-12-28' })).toEqual({ from: '2026-12-15', to: '2026-12-28', gap: true });
    expect(mergeCoverage({ from: '2026-12-15', to: '2026-12-28' }, { from: '2026-12-01', to: '2026-12-10' })).toEqual({ from: '2026-12-15', to: '2026-12-28', gap: true });
    expect(mergeCoverage({ from: '2026-11-18', to: '2026-12-25' }, { from: '2026-12-20', to: '2026-12-22' })).toEqual({ from: '2026-11-18', to: '2026-12-25', gap: false });
  });

  it('сервер отдаёт готовые списки без сырых строк', () => {
    const b = buildMovers(stats());
    expect(b.yandex.page['7'].window?.to).toBe('2026-12-20');
  });
});

describe('сводка на экране', () => {
  it('период, плитки с кликами по умолчанию, «нет данных» вместо нуля, переключатели', () => {
    render(<AnalyticsSummary daily={{ ok: true, data: stats() }} aiRows={[]} tasksTotal={32} />);
    const dates = document.querySelector('[data-summary="search-dates"]') as HTMLElement;
    expect(dates.textContent).toContain('Google: 19.12–25.12, сравнение с 12.12–18.12');
    expect(document.querySelector('[data-summary="period-dates"]')).toBeNull();
    expect(screen.getByRole('link', { name: 'К задачам · 32' }).getAttribute('href')).toBe('#seo-geo-tasks');
    const search = document.querySelector('[data-summary="search"]') as HTMLElement;
    const clicks = within(search).getByRole('button', { name: /^Клики/ });
    expect(clicks.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: '28 дней' }));
    // 28 дней у Google покрыты не целиком: плитки считают доступные дни и подписывают даты.
    expect((document.querySelector('[data-summary="tiles-partial"]') as HTMLElement).textContent).toContain('доступно 16 из 28 дней');
    fireEvent.click(screen.getByRole('button', { name: '7 дней' }));
    fireEvent.click(within(search).getByRole('button', { name: 'Яндекс' }));
    expect(within(search).getByRole('button', { name: /^Клики/ }).textContent).toContain('7');
  });
});

describe('вспомогательные проверки покрытия', () => {
  it('разрыв сохраняет оба отрезка, пропуск между ними не становится известным', async () => {
    const { mergeSpans, inCoverage, spanCovered } = await import('@/lib/seo-geo/daily');
    const spans = mergeSpans([{ from: '2026-11-18', to: '2026-12-10' }], { from: '2026-12-15', to: '2026-12-28' });
    expect(spans).toEqual([{ from: '2026-11-18', to: '2026-12-10' }, { from: '2026-12-15', to: '2026-12-28' }]);
    const cov = { from: '2026-12-15', to: '2026-12-28', note: null, spans };
    expect(inCoverage(cov, '2026-12-05')).toBe(true);
    expect(inCoverage(cov, '2026-12-12')).toBe(false);
    expect(spanCovered(cov, '2026-12-08', '2026-12-16')).toBe(false);
    expect(mergeSpans(spans, { from: '2026-12-11', to: '2026-12-14' })).toEqual([{ from: '2026-11-18', to: '2026-12-28' }]);
  });
});

describe('режим «Оба» и подписи', () => {
  it('в «Оба» даты списка сравниваются с общими датами карточки поиска', () => {
    render(<AnalyticsSummary daily={{ ok: true, data: stats() }} aiRows={[]} tasksTotal={null} />);
    const search = document.querySelector('[data-summary="search"]') as HTMLElement;
    // Google: список страниц 19.12–25.12 совпадает с датами Google.
    expect(document.querySelector('[data-summary="movers-dates"]')).toBeNull();
    fireEvent.click(within(search).getByRole('button', { name: 'Оба' }));
    expect((document.querySelector('[data-summary="search-dates"]') as HTMLElement).textContent).toContain('Общие даты: 17.12–23.12');
    const note = document.querySelector('[data-summary="movers-dates"]') as HTMLElement | null;
    expect(note?.textContent).toContain('Google, 19.12–25.12');
    expect(within(search).getByRole('button', { name: /^Позиция · Google/ })).toBeTruthy();
    expect(within(search).queryByRole('button', { name: /^Средняя позиция/ })).toBeNull();
  });
});

describe('плитки за доступные дни', () => {
  it('итог неполного периода — сумма известных дней, отрезки подписи разделены пропусками', async () => {
    const { knownSpans } = await import('@/lib/seo-geo/daily');
    const s = stats();
    s.search = s.search.filter((r) => !(r.engine === 'yandex' && r.day === '2026-12-15'));
    const pts = engineDays(s, 'yandex', '2026-12-13', '2026-12-17');
    const t = totalsOf(pts);
    expect(t.complete).toBe(false);
    expect(t.knownDays).toBe(4);
    expect(t.impressions).toBe(200);
    expect(knownSpans(pts)).toEqual([{ from: '2026-12-13', to: '2026-12-14' }, { from: '2026-12-16', to: '2026-12-17' }]);
    const none = totalsOf(engineDays(s, 'google', '2026-10-01', '2026-10-05'));
    expect(none.knownDays).toBe(0);
    expect(none.impressions).toBeNull();
  });

  it('Google за 90 дней: плитки показывают итог доступных дней с датами и без сравнения', () => {
    render(<AnalyticsSummary daily={{ ok: true, data: stats() }} aiRows={[]} tasksTotal={null} />);
    fireEvent.click(screen.getByRole('button', { name: '90 дней' }));
    const search = document.querySelector('[data-summary="search"]') as HTMLElement;
    const note = document.querySelector('[data-summary="tiles-partial"]') as HTMLElement;
    expect(note.textContent).toContain('Плитки посчитаны за 10.12–25.12: доступно 16 из 90 дней');
    const clicks = within(search).getByRole('button', { name: /^Клики/ });
    expect(clicks.textContent).not.toContain('нет данных');
    expect(clicks.textContent).toContain('30');
    expect(search.textContent).not.toContain('прошлый период: нет данных');
  });

  it('полный период: плитки и сравнение как раньше, подписи о доступных днях нет', () => {
    render(<AnalyticsSummary daily={{ ok: true, data: stats() }} aiRows={[]} tasksTotal={null} />);
    expect(document.querySelector('[data-summary="tiles-partial"]')).toBeNull();
    const search = document.querySelector('[data-summary="search"]') as HTMLElement;
    expect(within(search).getByRole('button', { name: /^Клики/ }).textContent).toContain('14');
  });
});

describe('верхняя строка дат и сравнение плиток', () => {
  it('если плитки не сравниваются, верхняя строка не называет период сравнения', () => {
    render(<AnalyticsSummary daily={{ ok: true, data: stats() }} aiRows={[]} tasksTotal={null} />);
    const dates = () => (document.querySelector('[data-summary="search-dates"]') as HTMLElement).textContent ?? '';
    expect(dates()).toContain('сравнение с');
    fireEvent.click(screen.getByRole('button', { name: '90 дней' }));
    expect(document.querySelector('[data-summary="tiles-partial"]')).not.toBeNull();
    expect(dates()).toContain('Google: 27.09–25.12');
    expect(dates()).not.toContain('сравнение с');
    const search = document.querySelector('[data-summary="search"]') as HTMLElement;
    fireEvent.click(within(search).getByRole('button', { name: 'Оба' }));
    expect(dates()).toContain('Общие даты:');
    expect(dates()).not.toContain('сравнение с');
  });
});
