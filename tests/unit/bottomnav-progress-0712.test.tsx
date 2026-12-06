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

import BottomNav, { NAV_PROGRESS_MAX_MS } from '@/components/shared/BottomNav';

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
    expect(b!.textContent?.replace(/@media[\s\S]*/, '').trim()).toBe('');
    expect((b!.firstElementChild as HTMLElement).style.background).toMatch(/#006CE4|rgb\(0, 108, 228\)/i);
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
