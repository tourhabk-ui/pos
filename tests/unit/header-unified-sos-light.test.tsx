/**
 * Единая светлая «SOS · 112» во всех шапках, как в чистой шапке тура #003580:
 * белая, красная обводка 2 px, красный текст, 44 px. И в плоской шапке, и в
 * обычной (/park/*, /articles/zima, /kogda-ehat-na-kamchatku и др.), и поверх
 * фото (главная). Ссылка ведёт на /sos, как и раньше; вид шапки не меняется.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import React from 'react';

let currentPath = '/';
vi.mock('next/navigation', () => ({
  usePathname: () => currentPath,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));

import { Header } from '@/components/layout/Header';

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

function expectLight(sos: HTMLAnchorElement) {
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
  expect(sos.style.background).not.toContain('--danger');
}

describe('единая светлая «SOS · 112» в шапке', () => {
  const paths = ['/', '/park', '/park/kronotsky', '/articles/zima', '/kogda-ehat-na-kamchatku', '/menu', '/weather', '/zh', '/routes/eco'];
  for (const path of paths) {
    it(`${path}: обычная шапка — светлая «SOS · 112», ведёт на /sos`, () => {
      currentPath = path;
      const { container } = render(<Header />);
      expectLight(sosOf(container));
      expect(container.querySelector('header')?.hasAttribute('data-header-flat')).toBe(false);
    });
  }

  it('поверх фото (главная) — та же светлая «SOS · 112»', () => {
    currentPath = '/';
    const { container } = render(<Header overPhoto />);
    expectLight(sosOf(container));
  });

  it('плоская шапка тура — прежняя светлая «SOS · 112»', () => {
    currentPath = '/catalog/tours/100';
    const { container } = render(<Header flat />);
    expectLight(sosOf(container));
  });

});
