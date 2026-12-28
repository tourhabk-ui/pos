/**
 * Шаблон 66 контентных посадочных (владелец 25.12: «Да, отдавай Фло PR по
 * шаблону 66 посадочных (все 4 пункта)»): обложка до 1160 px, боковое липкое
 * оглавление на lg с одним <nav> в DOM, сноска без зазора перед точкой.
 */
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => undefined }) }));
vi.mock('@/components/layout/Header', () => ({ Header: () => null }));

import { LandingPage } from '@/components/landings/LandingPage';
import { LandingContent } from '@/components/landings/LandingContent';
import { LandingHero } from '@/components/landings/LandingMedia';
import { renderLandingInline } from '@/components/landings/LandingInline';
import { ArticleMarkdown } from '@/components/articles/ArticleMarkdown';
import type { Inline } from '@/lib/articles/markdown';
import { landingBySlug, LANDINGS } from '@/lib/landings/landings';
import { landingDesign } from '@/lib/landings/design';

afterEach(cleanup);

const src = (f: string) => readFileSync(join(process.cwd(), f), 'utf8');

describe('боковое оглавление посадочной', () => {
  it.each(['mozhno-li-kupatsya-na-kamchatke', 'kamchatka-s-detmi', 'komandorskie-ostrova-kak-popast'])(
    '%s: ровно один <nav> оглавления в DOM страницы LandingPage',
    async (slug) => {
      const { container } = render(await LandingPage({ slug }));
      const tocs = container.querySelectorAll('nav[data-landing-toc]');
      expect(tocs.length).toBe(1);
      expect(container.querySelectorAll('nav[aria-label="Оглавление"]').length).toBe(1);
      const layout = container.querySelector('.landing-aside-layout');
      expect(layout).not.toBeNull();
      expect(layout!.contains(tocs[0])).toBe(true);
      expect(layout!.className).toContain('max-w-[1160px]');
      // Оглавление не спрятано копией: ни hidden, ни lg:hidden на нём и его обёртке.
      expect(tocs[0].className).not.toMatch(/\bhidden\b|lg:hidden/);
    },
  );

  it('прямой вызов LandingContent без LandingPage не получает боковую раскладку', () => {
    const { container } = render(<LandingContent landing={landingBySlug('mozhno-li-kupatsya-na-kamchatke')} tours={[]} />);
    expect(container.querySelector('.landing-aside-layout')).toBeNull();
    expect(container.querySelectorAll('nav[data-landing-toc]').length).toBe(1);
  });

  it('сетка только на lg, без дубля оглавления через скрытие', () => {
    const css = src('app/globals.css');
    expect(css).toContain('.landing-aside-layout:has([data-landing-toc])');
    expect(css).toMatch(/grid-template-columns:\s*minmax\(0, 48rem\) minmax\(0, 260px\)/);
    expect(css).toMatch(/\.landing-aside-layout \.landing-body \[data-landing-toc\] \{[^}]*position: sticky/);
    for (const f of ['app/catalog/(list)/page.tsx', 'app/places/[id]/page.tsx', 'app/plans/[slug]/page.tsx', 'app/rybalka-na-kamchatke-tury/page.tsx']) {
      expect(src(f), f).not.toContain('landing-aside-layout');
    }
  });
});

describe('сноска [n] в статьях и на посадочных', () => {
  const nodes: Inline[] = [{ t: 'text', v: 'Факт ' }, { t: 'ref', n: 1 }, { t: 'text', v: '.' }];
  it.each([
    ['посадочная', () => <p>{renderLandingInline(nodes, 'k')}</p>],
    ['статья /articles', () => <ArticleMarkdown blocks={[{ t: 'p', c: nodes }]} />],
  ])('%s: точка вплотную к номеру и не отрывается от него, зона нажатия — псевдоэлементом', (_name, ui) => {
    const { container } = render(ui());
    const sup = container.querySelector('sup')!;
    const a = sup.querySelector('a')!;
    expect(container.querySelector('p')!.textContent).toBe('Факт [1].');
    expect(a.getAttribute('href')).toBe('#source-1');
    // Поля и минимальная ширина рисуют пробел перед точкой: «[1] .» (владелец 28.12).
    expect(`${sup.className} ${a.className}`).not.toMatch(/(^|\s)-?(min-w|w|p|px|pl|pr|m|mx|ml|mr)-/);
    // inline-block и inline-flex отдают знак препинания на новую строку.
    expect(`${sup.className} ${a.className}`).not.toMatch(/(^|\s)(inline-block|inline-flex|block|flex)(\s|$)/);
    expect(a.className).toContain('after:absolute');
    expect(a.className).toMatch(/after:-inset-/);
  });
});

describe('обложка посадочной', () => {
  it('sizes и preload imageSizes — до 1160 px, LCP-атрибуты на месте', () => {
    const l = LANDINGS.find((x) => landingDesign(x.slug).hero)!;
    const { container } = render(<LandingHero h1={l.h1} photo={landingDesign(l.slug).hero} />);
    const img = container.querySelector('img[fetchpriority], img')!;
    expect(img.getAttribute('sizes')).toBe('(max-width: 1160px) 100vw, 1160px');
    expect(img.getAttribute('fetchpriority')).toBe('high');
    expect(img.hasAttribute('loading')).toBe(false);
    expect(container.querySelector('[data-landing-hero="photo"]')).not.toBeNull();
    const media = src('components/landings/LandingMedia.tsx');
    expect(media).toContain("imageSizes: '(max-width: 1160px) 100vw, 1160px'");
    expect(media).not.toContain('100vw\' }');
    const css = src('app/globals.css');
    expect(css).toMatch(/\.landing-hero \{[^}]*max-width: 1160px/);
  });
});
