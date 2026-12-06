// @vitest-environment jsdom
/**
 * Фото сцены /weather на телефоне (v4 C, образец владельца 05.12): настоящий кадр
 * Commons с автором и лицензией на экране, один кадр на период суток,
 * LCP-кадр с fetchpriority=high и без lazy, на ≥768 px запроса нет.
 */
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';

vi.mock('@/lib/db-pool', () => ({ pool: { query: vi.fn() } }));

import { BLANK_GIF, SCENE_PHOTOS, scenePhoto } from '@/lib/weather/scene-photo';
import { WeatherView } from '@/components/weather/WeatherView';
import { weatherPlaceBySlug, WEATHER_PLACES } from '@/lib/weather/places';
import type { WeatherPageData } from '@/lib/weather/weather-page';

afterEach(cleanup);

const place = weatherPlaceBySlug('petropavlovsk')!;
const page = (isDay: boolean): WeatherPageData => {
  const ok = {
    kind: 'ok' as const, place, lat: 53.02, lng: 158.65, elevationM: 50,
    days: [{ date: '2026-12-05', tempMin: -9, tempMax: -6, precipMm: 0, windKmh: 18, weatherCode: 3, description: 'Пасмурно' }],
    hours: [], fetchedAt: '2026-12-05T05:00:00.000Z', staleSince: null,
    now: {
      time: '2026-12-05T17:00', temp: -6, apparent: -12, humidity: 54, weatherCode: 3, description: 'Пасмурно',
      windKmh: 18, windGustKmh: 30, windDirDeg: 270, pressureHpa: 1000, isDay,
    },
  };
  return {
    selected: ok,
    all: WEATHER_PLACES.map((p) => (p.slug === place.slug ? ok : { kind: 'failed' as const, place: p, reason: 'нет' })),
    warnings: { kind: 'ok', checkedAt: '2026-12-05T05:00:00.000Z', items: [] },
    ugms: null,
    today: '2026-12-05', generatedAt: '2026-12-05T05:10:00.000Z',
  } as unknown as WeatherPageData;
};

describe('данные кадров', () => {
  it('у каждого кадра автор, лицензия и ссылка на файл Commons', () => {
    for (const p of Object.values(SCENE_PHOTOS)) {
      expect(p.author.length).toBeGreaterThan(3);
      expect(p.license).toMatch(/^CC /);
      expect(p.pageUrl).toMatch(/^https:\/\/commons\.wikimedia\.org\/wiki\/File:/);
      expect(p.licenseUrl).toMatch(/^https:\/\/creativecommons\.org\//);
    }
  });
  it('файлы лежат в public, вес в потолке 150 КБ', () => {
    for (const p of Object.values(SCENE_PHOTOS)) {
      const file = join(process.cwd(), 'public', p.src);
      expect(existsSync(file)).toBe(true);
      expect(statSync(file).size).toBeLessThanOrEqual(150 * 1024);
    }
  });
  it('ночью — тёмный кадр, днём — светлый', () => {
    expect(scenePhoto('night').src).toContain('hero-dark');
    expect(scenePhoto('day').src).toContain('hero-light');
  });
});

describe('кадр на странице', () => {
  it('один <picture> и один <img> с размерами, high и без lazy; alt пустой (кадр декоративный)', () => {
    const { container } = render(<WeatherView data={page(true)} />);
    const pics = container.querySelectorAll('[data-wx-scene-photo]');
    expect(pics).toHaveLength(1);
    const imgs = container.querySelectorAll('[data-wx-scene-photo] img');
    expect(imgs).toHaveLength(1);
    const img = imgs[0];
    expect(img.getAttribute('src')).toBe(SCENE_PHOTOS.day.src);
    expect(img.getAttribute('alt')).toBe('');
    expect(img.getAttribute('width')).toBe('900');
    expect(img.getAttribute('height')).toBe('1200');
    expect(img.getAttribute('fetchpriority')).toBe('high');
    expect(img.getAttribute('loading')).toBeNull();
  });
  it('ночью в разметке только тёмный кадр: светлый не грузится', () => {
    const { container } = render(<WeatherView data={page(false)} />);
    expect(container.querySelector('[data-wx-scene-photo]')?.getAttribute('data-wx-scene-photo')).toBe('night');
    expect(container.innerHTML).toContain('hero-dark-m.webp');
    expect(container.innerHTML).not.toContain('hero-light-m.webp');
  });
  it('на ≥768 px источник — прозрачный GIF из data-URI, <img> скрыт', () => {
    const { container } = render(<WeatherView data={page(true)} />);
    const pic = container.querySelector('[data-wx-scene-photo]')!;
    const src = pic.querySelector('source')!;
    expect(src.getAttribute('media')).toBe('(min-width: 768px)');
    expect(src.getAttribute('srcset')).toBe(BLANK_GIF);
    expect(pic.className).toContain('md:hidden');
  });
  it('подпись: автор, лицензия-ссылка, ссылка на Commons и «обрезан и затемнён»', () => {
    const { container } = render(<WeatherView data={page(true)} />);
    const credit = container.querySelector('[data-wx-photo-credit]')!;
    expect(credit.textContent).toContain('Nikita Zhuravlev');
    expect(credit.textContent).toContain('CC BY-SA 4.0');
    expect(credit.textContent).toContain('обрезан и затемнён');
    const hrefs = [...credit.querySelectorAll('a')].map((a) => a.getAttribute('href'));
    expect(hrefs).toContain(SCENE_PHOTOS.day.pageUrl);
    expect(hrefs).toContain(SCENE_PHOTOS.day.licenseUrl);
    expect(credit.className).toContain('md:hidden');
  });
  it('H1 по-прежнему один; кадр не добавляет заголовков', () => {
    const { container } = render(<WeatherView data={page(true)} />);
    expect(container.querySelectorAll('h1')).toHaveLength(1);
    expect(container.querySelector('[data-wx-scene-photo]')?.querySelectorAll('h1,h2,h3')).toHaveLength(0);
  });
});
