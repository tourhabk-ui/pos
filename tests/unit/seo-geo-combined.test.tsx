// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import AnalyticsSummary from '@/app/hub/admin/seo-geo/_AnalyticsSummary';
import { combinedPeriods } from '@/lib/seo-geo/combined';
import { dayRange, enginePeriod, engineWindow, periodWindow } from '@/lib/seo-geo/daily';
import type { DailyStats } from '@/lib/seo-geo/daily-types';

afterEach(cleanup);

/** Весь итог периода кладём в последний день: так легко проверить суммы и изменения. */
function data(): DailyStats {
  const s: DailyStats = {
    search: [
      ...dayRange('2026-12-17', '2026-12-31').map((day) => ({ engine: 'google' as const, day, impressions: 0, clicks: 0 as number | null, avg_position: null as number | null })),
      ...dayRange('2026-12-17', '2026-12-30').map((day) => ({ engine: 'yandex' as const, day, impressions: 0, clicks: 0 as number | null, avg_position: null as number | null })),
    ],
    ai_referrals: [],
    coverage: [
      { source_key: 'google', coverage_from: '2026-12-17', coverage_to: '2026-12-31', note: null },
      { source_key: 'yandex', coverage_from: '2026-12-17', coverage_to: '2026-12-30', note: null },
    ],
  };
  const set = (engine: string, day: string, clicks: number | null, impressions: number, pos: number | null) => {
    const row = s.search.find((r) => r.engine === engine && r.day === day)!;
    Object.assign(row, { clicks, impressions, avg_position: pos });
  };
  set('google', '2026-12-23', 29, 2461, 11.8);
  set('google', '2026-12-30', 41, 5780, 18.8);
  set('google', '2026-12-31', 500, 9000, 3);
  set('yandex', '2026-12-23', 110, 8000, 9);
  set('yandex', '2026-12-30', 98, 9211, 7.4);
  return s;
}

function calc(s = data()) {
  const w = periodWindow(s, 7)!;
  return combinedPeriods(enginePeriod(s, 'google', w), enginePeriod(s, 'yandex', w));
}

const norm = (v: string | null | undefined) => (v ?? '').replace(/\u00a0|\u202f/g, ' ');

describe('режим «Оба»: сумма поисковиков', () => {
  it('складывает клики и показы за общие даты и считает изменение по суммам', () => {
    const r = calc();
    expect(r.current.clicks).toBe(139);
    expect(r.current.impressions).toBe(14991);
    expect(r.previous.clicks).toBe(139);
    expect(r.previous.impressions).toBe(10461);
    expect(r.delta.clicks).toBe(0);
    expect(r.delta.impressions).toBe(4530);
  });

  it('CTR считает по суммам, а не как среднее двух CTR', () => {
    const r = calc();
    expect(r.current.ctr).toBeCloseTo(139 / 14991, 10);
    expect(r.previous.ctr).toBeCloseTo(139 / 10461, 10);
    expect(r.delta.ctr).toBeCloseTo(139 / 14991 - 139 / 10461, 10);
  });

  it('отрицательное изменение: сумма текущего минус сумма прошлого', () => {
    const s = data();
    s.search.find((r) => r.engine === 'yandex' && r.day === '2026-12-30')!.clicks = 50;
    expect(calc(s).delta.clicks).toBe(91 - 139);
  });

  it('не превращает отсутствующие данные в ноль', () => {
    const s = data();
    s.coverage = s.coverage.filter((c) => c.source_key !== 'yandex');
    s.search = s.search.filter((r) => r.engine !== 'yandex');
    const w = engineWindow(s, 'google', 7)!;
    const r = combinedPeriods(enginePeriod(s, 'google', w), enginePeriod(s, 'yandex', w));
    expect(r.current).toEqual({ complete: false, clicks: null, impressions: null, ctr: null });
    expect(r.delta).toEqual({ clicks: null, impressions: null, ctr: null });

    const noClicks = data();
    noClicks.search.find((r) => r.engine === 'yandex' && r.day === '2026-12-30')!.clicks = null;
    expect(calc(noClicks).current.clicks).toBeNull();
    expect(calc(noClicks).current.ctr).toBeNull();
    expect(calc(noClicks).current.impressions).toBe(14991);
  });

  it('неполный период показывает известные суммы без сравнения', () => {
    const s = data();
    s.search = s.search.filter((r) => !(r.engine === 'yandex' && r.day === '2026-12-26'));
    const r = calc(s);
    expect(r.current.complete).toBe(false);
    expect(r.current.clicks).toBe(139);
    expect(r.delta).toEqual({ clicks: null, impressions: null, ctr: null });
    render(<AnalyticsSummary daily={{ ok: true, data: s }} aiRows={[]} tasksTotal={null} />);
    const search = document.querySelector('[data-summary="search"]') as HTMLElement;
    fireEvent.click(within(search).getByRole('button', { name: 'Оба' }));
    expect(search.querySelector('[data-summary="tiles-partial"]')?.textContent).toContain('Яндекс');
    // Позиция Google по-прежнему сравнивается, поэтому даты сравнения остаются видны.
    expect(search.querySelector('[data-summary="search-dates"]')?.textContent).toContain('сравнение с 17.12–23.12');
    expect(norm(search.querySelector('[data-summary="position-google"]')?.textContent)).toBe('Google 18,8↑ 7 · хуже');
    expect(norm(within(search).getByRole('button', { name: /^Клики/ }).textContent)).toBe('Клики · всего139');
  });

  it('нулевые показы — CTR нет; нулевые клики — настоящий ноль', () => {
    const s = data();
    for (const r of s.search) Object.assign(r, { clicks: 0, impressions: 0, avg_position: null });
    expect(calc(s).current).toEqual({ complete: true, clicks: 0, impressions: 0, ctr: null });
  });

  it('экран: суммы в «Оба», позиции отдельно, график и режимы одного поисковика прежние', () => {
    render(<AnalyticsSummary daily={{ ok: true, data: data() }} aiRows={[]} tasksTotal={null} />);
    const search = document.querySelector('[data-summary="search"]') as HTMLElement;
    const tile = (name: RegExp) => norm(within(search).getByRole('button', { name }).textContent);
    const choose = (name: string) => fireEvent.click(within(search).getByRole('button', { name }));
    const google = tile(/^Клики/);
    expect(google).toContain('541');
    choose('Яндекс');
    const yandex = tile(/^Клики/);
    expect(yandex).toBe('Клики98↓ −12 (−11%)');
    expect(tile(/^Средняя позиция/)).toBe('Средняя позиция7,4↓ 1,6 · лучше');

    choose('Оба');
    expect(search.textContent).toContain('Сумма Google и Яндекса за общие даты');
    expect(search.textContent).not.toContain('Плитки —');
    expect(tile(/^Клики/)).toBe('Клики · всего139→ 0 (0%)');
    expect(tile(/^Показы/)).toBe('Показы · всего14 991↑ +4 530 (+43%)');
    expect(tile(/^CTR/)).toBe('CTR · всего0,9%↓ −0,4 п.п.');
    const googlePos = norm(search.querySelector('[data-summary="position-google"]')?.textContent);
    const yandexPos = norm(search.querySelector('[data-summary="position-yandex"]')?.textContent);
    expect(googlePos).toBe('Google 18,8↑ 7 · хуже');
    expect(yandexPos).toBe('Яндекс 7,4↓ 1,6 · лучше');
    const legend = Array.from(search.querySelectorAll('li')).map((li) => li.textContent);
    expect(legend).toEqual(['Google', 'Google, прошлый период', 'Яндекс', 'Яндекс, прошлый период']);
    fireEvent.click(within(search).getByRole('button', { name: /^CTR/ }));
    expect(search.querySelector('svg[role="img"]')?.getAttribute('aria-label')).toBe('CTR по дням');

    choose('Яндекс');
    expect(tile(/^Клики/)).toBe(yandex);
    choose('Google');
    expect(tile(/^Клики/)).toBe(google);
  });
});
