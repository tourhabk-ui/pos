// @vitest-environment jsdom
/**
 * /catalog без скелета (владелец 07.12, путь А): отклик на «Туры» даёт таб-бар
 * — вкладка подсвечивается сразу, сверху экрана полоса 2 px #006CE4 без
 * текста (Эскиз 07.12). Для вкладок со скелетом полосы нет — вид как раньше.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';

vi.mock('next/link', () => ({
  default: ({ href, children, onClick, ...rest }: { href: string; children: React.ReactNode; onClick?: (e: React.MouseEvent<HTMLAnchorElement>) => void }) => (
    <a href={href} {...rest} onClick={(e) => { onClick?.(e); e.preventDefault(); }}>{children}</a>
  ),
}));

import BottomNav, { NAV_PROGRESS_MAX_MS, NAV_PROGRESS_COLOR_DARK, NAV_PROGRESS_COLOR_LIGHT } from '@/components/shared/BottomNav';

afterEach(() => { cleanup(); vi.useRealTimers(); });

const bar = () => document.body.querySelector('[data-nav-progress]') as HTMLElement | null;
const color = (name: string) => (screen.getByRole('link', { name }) as HTMLElement).style.color;

describe('таб-бар: переход на /catalog без скелета', () => {
  it('нажали «Туры» — вкладка активна сразу и сверху полоса 2 px #006CE4', () => {
    render(<BottomNav activePath="/" />);
    expect(bar()).toBeNull();
    expect(color('Туры')).toBe('var(--text-secondary)');
    fireEvent.click(screen.getByRole('link', { name: 'Туры' }));
    expect(color('Туры')).toBe('var(--accent)');
    expect(color('Дом')).toBe('var(--text-secondary)');
    const b = bar();
    expect(b).toBeTruthy();
    expect(b!.style.position).toBe('fixed');
    expect(b!.style.top).toBe('0px');
    expect(b!.style.height).toBe('2px');
    expect([...b!.querySelectorAll('span')].map((n) => n.textContent).join('')).toBe('');
    // Цвет — в CSS по теме (Эскиз 07.12): белый на синей шапке светлой темы
    // (#006CE4 на #003580 — 2,34:1), #006CE4 на тёмной.
    expect(NAV_PROGRESS_COLOR_LIGHT).toBe('#FFFFFF');
    expect(NAV_PROGRESS_COLOR_DARK).toBe('#006CE4');
    expect(b!.querySelector('style')?.textContent).toMatch(/\.nav-progress > span:first-child \{ background: #FFFFFF; \}/);
    expect(b!.querySelector('style')?.textContent).toMatch(/\[data-theme="dark"\] \.nav-progress > span:first-child \{ background: #006CE4; \}/);
    // В портале у body — не внутри бара с backdrop-filter.
    expect(b!.closest('nav')).toBeNull();
  });

  it('вкладка со скелетом («Карта») — полосы нет, подсветка как раньше', () => {
    render(<BottomNav activePath="/" />);
    fireEvent.click(screen.getByRole('link', { name: 'Карта' }));
    expect(bar()).toBeNull();
    expect(color('Карта')).toBe('var(--text-secondary)');
    expect(color('Дом')).toBe('var(--accent)');
  });

  it('уже на /catalog — нажатие «Туры» полосу не включает', () => {
    render(<BottomNav activePath="/catalog" />);
    fireEvent.click(screen.getByRole('link', { name: 'Туры' }));
    expect(bar()).toBeNull();
  });

  it('отменённый переход полосу не вешает навсегда', () => {
    vi.useFakeTimers();
    render(<BottomNav activePath="/" />);
    fireEvent.click(screen.getByRole('link', { name: 'Туры' }));
    expect(bar()).toBeTruthy();
    act(() => { vi.advanceTimersByTime(NAV_PROGRESS_MAX_MS + 10); });
    expect(bar()).toBeNull();
  });
});
