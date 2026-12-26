/**
 * Блок обхода ИИ-роботами: приоритетные страницы есть и при пустой очереди задач (26.12).
 */
import { describe, expect, it } from 'vitest';
import { BASE_PRIORITY_PATHS, measurementPageUrls, priorityCrawlUrls } from '@/lib/seo-geo/crawl';

describe('приоритетные страницы обхода', () => {
  const base = BASE_PRIORITY_PATHS.map((p) => `https://vedarai.ru${p}`);

  it('без открытых задач и замеров — базовый список', () => {
    expect(priorityCrawlUrls([], [])).toEqual(base);
    expect(base).toContain('https://vedarai.ru/');
    expect(base).toContain('https://vedarai.ru/voshozhdenie-na-avachinskij-vulkan');
  });

  it('задачи и замеры добавляются без дублей и в одном виде адреса', () => {
    const urls = priorityCrawlUrls(
      ['https://vedarai.ru/fish/', 'https://vedarai.ru/places/terpuk', null],
      ['/fish/forel?utm_source=x', 'https://vedarai.ru/places/terpuk/', 'https://example.com/x', '(не страница vedarai.ru)'],
    );
    expect(urls.slice(0, base.length)).toEqual(base);
    expect(urls.slice(base.length)).toEqual(['https://vedarai.ru/places/terpuk']);
  });

  it('не больше 50 страниц', () => {
    const many = Array.from({ length: 80 }, (_, i) => `https://vedarai.ru/p-${i}`);
    expect(priorityCrawlUrls(many, [])).toHaveLength(50);
  });

  it('страницы из сырья замеров; чужой формат пропускается', () => {
    expect(measurementPageUrls([
      { pages: [{ url: 'https://vedarai.ru/flights' }, { url: 5 }], queries: [] },
      { answers: [] }, null, { pages: 'нет' },
    ])).toEqual(['https://vedarai.ru/flights']);
  });
});
