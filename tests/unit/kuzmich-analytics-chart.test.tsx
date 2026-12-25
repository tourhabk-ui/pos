// @vitest-environment jsdom
/**
 * График «Сообщения людей по дням» в аналитике Кузьмича (слово владельца 25.12:
 * «Да, отдавай Фло в PR с этими цветами и доработкой графика»): контрастные
 * цвета каналов, столбик 96 px, зазор только между ненулевыми сегментами,
 * сумма за день над столбиком — видна с телефона без hover.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { render, screen, cleanup } from '@testing-library/react';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const DATA = {
  channels: {
    telegram: { chats: 3, msgs: 4, last: '2026-12-22T09:00:00Z' },
    max: { chats: 1, msgs: 2, last: '2026-12-22T09:00:00Z' },
    whatsapp: { chats: 1, msgs: 1, last: '2026-12-20T09:00:00Z' },
    web: { chats: 19, msgs: 24, last: '2026-12-21T10:00:00Z' },
    widget: { chats: 1, msgs: 2, last: '2026-12-01T10:00:00Z' },
    a2a: { chats: 7, msgs: 9, last: '2026-12-22T01:00:00Z' },
    probes: { web: 0, a2a: 0 },
  },
  trend: [
    { day: '21.12', telegram: 0, max: 0, web: 3, widget: 2, whatsapp: 0 },
    { day: '22.12', telegram: 4, max: 2, web: 1, widget: 0, whatsapp: 0 },
    { day: '23.12', telegram: 0, max: 0, web: 0, widget: 0, whatsapp: 0 },
  ],
  memory: null, topActivities: [], utmSources: [], failed: [] as string[],
};

async function show() {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => DATA })));
  const { default: Page } = await import('@/app/hub/admin/ai-usage/_KuzmichAnalyticsClient');
  const view = render(React.createElement(Page));
  await screen.findByText('Сообщения людей по дням');
  return view.container;
}

const column = (c: HTMLElement, day: string) =>
  c.querySelector('[title^="' + day + ':"]') as HTMLElement;

describe('график «Сообщения людей по дням»', () => {
  it('у каналов контрастные цвета из ТЗ', async () => {
    const c = await show();
    const legend = screen.getByText('Сообщения людей по дням').closest('.ds-card') as HTMLElement;
    const swatch = (label: string) =>
      (Array.from(legend.querySelectorAll('span')).find((s) => s.textContent === label && s.className.includes('gap-1.5'))
        ?.querySelector('span') as HTMLElement).style.background;
    expect(swatch('Telegram')).toBe('rgb(37, 150, 232)');
    expect(swatch('MAX')).toBe('rgb(224, 122, 47)');
    expect(swatch('Сайт')).toBe('rgb(22, 163, 74)');
    expect(swatch('Виджеты партнёров')).toBe('rgb(139, 92, 246)');
    const mark = (id: string) => (c.querySelector('[data-channel="' + id + '"] th [style]') as HTMLElement).style.color;
    expect(mark('a2a')).toBe('rgb(100, 116, 139)');
    expect(mark('whatsapp')).toBe('rgb(13, 148, 136)');
  });

  it('столбик 96 px с зазором 1 px, рисуются только ненулевые сегменты', async () => {
    const c = await show();
    const bar = column(c, '21.12').querySelector('[style*="height: 96px"]') as HTMLElement;
    expect(bar).toBeTruthy();
    expect(bar.className).toContain('gap-[1px]');
    expect(Array.from(bar.querySelectorAll('[data-seg]')).map((s) => s.getAttribute('data-seg'))).toEqual(['web', 'widget']);
    const bar2 = column(c, '22.12').querySelector('[style*="height: 96px"]') as HTMLElement;
    expect(Array.from(bar2.querySelectorAll('[data-seg]')).map((s) => s.getAttribute('data-seg'))).toEqual(['telegram', 'max', 'web']);
    expect(c.querySelector('[style*="height: 64px"]')).toBeNull();
  });

  it('сумма за день стоит над столбиком, при нуле — «0»', async () => {
    const c = await show();
    const total = (day: string) => c.querySelector('[data-day-total="' + day + '"]') as HTMLElement;
    expect(total('21.12').textContent?.trim()).toBe('5');
    expect(total('22.12').textContent?.trim()).toBe('7');
    expect(total('23.12').textContent?.trim()).toBe('0');
    for (const cls of ['text-[10px]', 'text-[var(--text-muted)]', 'tabular-nums']) {
      expect(total('21.12').className).toContain(cls);
    }
    // Подпись идёт перед столбиком в колонке.
    const col = column(c, '21.12');
    expect(col.firstElementChild).toBe(total('21.12'));
  });
});
