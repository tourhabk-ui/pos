import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { articleHref } from '@/lib/articles/article-redirects';
import { safeHref } from '@/lib/articles/markdown';
import { guideAnchor, landingBySlug } from '@/lib/landings/landings';
import { BRAND_SUFFIX } from '@/lib/seo/title-fit';

const require = createRequire(join(process.cwd(), 'package.json'));

describe('GSC 01.01.2027', () => {
  it('старая статья о сезоне отвечает 301 сразу на основную страницу', async () => {
    const config = require('./next.config.js');
    const redirects: Array<{ source: string; destination: string; statusCode?: number; permanent?: boolean }> =
      await config.redirects();
    const rule = redirects.filter((r) => r.source === '/articles/kogda-luchshe-ehat-na-kamchatku');
    expect(rule).toEqual([
      { source: '/articles/kogda-luchshe-ehat-na-kamchatku', destination: '/kogda-ehat-na-kamchatku', statusCode: 301 },
    ]);
    expect(redirects.some((r) => r.source === '/kogda-ehat-na-kamchatku')).toBe(false);
  });

  it('внутренние ссылки ведут сразу на основную страницу', () => {
    expect(articleHref('kogda-luchshe-ehat-na-kamchatku')).toBe('/kogda-ehat-na-kamchatku');
    expect(articleHref('zima')).toBe('/articles/zima');
    expect(safeHref('/articles/kogda-luchshe-ehat-na-kamchatku')).toBe('/kogda-ehat-na-kamchatku');
    expect(safeHref('https://vedarai.ru/articles/kogda-luchshe-ehat-na-kamchatku')).toBe('/kogda-ehat-na-kamchatku');
    expect(safeHref('/articles/kogda-luchshe-ehat-na-kamchatku#sezon')).toBe('/kogda-ehat-na-kamchatku');
    expect(safeHref('https://vedarai.ru/articles/zima')).toBe('/articles/zima');
    expect(safeHref('https://vedarai.ru')).toBe('/');
    expect(safeHref('https://example.com/articles/kogda-luchshe-ehat-na-kamchatku')).toBe(
      'https://example.com/articles/kogda-luchshe-ehat-na-kamchatku',
    );
  });

  it('сниппет о времени укладывается в лимиты, видимая подпись ссылки прежняя', () => {
    const l = landingBySlug('raznica-vo-vremeni-kamchatka-moskva');
    expect(l.title.startsWith('Время на Камчатке')).toBe(true);
    expect((l.title + BRAND_SUFFIX).length).toBeLessThanOrEqual(60);
    expect(l.description).toContain('Разница во времени между Камчаткой и Москвой');
    expect(l.description.length).toBeGreaterThanOrEqual(140);
    expect(l.description.length).toBeLessThanOrEqual(160);
    expect(guideAnchor(l)).toBe('Разница во времени между Камчаткой и Москвой');
  });
});
