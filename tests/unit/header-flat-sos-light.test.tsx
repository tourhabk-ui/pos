/**
 * Чистая шапка карточки тура (макет Эскиза v2, слово владельца 12.12.2026):
 * плоская синяя полоса и светлая «SOS · 112» — белая, красная обводка, 44 px.
 *
 * Без `flat` шапка и SOS прежние (header-over-photo, sos-always-reachable):
 * на других страницах ничего не меняется. Поведение SOS то же — ссылка на /sos
 * через EmergencyAction, офлайн-ветка не тронута.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, cleanup, within } from '@testing-library/react';
import React from 'react';

vi.mock('next/navigation', () => ({
  usePathname: () => '/catalog/tours/100',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));

import { Header } from '@/components/layout/Header';
import { EmergencyAction } from '@/components/shared/EmergencyAction';

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ ok: false, json: () => Promise.resolve(null) })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function sosOf(container: HTMLElement): HTMLAnchorElement {
  const all = container.querySelectorAll('a[data-emergency-action]');
  expect(all.length, 'в шапке ровно одна SOS').toBe(1);
  return all[0] as HTMLAnchorElement;
}

describe('светлая «SOS · 112»', () => {
  it('в плоской шапке: белая, красная обводка 2 px, текст красный, 44 px, ведёт на /sos', () => {
    const { container } = render(<Header overPhoto={false} flat />);
    const sos = sosOf(container);
    expect(sos.textContent).toBe('SOS · 112');
    expect(sos.getAttribute('href')).toBe('/sos');
    expect(sos.getAttribute('aria-label')).toBe('SOS · 112 — экстренная помощь');
    expect(sos.style.background).toMatch(/#fff|255,\s*255,\s*255/i);
    expect(sos.style.border).toMatch(/^2px solid/);
    expect(sos.style.border).toMatch(/#e11d2e|225,\s*29,\s*46/i);
    expect(sos.style.color).toMatch(/#c8102e|200,\s*16,\s*46/i);
    expect(sos.style.height).toBe('44px');
    expect(sos.style.minWidth).toBe('44px');
    expect(sos.style.minHeight).toBe('44px');
    // Заливки красным нет: фон белый, не --danger.
    expect(sos.style.background).not.toContain('--danger');
  });

  it('без flat шапка прежняя, а SOS — та же светлая «SOS · 112» (единый вид, 14.12)', () => {
    const { container } = render(<Header />);
    const sos = sosOf(container);
    expect(sos.textContent).toBe('SOS · 112');
    expect(sos.getAttribute('href')).toBe('/sos');
    expect(sos.style.background).toMatch(/#fff|255,\s*255,\s*255/i);
    expect(container.querySelector('header')?.hasAttribute('data-header-flat')).toBe(false);
  });

  it('light у плитки и таба ничего не меняет (только шапка)', () => {
    const { container } = render(<EmergencyAction variant="field" light />);
    const a = container.querySelector('a[data-emergency-action]') as HTMLAnchorElement;
    expect(a.textContent).toBe('SOS');
    expect(a.style.background).toBe('var(--danger)');
  });
});

describe('плоская шапка', () => {
  it('52 px (44 + 2×4), сплошной --header-bg без градиента, слово «Ведар» видно', () => {
    const { container } = render(<Header overPhoto={false} flat />);
    const header = container.querySelector('header') as HTMLElement;
    expect(header.hasAttribute('data-header-flat')).toBe(true);
    expect(header.style.background).toBe('var(--header-bg)');
    expect(header.style.padding).toMatch(/\+ 4px\) var\(--header-gutter\) 4px/);
    expect(within(header).getByText('Ведар').className).toContain('truncate');
  });

  it('на телефоне остаются поиск, SOS и «Ещё»; тема, гео и вход скрыты на <768, но в разметке', () => {
    const { container } = render(<Header overPhoto={false} flat />);
    const hidden = container.querySelectorAll('span.hidden.md\\:contents');
    expect(hidden.length).toBe(3);
    expect(container.querySelector('button[aria-label^="Поиск"]')?.closest('span.hidden')).toBeNull();
    expect(container.querySelector('a[aria-label^="Ещё"]')?.closest('span.hidden')).toBeNull();
    expect(container.querySelector('a[data-emergency-action]')?.closest('span.hidden')).toBeNull();
  });
});
