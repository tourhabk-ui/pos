/**
 * Карточки туров идут в sitemap сразу за главной и каталогом (Сыщик 07.12):
 * Firecrawl map с лимитом 80 адресов не увидел ни одной карточки, потому что
 * они стояли в конце, за местами и маршрутами. Состав записей и даты не
 * меняются — переставляется очередь.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { MetadataRoute } from 'next';
import { tourFirstOrder } from '@/lib/seo/sitemap-order';

const B = 'https://vedarai.ru';
const e = (url: string, d?: string): MetadataRoute.Sitemap[number] => ({ url, lastModified: d ? new Date(d) : undefined, priority: 0.5 });

describe('tourFirstOrder — очередь sitemap', () => {
  const input: MetadataRoute.Sitemap = [
    e(`${B}/places`), e(B), e(`${B}/routes`), e(`${B}/places/a`), e(`${B}/catalog`, '2026-11-21'),
    e(`${B}/routes/r1`), e(`${B}/catalog/tours/t-1`, '2026-11-08'), e(`${B}/zh/catalog`),
    e(`${B}/catalog/tours/t-2`, '2026-12-02'), e(`${B}/fish`),
  ];
  const out = tourFirstOrder(input, B);

  it('сначала главная, каталог, затем карточки туров, затем остальное', () => {
    expect(out.map((x) => x.url)).toEqual([
      B, `${B}/catalog`, `${B}/catalog/tours/t-1`, `${B}/catalog/tours/t-2`,
      `${B}/places`, `${B}/routes`, `${B}/places/a`, `${B}/routes/r1`, `${B}/zh/catalog`, `${B}/fish`,
    ]);
  });

  it('состав и поля записей не меняются: ни одна не потеряна, lastmod и приоритет те же', () => {
    expect(out).toHaveLength(input.length);
    expect(new Set(out)).toEqual(new Set(input));
    const t1 = out.find((x) => x.url.endsWith('/t-1'))!;
    expect(t1.lastModified).toEqual(new Date('2026-11-08'));
    expect(t1.priority).toBe(0.5);
  });

  it('порядок внутри туров и внутри остального сохраняется', () => {
    const tours = out.filter((x) => x.url.includes('/catalog/tours/')).map((x) => x.url);
    expect(tours).toEqual([`${B}/catalog/tours/t-1`, `${B}/catalog/tours/t-2`]);
  });

  it('/zh/catalog и чужие адреса со словом tours не считаются карточками', () => {
    const o = tourFirstOrder([e(`${B}/zh/tours/x`), e(`${B}/catalog/tours/x`)], B);
    expect(o[0].url).toBe(`${B}/catalog/tours/x`);
  });

  it('пустой вход и вход без туров не падают', () => {
    expect(tourFirstOrder([], B)).toEqual([]);
    expect(tourFirstOrder([e(`${B}/places`)], B)).toHaveLength(1);
  });
});

describe('сборщик sitemap: подключение и lastmod туров', () => {
  const SRC = readFileSync(join(process.cwd(), 'lib/seo/sitemap-entries.ts'), 'utf-8');

  it('collectSitemapEntriesWithStatus отдаёт записи через tourFirstOrder', () => {
    expect(SRC).toMatch(/entries:\s*tourFirstOrder\(entries,\s*BASE\)/);
  });

  it('lastmod тура — updated_at записи, а не время сборки', () => {
    expect(SRC).toMatch(/SELECT ot\.id, ot\.slug, ot\.updated_at FROM operator_tours ot/);
    expect(SRC).toMatch(/lastModified:\s*row\.updated_at/);
  });

  it('lastmod /catalog — самая поздняя правка туров (не new Date())', () => {
    expect(SRC).toMatch(/\[`\$\{BASE\}\/catalog`,\s*marketplacePages\]/);
  });
});
