/**
 * Статьи без источника не показываются, а статья про SOS жива (15.10).
 *
 * Аудит SEO 29.09 убрал три зашитых в код текста из sitemap и оставил вычитку
 * владельцу; 15.10 вычитка сделана по его карт-бланшу. «Сезон 2026» (квота
 * Долины гейзеров, открытые и закрытые маршруты, «самый тёплый июнь за 10
 * лет») и «Операторы 2026» (полис, два сезона, «повторная верификация каждый
 * сезон» — ничего из этого платформа не проверяет) сняты с показа.
 *
 * 25.12 (слово владельца «вариант 2») /blog объединён с /articles: страницы
 * app/blog удалены, статья про SOS перенесена в lib/articles/static-articles
 * и открывается на /articles/sos-offline-guide. Старые адреса: /blog и
 * /blog/sos-offline-guide отвечают постоянным 308, остальные /blog/:slug —
 * 404 (Сыщик: редирект снятых статей на оглавление был бы Soft 404).
 *
 * Судится тем, что видит человек: оглавление статей, страница статьи и её
 * заголовок для поиска, и правила next.config.js.
 */
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

vi.mock('@/components/layout/Header', () => ({ Header: () => null }));
vi.mock('@/components/layout/Footer', () => ({ Footer: () => null }));
vi.mock('@/lib/db-pool', () => ({ pool: { query: vi.fn(async () => ({ rows: [] })) } }));
vi.mock('next/navigation', () => ({
  notFound: () => { throw new Error('NEXT_NOT_FOUND'); },
}));

import ArticlesIndexPage from '@/app/articles/page';
import ArticlePage, { generateMetadata } from '@/app/articles/[slug]/page';
import { STATIC_SECTION_ARTICLES, SOS_OFFLINE_GUIDE } from '@/lib/articles/static-articles';
import { isArticleIndexable } from '@/lib/articles/noindex';
import { parseArticleMarkdown } from '@/lib/articles/markdown';

afterEach(cleanup);

const ROOT = process.cwd();
const HIDDEN = ['kamchatka-season-2026', 'operators-2026'];
const params = (slug: string) => ({ params: Promise.resolve({ slug }) });

type Redirect = { source: string; destination: string; permanent?: boolean };
async function redirects(): Promise<Redirect[]> {
  const cfg = (await import(join(ROOT, 'next.config.js'))).default as { redirects: () => Promise<Redirect[]> };
  return cfg.redirects();
}

describe('блог объединён со статьями: статьи без источника не показываются', () => {
  it('страниц /blog больше нет', () => {
    expect(existsSync(join(ROOT, 'app/blog/page.tsx'))).toBe(false);
    expect(existsSync(join(ROOT, 'app/blog/[slug]/page.tsx'))).toBe(false);
  });

  it('оглавление /articles показывает статью про SOS и не показывает снятые', async () => {
    render(await ArticlesIndexPage());
    const hrefs = screen.getAllByRole('link').map((a) => a.getAttribute('href'));
    expect(hrefs).toContain('/articles/sos-offline-guide');
    for (const slug of HIDDEN) {
      expect(hrefs).not.toContain(`/blog/${slug}`);
      expect(hrefs).not.toContain(`/articles/${slug}`);
    }
    expect(hrefs.some((h) => h === '/blog' || h?.startsWith('/blog/'))).toBe(false);
    const text = document.body.textContent ?? '';
    expect(text).not.toMatch(/Сезон 2026 на Камчатке/);
    expect(text).not.toMatch(/Верифицированные операторы/);
  });

  it('снятая статья по прямому адресу в /articles — 404, а не текст', async () => {
    for (const slug of HIDDEN) {
      await expect(ArticlePage(params(slug)), slug).rejects.toThrow('NEXT_NOT_FOUND');
      const meta = await generateMetadata(params(slug));
      expect(meta.title, slug).toBe('Статья не найдена');
    }
    expect(STATIC_SECTION_ARTICLES.map((a) => a.slug)).toEqual(['sos-offline-guide']);
  });

  it('статья про SOS открывается на /articles/sos-offline-guide с прежним h1 и текстом', async () => {
    render(await ArticlePage(params('sos-offline-guide')));
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Как работает SOS-кнопка без интернета');
    const text = document.body.textContent ?? '';
    expect(text).toMatch(/В МЧС сигнал сам не передаётся — туда звоните 112/);
    expect(text).not.toMatch(/30 км/);
    expect(text).not.toMatch(/вне зоны 4G/);
    // Кнопка называется так, как на странице маршрута.
    expect(text).toMatch(/«Скачать для похода»/);
    // Markdown отрисован, а не показан звёздочками.
    expect(text).not.toMatch(/\*\*/);
    expect(screen.getByRole('link', { name: /Все статьи/ }).getAttribute('href')).toBe('/articles');
  });

  it('списки статьи про SOS — один нумерованный из 4 пунктов и один маркированный из 4, без техжаргона', async () => {
    const { container } = render(await ArticlePage(params('sos-offline-guide')));
    const ols = container.querySelectorAll('ol');
    expect(ols).toHaveLength(1);
    expect(ols[0]!.querySelectorAll(':scope > li')).toHaveLength(4);
    const uls = container.querySelectorAll('ul');
    const steps = [...uls].filter((ul) => /Нажмите SOS в приложении/.test(ul.textContent ?? ''));
    expect(steps).toHaveLength(1);
    expect(steps[0]!.querySelectorAll(':scope > li')).toHaveLength(4);
    const text = document.body.textContent ?? '';
    expect(text).not.toMatch(/IndexedDB|Background Sync/);
    expect(text).toMatch(/локальную память браузера на телефоне/);
    expect(text).toMatch(/автоматически отправятся в фоне дежурному Ведара/);
    const blocks = parseArticleMarkdown(SOS_OFFLINE_GUIDE.body);
    expect(blocks.filter((b) => b.t === 'ol').map((b) => (b as { items: unknown[] }).items.length)).toEqual([4]);
    expect(blocks.filter((b) => b.t === 'ul').map((b) => (b as { items: unknown[] }).items.length)).toEqual([4]);
  });

  it('у статьи про SOS свой canonical, разметка Article и открытый индекс', async () => {
    const meta = await generateMetadata(params('sos-offline-guide'));
    expect(meta.alternates?.canonical).toBe('https://vedarai.ru/articles/sos-offline-guide');
    expect(meta.robots).toBeUndefined();
    expect(isArticleIndexable(SOS_OFFLINE_GUIDE.slug, SOS_OFFLINE_GUIDE.sourceUrl)).toBe(true);
    const { container } = render(await ArticlePage(params('sos-offline-guide')));
    const lds = [...container.querySelectorAll('script[type="application/ld+json"]')].map((s) => s.textContent ?? '');
    const article = lds.map((t) => JSON.parse(t)).find((d) => Array.isArray(d['@graph']) && d['@graph'].some((n: { '@type': string }) => n['@type'] === 'Article'));
    expect(article).toBeTruthy();
    const node = article['@graph'].find((n: { '@type': string }) => n['@type'] === 'Article');
    expect(node.url).toBe('https://vedarai.ru/articles/sos-offline-guide');
    expect(node.headline).toBe('Как работает SOS-кнопка без интернета');
  });

  it('редиректы: /blog/sos-offline-guide и /blog — постоянные, частное правило выше общего; прочие /blog/:slug не редиректятся', async () => {
    const rules = await redirects();
    const sos = rules.findIndex((r) => r.source === '/blog/sos-offline-guide');
    const hub = rules.findIndex((r) => r.source === '/blog');
    expect(sos).toBeGreaterThanOrEqual(0);
    expect(hub).toBeGreaterThanOrEqual(0);
    expect(rules[sos]).toMatchObject({ destination: '/articles/sos-offline-guide', permanent: true });
    expect(rules[hub]).toMatchObject({ destination: '/articles', permanent: true });
    expect(sos).toBeLessThan(hub);
    const broad = rules.filter((r) => /^\/blog\/(:(?!sos-offline-guide$)|\*)/.test(r.source) || /^\/blog\/\(/.test(r.source));
    expect(broad).toEqual([]);
    for (const slug of HIDDEN) {
      expect(rules.some((r) => r.source === `/blog/${slug}`), slug).toBe(false);
    }
    const config = readFileSync(join(ROOT, 'next.config.js'), 'utf8');
    expect(config).not.toMatch(/source:\s*'\/blog\/:\w+\*?'/);
  });
});
