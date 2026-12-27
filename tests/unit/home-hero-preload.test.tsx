/**
 * Фото героя главной — картинка из нарезанных WebP с предзагрузкой того же
 * srcset (14.10) — рендером, как его получает браузер (правило 13.10).
 *
 * Элемент LCP мобильной главной — фото героя. До 14.10 оно стояло фоном из
 * CSS: браузер находил его только после разбора стилей и качал JPEG целиком —
 * 165 КБ на любом экране. Замер 01.10 (Pixel 7): фото на 3,8 с; тогда
 * добавили предзагрузку того же JPEG. Прогон 9 переписи (14.10, Lighthouse,
 * мобильный профиль): LCP 4,5 с — задержка загрузки 1,4 с и сама загрузка
 * 2,0 с. Теперь — <img> из WebP: `npm run images` режет герою и родную ширину
 * (1024, 86 КБ вместо 165), и телефон с DPR 1,75 (≈ 720 px) берёт её, а не
 * JPEG. Предзагрузка несёт тот же srcset — браузер ставит в очередь ровно тот
 * файл, который возьмёт картинка.
 */
import React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { HeroBackdrop, HERO_PHOTOS } from '@/components/homepage/HeroBackdrop';
import { renderToString } from 'react-dom/server';

afterEach(cleanup);

const LIGHT = HERO_PHOTOS.light.src;
const DARK = HERO_PHOTOS.dark.src;

function hero(src: string) {
  const { container } = render(<HeroBackdrop src={src} />);
  const img = container.querySelector('img');
  if (!img) throw new Error('картинки героя нет');
  return img;
}

describe('фото героя главной', () => {
  it('вес: самый тяжёлый вариант каждой темы не больше 120 КБ — это первый экран телефона', () => {
    for (const { src } of Object.values(HERO_PHOTOS)) {
      const urls = (hero(src).getAttribute('srcset') ?? '').split(', ').map((x) => x.split(' ')[0]!);
      expect(urls.length).toBeGreaterThan(2);
      for (const u of urls) expect(statSync(join(process.cwd(), 'public', u)).size, u).toBeLessThan(120 * 1024);
      cleanup();
    }
  });

  it('WebP по ширине экрана, не JPEG целиком: есть 640, 768 и родные 1024', () => {
    const img = hero(LIGHT);
    expect(img.getAttribute('src')).toBe('/images/hero/vulkan-osenyu.1024.webp');
    const srcset = img.getAttribute('srcset') ?? '';
    expect(srcset).toContain('/images/hero/vulkan-osenyu.640.webp 640w');
    expect(srcset).toContain('/images/hero/vulkan-osenyu.768.webp 768w');
    expect(srcset).toContain('/images/hero/vulkan-osenyu.1024.webp 1024w');
    expect(srcset).not.toMatch(/\.jpe?g/);
    expect(img.getAttribute('sizes')).toBe('100vw');
  });

  it('первый экран: высокий приоритет, без ленивой загрузки; декор — alt пустой', () => {
    const img = hero(LIGHT);
    expect(img.getAttribute('fetchpriority')).toBe('high');
    expect(img.getAttribute('loading')).toBeNull();
    expect(img.getAttribute('decoding')).toBeNull();
    expect(img.getAttribute('alt')).toBe('');
  });

  it('снимки настоящие, а не рисованные hero-light/hero-dark; у тем они разные', () => {
    expect(HERO_PHOTOS.light.src).not.toBe(HERO_PHOTOS.dark.src);
    for (const { src, position } of Object.values(HERO_PHOTOS)) {
      expect(src).not.toMatch(/hero-(light|dark)\./);
      cleanup();
      const { container } = render(<HeroBackdrop src={src} position={position} />);
      expect(container.querySelector('img')?.style.objectPosition).toBe(position);
    }
  });

  it('ручного <link rel="preload"> в компоненте нет — его давал дубль на проде', () => {
    hero(LIGHT);
    expect(document.querySelector('link[rel="preload"]')).toBeNull();
    const src = readFileSync(join(process.cwd(), 'components/homepage/HeroBackdrop.tsx'), 'utf-8');
    expect(src).not.toContain('<link');
  });

  it('SSR: React сам отдаёт ровно один preload — тот же srcset, что у картинки', () => {
    const html = renderToString(<HeroBackdrop src={LIGHT} />);
    const links = html.match(/<link[^>]*rel="preload"[^>]*>/g) ?? [];
    expect(links).toHaveLength(1);
    expect(links[0]).toContain('/images/hero/vulkan-osenyu.768.webp 768w');
    expect(links[0]).toContain('/images/hero/vulkan-osenyu.1024.webp 1024w');
    expect(links[0]).toContain('fetchPriority="high"');
  });

  it('тёмная тема — своё фото, тоже WebP родной ширины', () => {
    const img = hero(DARK);
    expect(img.getAttribute('src')).toBe('/images/gallery/sunset-clouds.1280.webp');
    expect(img.getAttribute('srcset')).not.toMatch(/\.jpe?g/);
  });

  it('главная не ставит героя фоном из CSS — та же поздняя загрузка JPEG', () => {
    const src = readFileSync(join(process.cwd(), 'app/_home/_HomeV8Client.tsx'), 'utf-8');
    expect(src).not.toMatch(/className="hero-photo" style=\{\{ backgroundImage/);
    expect(src).not.toMatch(/\.hero-photo\{[^}]*background-size/);
  });
});
