// @vitest-environment jsdom
/**
 * Графики журнала замеров /hub/admin/seo-geo: реальные замеры 26–27.12.2026
 * (прочитаны GET /api/admin/seo-geo), несопоставимое — на разных панелях,
 * «не измерено» — пропуск, а не ноль.
 */
import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import MeasurementCharts from '@/app/hub/admin/seo-geo/_MeasurementCharts';
import { accumulatedDays, buildAiCharts, buildSearchCharts, splitAiAnswers } from '@/lib/seo-geo/charts';
import type { ChartMeasurementRow, MeasurementRow } from '@/lib/seo-geo/types';

afterEach(cleanup);

const base: MeasurementRow = {
  id: 0, kind: 'search', measured_on: '2026-12-26', engine: 'google', lang: null, question_set_sha256: null, capture_path: '',
  repeats: null, web_search: null, model: null, location_note: null, window_days: null, status: 'measured', status_reason: null,
  impressions: null, clicks: null, avg_position: null, answers_total: null, cited_domain: null, cited_link: null, brand_name_only: null,
  questions_total: null, questions_any: null, questions_all: null, wilson_low: null, wilson_high: null, source_routine: 'test',
};
const row = (r: Partial<ChartMeasurementRow>): ChartMeasurementRow => ({ ...base, ai_nonbrand: null, ai_brand: null, ...r });

const YANDEX_HISTORY = 'API Яндекс Вебмастера: итоги search-queries/all/history, строки query-analytics/list';
const ARENA = { kind: 'ai' as const, lang: 'ru', question_set_sha256: '37f79d3b' + 'a'.repeat(56), capture_path: 'Arena Search (arena.ai/search)', repeats: 1, web_search: true };

/** Снимок прода 26.12.2026 (вечер): 8 замеров. */
const REAL: ChartMeasurementRow[] = [
  row({ id: 10, kind: 'search', measured_on: '2026-12-27', engine: 'yandex', window_days: 90, capture_path: YANDEX_HISTORY, impressions: 15415, clicks: 234 }),
  row({ id: 4, kind: 'ai', measured_on: '2026-12-26', engine: 'alisa', lang: 'ru', question_set_sha256: '844a0c59' + 'b'.repeat(56), capture_path: 'Алиса веб-интерфейс (alice.yandex.ru)', repeats: 1, web_search: true, location_note: 'Профиль Яндекс', answers_total: 10, cited_domain: 1, questions_total: 10, ai_nonbrand: { answered: 10, cited: 1 }, ai_brand: { answered: 0, cited: 0 } }),
  row({ id: 7, ...ARENA, engine: 'arena-claude', answers_total: 5, cited_domain: 1, questions_total: 5, ai_nonbrand: { answered: 4, cited: 0 }, ai_brand: { answered: 1, cited: 1 } }),
  row({ id: 6, ...ARENA, engine: 'arena-gemini', answers_total: 5, cited_domain: 1, questions_total: 5, ai_nonbrand: { answered: 4, cited: 0 }, ai_brand: { answered: 1, cited: 1 } }),
  row({ id: 5, ...ARENA, engine: 'arena-gpt', answers_total: 5, cited_domain: 1, questions_total: 5, ai_nonbrand: { answered: 4, cited: 0 }, ai_brand: { answered: 1, cited: 1 } }),
  row({ id: 8, ...ARENA, engine: 'arena-grok', repeats: null, web_search: null, status: 'not_measured', status_reason: 'В списке из 14 Search-моделей arena.ai/search на 26.12.2026 нет моделей Grok' }),
  row({ id: 2, kind: 'search', measured_on: '2026-12-26', engine: 'google', window_days: 28, capture_path: 'Google Search Console API, query_search_analytics', impressions: 13183, clicks: 145 }),
  row({ id: 1, kind: 'search', measured_on: '2026-12-26', engine: 'yandex', capture_path: 'API Яндекс Вебмастера, популярные запросы', status: 'not_measured', status_reason: 'Яндекс отдал пустой список популярных запросов; показы сайта при этом были, ноль снят' }),
];

describe('данные графиков', () => {
  it('брендовый вопрос отделяется от остальных', () => {
    const split = splitAiAnswers({ answers: [
      { question: 'туры на Камчатке', outcome: 'answered', cited: false },
      { question: 'что такое Ведар Камчатка vedarai.ru', outcome: 'answered', cited: true },
      { question: 'ИИ-гид по Камчатке', outcome: 'could_not_ask', cited: null },
    ] });
    expect(split).toEqual({ nonbrand: { answered: 1, cited: 0 }, brand: { answered: 1, cited: 1 } });
    expect(splitAiAnswers(null)).toBeNull();
  });

  it('поиск: окна 28 и 90 дней — разные панели, ложный ноль Яндекса не становится нулём', () => {
    const { panels, skipped } = buildSearchCharts(REAL, 'impressions');
    expect(panels).toHaveLength(2);
    expect(panels.map((p) => p.series.map((s) => s.key))).toEqual([['yandex'], ['google']]);
    expect(panels[0].series[0].points[0].value).toBe(15415);
    expect(panels[1].series[0].points[0].value).toBe(13183);
    expect(skipped.map((s) => s.id)).toEqual([1]);
    expect(buildSearchCharts(REAL, 'clicks').panels.map((p) => p.series[0].points[0].value)).toEqual([234, 145]);
  });

  it('поиск: одно окно и способ — Google и Яндекс рядом, «не измерено» рвёт ряд без нуля', () => {
    const same = 'одно окно';
    const rows = [
      row({ id: 1, engine: 'google', measured_on: '2026-12-24', window_days: 28, capture_path: same, impressions: 100, clicks: 3 }),
      row({ id: 2, engine: 'yandex', measured_on: '2026-12-24', window_days: 28, capture_path: same, impressions: 200, clicks: 5 }),
      row({ id: 3, engine: 'yandex', measured_on: '2026-12-25', window_days: null, capture_path: same, status: 'not_measured', status_reason: 'сбой' }),
      row({ id: 4, engine: 'google', measured_on: '2026-12-26', window_days: 28, capture_path: same, impressions: 120, clicks: 4 }),
      row({ id: 5, engine: 'yandex', measured_on: '2026-12-26', window_days: 28, capture_path: same, impressions: 210, clicks: 6 }),
    ];
    const { panels } = buildSearchCharts(rows, 'impressions');
    expect(panels).toHaveLength(1);
    expect(panels[0].days).toEqual(['2026-12-24', '2026-12-25', '2026-12-26']);
    const yandex = panels[0].series.find((s) => s.key === 'yandex')!;
    expect(yandex.points.map((p) => [p.state, p.value])).toEqual([['value', 200], ['not_measured', null], ['value', 210]]);
    expect(panels[0].series.find((s) => s.key === 'google')!.points[1].state).toBe('missing');
  });

  it('ИИ: разные наборы вопросов — разные панели; брендовые вопросы не смешаны с остальными', () => {
    const nb = buildAiCharts(REAL, 'nonbrand');
    expect(nb.panels).toHaveLength(2);
    const arena = nb.panels.find((p) => p.note.includes('37f79d3b'))!;
    expect(arena.series.map((s) => s.label)).toEqual(['Arena GPT', 'Arena Gemini', 'Arena Claude', 'Arena Grok']);
    expect(arena.series.slice(0, 3).map((s) => [s.points[0].cited, s.points[0].total])).toEqual([[0, 4], [0, 4], [0, 4]]);
    expect(arena.series[3].points[0]).toMatchObject({ state: 'not_measured', value: null });
    const alisa = nb.panels.find((p) => p.note.includes('844a0c59'))!;
    expect(alisa.series[0].points[0]).toMatchObject({ cited: 1, total: 10, value: 10 });
    const brand = buildAiCharts(REAL, 'brand');
    expect(brand.panels.find((p) => p.note.includes('37f79d3b'))!.series[0].points[0]).toMatchObject({ cited: 1, total: 1, value: 100 });
    expect(brand.panels.find((p) => p.note.includes('844a0c59'))!.series[0].points[0].state).toBe('no_total');
  });

  it('подпись накопленных дней со склонением', () => {
    expect(accumulatedDays(1)).toBe('Накоплен 1 день — линия тренда появится с 3-го дня');
    expect(accumulatedDays(2)).toBe('Накоплено 2 дня — линия тренда появится с 3-го дня');
    expect(accumulatedDays(5)).toBe('Накоплено 5 дней — линия тренда появится с 3-го дня');
    expect(accumulatedDays(21)).toBe('Накоплен 21 день — линия тренда появится с 3-го дня');
  });
});

describe('графики на экране', () => {
  it('реальные данные: столбики, переключатель показов и кликов, чипы ИИ', () => {
    render(<MeasurementCharts rows={REAL} charts={{ ok: true, data: REAL }} />);
    const search = document.querySelector('[data-chart="search"]') as HTMLElement;
    expect(within(search).getByRole('button', { name: 'Показы' }).getAttribute('aria-pressed')).toBe('true');
    expect(within(search).getByText('15 415')).toBeTruthy();
    expect(within(search).getByText('13 183')).toBeTruthy();
    // Технические подписи и пропуски — только в свёрнутом «Подробнее».
    const searchDetails = search.querySelector('details')!;
    expect(searchDetails.open).toBe(false);
    expect(searchDetails.textContent).toContain('Не на графике: Яндекс, 26.12.2026 — не измерено');
    expect(within(search).getAllByText('Накоплен 1 день — линия тренда появится с 3-го дня')).toHaveLength(1);
    expect(within(search).getByText('За 90 дней')).toBeTruthy();
    expect(within(search).getByText('За 28 дней')).toBeTruthy();
    const searchMain = search.cloneNode(true) as HTMLElement;
    searchMain.querySelectorAll('details').forEach((d) => d.remove());
    expect(searchMain.textContent).not.toMatch(/API|query_search_analytics|search-queries|показы 15/);
    // Число над столбиком не повторяется в легенде.
    expect(within(search).getAllByText('15 415')).toHaveLength(1);
    fireEvent.click(within(search).getByRole('button', { name: 'Клики' }));
    expect(within(search).getByText('234')).toBeTruthy();
    expect(within(search).getByText('145')).toBeTruthy();

    const ai = document.querySelector('[data-chart="ai"]') as HTMLElement;
    // На столбиках имя и число ряда подписаны один раз — под столбиком и над ним, без чипов-легенды.
    expect(within(ai).queryByRole('button', { name: /Arena GPT/ })).toBeNull();
    expect(within(ai).getAllByText('Arena GPT')).toHaveLength(1);
    expect(within(ai).getAllByText('1 / 10')).toHaveLength(1);
    expect(within(ai).getByText('Arena Grok')).toBeTruthy();
    expect(ai.textContent).toContain('не замерялось');
    expect(ai.textContent).not.toContain('1 / 5');
    const aiMain = ai.cloneNode(true) as HTMLElement;
    aiMain.querySelectorAll('details').forEach((d) => d.remove());
    expect(aiMain.textContent).not.toMatch(/набор вопросов [0-9a-f]{8}|Профиль Яндекс|прогонов/);
    expect(ai.querySelector('details')!.textContent).toContain('набор вопросов 37f79d3b');
    fireEvent.click(within(ai).getByRole('button', { name: 'Брендовые' }));
    // Брендовые вопросы считаются отдельно: у Arena 1 из 1, у Алисы брендовых вопросов не было.
    expect(within(ai).getAllByText('1 / 1')).toHaveLength(3);
    expect(within(ai).getByText('брендовых вопросов не было')).toBeTruthy();
    expect(within(ai).queryByText('1 / 10')).toBeNull();
  });

  it('чип легенды скрывает ряд линии', () => {
    const rows = ['2026-12-24', '2026-12-25', '2026-12-26'].flatMap((day, i) => [
      row({ id: 30 + i, ...ARENA, measured_on: day, engine: 'arena-gpt', ai_nonbrand: { answered: 4, cited: i }, ai_brand: { answered: 1, cited: 1 } }),
      row({ id: 40 + i, ...ARENA, measured_on: day, engine: 'arena-claude', ai_nonbrand: { answered: 4, cited: 1 }, ai_brand: { answered: 1, cited: 0 } }),
    ]);
    render(<MeasurementCharts rows={rows} charts={{ ok: true, data: rows }} />);
    const ai = document.querySelector('[data-chart="ai"]') as HTMLElement;
    const chip = within(ai).getByRole('button', { name: 'Arena GPT' });
    fireEvent.click(chip);
    expect(chip.getAttribute('aria-pressed')).toBe('false');
    const arenaPanel = chip.parentElement!.parentElement!;
    expect(chip.getAttribute('aria-pressed')).toBe('false');
    expect(arenaPanel.querySelectorAll('circle')).toHaveLength(3);
  });

  it('с 3-го дня — линия SVG, пропуск без точки и не на нуле', () => {
    const same = 'одно окно';
    const rows = ['2026-12-24', '2026-12-25', '2026-12-26'].flatMap((day, i) => [
      row({ id: 10 + i, engine: 'google', measured_on: day, window_days: 28, capture_path: same, impressions: 100 + i, clicks: 1 }),
      i === 1
        ? row({ id: 20 + i, engine: 'yandex', measured_on: day, capture_path: same, status: 'not_measured', status_reason: 'сбой' })
        : row({ id: 20 + i, engine: 'yandex', measured_on: day, window_days: 28, capture_path: same, impressions: 200 + i, clicks: 2 }),
    ]);
    render(<MeasurementCharts rows={rows} charts={{ ok: true, data: rows }} />);
    const search = document.querySelector('[data-chart="search"]') as HTMLElement;
    const svg = search.querySelector('svg')!;
    expect(svg).toBeTruthy();
    // Google — 3 точки, Яндекс — 2: день «не измерено» точки не получает.
    expect(svg.querySelectorAll('circle')).toHaveLength(5);
    expect(svg.querySelectorAll('polyline')).toHaveLength(1);
    expect(search.textContent).not.toContain('линия тренда появится');
  });
});
