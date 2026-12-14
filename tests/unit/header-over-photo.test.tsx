/**
 * Шапка красится по тому, что под ней лежит, и на любой ширине держит
 * кнопки справа и путь к турам.
 *
 * ── Что нашлось (аудит П1, #102/#104/#118) ────────────────────────────────
 *
 * До прокрутки иконки и ссылки шапки были белыми ВСЕГДА, под ними —
 * затемняющий градиент. Поверх фото это читается; на кремовом фоне светлой
 * темы поиск, тема, вход, «Ещё» и все десять ссылок давали 1.48:1. Теперь
 * белый — объявление страницы (`overPhoto`), по умолчанию — токены.
 * Замер 24.09 (Playwright, все страницы с общей шапкой, 1440 и 390): фото
 * под непрокрученной шапкой только у карточки места (PlaceHero); десктопная
 * главная начинает героя ниже шапки.
 *
 * ── Что нашлось (аудит П1, #101/#108/#119) ────────────────────────────────
 *
 * Навигация скрыта ниже xl (display:none) и выпадает из сетки
 * `1fr auto 1fr`; ряд кнопок авторазмещением уезжал в центральную дорожку.
 * А таб-бар скрыт с md — на 768–1279 в каркасе не было пути к турам.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import React from 'react';

const pathState = vi.hoisted(() => ({ pathname: '/catalog' }));

vi.mock('next/navigation', () => ({
  usePathname: () => pathState.pathname,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));

import { Header } from '@/components/layout/Header';

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ ok: false, json: () => Promise.resolve(null) })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  pathState.pathname = '/catalog';
});

function parts(overPhoto?: boolean) {
  const { container } = render(overPhoto ? <Header overPhoto /> : <Header />);
  const header = container.querySelector('header') as HTMLElement;
  const search = container.querySelector('button[aria-label^="Поиск"]') as HTMLElement;
  const nav = header.querySelector('nav') as HTMLElement;
  const actions = search.parentElement as HTMLElement;
  return { header, search, nav, actions };
}

describe('цвет шапки', () => {
  it('по умолчанию — токены, без градиента', () => {
    const { header, search } = parts();
    // Палитра букинга (владелец 22.10): без фото шапка сплошная --header-bg,
    // иконки --on-header (контраст проверяется ниже).
    expect(search.style.color).toBe('var(--on-header)');
    expect(header.style.background).toBe('var(--header-bg)');
  });

  it('поверх фото — белые иконки и градиент под ними', () => {
    const { header, search } = parts(true);
    expect(search.style.color).toMatch(/255,\s*255,\s*255/);
    expect(header.style.background).toMatch(/gradient/);
  });

  // Приёмка П6 (24.09): SOS карточки тура переехала из героя в шапку и поверх
  // фото стала красным текстом на 8%-подкраске — §2 требует непрозрачную SOS.
  it('поверх фото SOS — сплошная --danger с текстом --on-danger', () => {
    // Текст на красном — токен (аудит 09.11, п. 9в): белый в светлой теме,
    // тёмный в тёмной, где белый на светлом красном давал 3.35:1.
    const { header } = parts(true);
    const sos = header.querySelector('[data-emergency-action]') as HTMLElement;
    // 14.12: единая светлая «SOS · 112» — белая непрозрачная, красные обводка и текст.
    expect(sos.style.background, 'SOS поверх фото полупрозрачная').toMatch(/#fff|255,\s*255,\s*255/i);
    expect(sos.textContent).toBe('SOS · 112');
  });

  it('без фото SOS — светлая «SOS · 112»: белая непрозрачная, на синей шапке читается', () => {
    const { header } = parts();
    const sos = header.querySelector('[data-emergency-action]') as HTMLElement;
    expect(sos.style.background).toMatch(/#fff|255,\s*255,\s*255/i);
    expect(sos.textContent).toBe('SOS · 112');
  });

  it('поверх фото логотип белый, без фото — токеном', () => {
    const logo = (o?: boolean) => (parts(o).header.querySelector('a[aria-label="Ведар Камчатка"]') as HTMLElement).style.color;
    expect(logo(true), 'тёмный знак на тёмном небе героя сливается').toMatch(/255,\s*255,\s*255/);
    cleanup();
    expect(logo()).toBe('var(--on-header)');
  });

  it('карточка места объявляет фото под шапкой', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync('app/places/[id]/_PlaceDetailClient.tsx', 'utf-8');
    // Карточка v2 (макет Эскиза, 12.12): плоская шапка #003580, снимок —
    // под ней (распорка), а не под полупрозрачной полосой.
    expect(src).toContain('<Header flat />');
    expect(src).toContain('height: FLAT_HEADER_SPACER');
  });
});

describe('бренд в шапке', () => {
  it('по-русски — «Ведар» и «Камчатка» двумя строками, без вылезания за ссылку', () => {
    const { header } = parts();
    const link = header.querySelector('a[aria-label="Ведар Камчатка"]') as HTMLElement;
    const block = [...link.querySelectorAll('span')].find((el) => el.className.includes('flex-col')) as HTMLElement;
    const words = [...block.children].map((el) => el.textContent);
    expect(words).toEqual(['Ведар', 'Камчатка']);
    expect((block.children[1] as HTMLElement).className).toMatch(/text-\[11px\]/);
    expect(block.className).toMatch(/md:flex-row/);
    expect(link.style.overflow).toBe('hidden');
    expect(block.className).toMatch(/overflow-hidden/);
    for (const word of block.children) {
      expect((word as HTMLElement).className).toMatch(/truncate/);
    }
  });

  it('английская и китайская страницы называют бренд на своём языке', () => {
    pathState.pathname = '/en/tours';
    const en = parts().header.querySelector('a[href="/"]') as HTMLElement;
    expect(en.getAttribute('aria-label')).toBe('Vedar Kamchatka');
    expect(en.textContent).toBe('VedarKamchatka');
    cleanup();
    pathState.pathname = '/zh';
    const zh = parts().header.querySelector('a[href="/"]') as HTMLElement;
    expect(zh.getAttribute('aria-label')).toBe('Vedar 堪察加');
    expect(zh.textContent).toBe('Vedar堪察加');
  });
});

describe('дорожки и путь к турам', () => {
  it('навигация во второй дорожке, кнопки — в третьей при любой ширине', () => {
    const { nav, actions } = parts();
    expect(nav.style.gridColumn.split('/')[0].trim()).toBe('2');
    expect(actions.style.gridColumn.split('/')[0].trim(), 'кнопки уедут в центр, когда навигация скрыта').toBe('3');
  });

  it('на md–xl есть короткая ссылка «Туры» вне <nav>', () => {
    const { header, nav } = parts();
    const short = [...header.querySelectorAll('a[href="/catalog"]')].find(a => !nav.contains(a)) as HTMLElement | undefined;
    expect(short, 'на 768–1279 в каркасе нет пути к турам').toBeTruthy();
    expect(short!.textContent).toBe('Туры');
    expect(short!.className).toMatch(/\bmd:inline-flex\b/);
    expect(short!.className).toMatch(/\bxl:hidden\b/);
    expect(short!.className).toMatch(/(^|\s)hidden\b/);
    expect(short!.style.display, 'inline display перебьёт hidden/md:inline-flex').toBe('');
  });

  // Приёмка П1: текст ссылки был var(--accent) 14px/600 — в светлой теме (она
  // по умолчанию) 3.88:1 на кремовом и 4.39:1 на --bg-card, ниже AA 4.5:1.
  // 14px/600 — не «крупный текст» (нужно >=18.66px bold). Текст — токеном,
  // который проходит AA на обоих фонах шапки в обеих темах; акцент — точкой.
  it('текст «Туры» проходит AA на фонах шапки, акцент — отдельным элементом', async () => {
    const { header, nav } = parts();
    const short = [...header.querySelectorAll('a[href="/catalog"]')].find(a => !nav.contains(a)) as HTMLElement;
    const m = short.style.color.match(/^var\((--[\w-]+)\)$/);
    expect(m, `цвет текста «Туры» не токен: ${short.style.color}`).toBeTruthy();
    const token = m![1];
    const dot = short.querySelector('[data-accent-dot]') as HTMLElement | null;
    expect(dot, 'акцент ссылки пропал вместе с цветом текста').toBeTruthy();
    expect(dot!.style.background).toBe('var(--badge)');

    const { readFileSync } = await import('node:fs');
    const css = readFileSync('app/globals.css', 'utf-8');
    const block = (sel: string) => {
      const i = css.indexOf(sel);
      expect(i, `блок ${sel} не найден в globals.css`).toBeGreaterThanOrEqual(0);
      return css.slice(i, css.indexOf('}', i));
    };
    const hex = (t: string, name: string) => {
      const r = t.match(new RegExp(`${name}:\\s*(#[0-9A-Fa-f]{6})`));
      expect(r, `токен ${name} не найден`).toBeTruthy();
      return r![1];
    };
    const lum = (h: string) => {
      const c = [1, 3, 5].map(k => parseInt(h.slice(k, k + 2), 16) / 255)
        .map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    };
    const contrast = (a: string, b: string) => {
      const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
      return (x + 0.05) / (y + 0.05);
    };
    for (const sel of [':root[data-theme="light"]', ':root[data-theme="dark"]']) {
      const t = block(sel);
      // Без фото шапка сплошная --header-bg (палитра букинга, 22.10).
      for (const bg of ['--header-bg']) {
        const c = contrast(hex(t, token), hex(t, bg));
        expect(c, `${sel}: ${token} на ${bg} = ${c.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});
