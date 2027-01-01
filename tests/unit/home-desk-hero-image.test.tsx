// @vitest-environment jsdom
/**
 * Фото первого экрана главной — рендером, как его получает браузер.
 *
 * До 01.01 здесь стоял кадр шириной 600 px, и на телефоне он растягивался
 * почти в девять раз. Теперь кадров два: вертикальный для телефона и широкий
 * для остальных экранов. Сторож держит три вещи: браузер качает один кадр, а
 * не оба; каждый обещанный файл лежит на диске и не тяжёл; автор и лицензия
 * названы (CC BY-SA этого требует).
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { statSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));

import { DeskHero, HERO_PHOTOS_BY_SCREEN } from '@/components/homepage/desk/DeskHero';
import type { DeskBrief } from '@/lib/home/desk-brief';

const BRIEF: DeskBrief = {
  weekdayLabel: 'пятница, 1 января',
  svodka: null,
  changes: null,
  lastIngestAt: null,
  safetyTrusted: false,
  statusUpdatedAt: '2027-01-01T00:57:00Z',
  serverNow: '2027-01-01T01:00:00Z',
};

afterEach(cleanup);

const urlsOf = (srcset: string | null) =>
  (srcset ?? '').split(', ').filter(Boolean).map((x) => x.split(' ') as [string, string]);

function photo() {
  const { container } = render(<DeskHero brief={BRIEF} />);
  const source = container.querySelector('picture source')!;
  const img = container.querySelector('picture img')!;
  return { container, source, img };
}

describe('фото первого экрана главной', () => {
  it('телефону — вертикальный кадр, остальным — широкий; только WebP', () => {
    const { source, img } = photo();
    expect(source.getAttribute('media')).toBe(HERO_PHOTOS_BY_SCREEN[0].media);
    for (const [url] of urlsOf(source.getAttribute('srcset'))) expect(url).toMatch(/kronotskij-portret\.\d+\.webp$/);
    for (const [url] of urlsOf(img.getAttribute('srcset'))) expect(url).toMatch(/kronotskij\.\d+\.webp$/);
    expect(img.getAttribute('fetchpriority')).toBe('high');
    expect(img.getAttribute('loading')).toBeNull();
    expect(img.getAttribute('alt')).toMatch(/Кроноцкая сопка/);
  });

  it('файлы есть, не тяжелее 120 КБ, и самый крупный покрывает экран без мути', async () => {
    const { source, img } = photo();
    const widest: number[] = [];
    for (const el of [source, img]) {
      const list = urlsOf(el.getAttribute('srcset'));
      expect(list.length).toBeGreaterThan(3);
      for (const [url] of list) expect(statSync(join(process.cwd(), 'public', url)).size, url).toBeLessThan(120 * 1024);
      const meta = await sharp(join(process.cwd(), 'public', list[list.length - 1]![0])).metadata();
      widest.push(meta.width!);
    }
    // Телефон 390 px с тройной плотностью — 1170 точек; монитор — 1920.
    expect(widest[0]).toBeGreaterThanOrEqual(1100);
    expect(widest[1]).toBe(1920);
  });

  it('предзагрузка: по одной ссылке на экран, с тем же набором, что у картинки', () => {
    const html = renderToString(<DeskHero brief={BRIEF} />);
    const links = html.match(/<link[^>]*rel="preload"[^>]*>/g) ?? [];
    expect(links).toHaveLength(2);
    HERO_PHOTOS_BY_SCREEN.forEach(({ media }, i) => expect(links[i]).toContain(`media="${media}"`));
    const { source, img } = photo();
    expect(links[0]).toContain(source.getAttribute('srcset')!);
    expect(links[1]).toContain(img.getAttribute('srcset')!);
    // Предзагрузка с другим размером скачала бы один файл, а картинка — второй.
    expect(links[0]).toContain(`imageSizes="${source.getAttribute('sizes')}"`);
    expect(links[1]).toContain(`imageSizes="${img.getAttribute('sizes')}"`);
  });

  it('планшету широкий кадр отдаётся не мельче 1280: он рисуется шире окна', () => {
    const { img } = photo();
    expect(img.getAttribute('sizes')).toBe('max(100vw, 1280px)');
  });

  it('автор, лицензия и обрезка названы, ссылки ведут на страницу снимка и текст лицензии', () => {
    const { container } = photo();
    const credit = container.querySelector('[data-hero-photo-credit]')!;
    expect(credit.textContent).toBe('Фото: Malupasic, CC BY-SA 4.0, обрезано');
    const [file, license] = [...credit.querySelectorAll('a')].map((a) => a.getAttribute('href') ?? '');
    expect(file!.startsWith('https://commons.wikimedia.org/wiki/File:')).toBe(true);
    expect(license).toBe('https://creativecommons.org/licenses/by-sa/4.0/');
    // Общий цвет ссылок сайта — тёмный, на воде снимка его не видно.
    for (const a of credit.querySelectorAll('a')) expect(a.style.color).toBe('inherit');
  });

  it('телефону не говорят «справа»: там сводка под текстом', () => {
    const { container } = photo();
    const phone = [...container.querySelectorAll('p > span.lg\\:hidden')].map((e) => e.textContent);
    expect(phone).toEqual(['ниже']);
    const desk = [...container.querySelectorAll('p > span.hidden')].map((e) => e.textContent);
    expect(desk).toEqual(['справа и ниже']);
  });
});
