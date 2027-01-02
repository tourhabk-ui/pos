import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

const queryMock = vi.fn();
vi.mock('@/lib/db-pool', () => ({
  pool: { query: (...args: unknown[]) => queryMock(...args) },
}));
vi.mock('@/components/layout/Header', () => ({ Header: () => null }));
vi.mock('@/components/landings/KamchatkaGuide', () => ({ KamchatkaGuide: () => null }));
vi.mock('next/link', () => ({
  default: ({ href, children, className }: { href: string; children: React.ReactNode; className?: string }) => (
    <a href={href} className={className}>{children}</a>
  ),
}));

import { listArticles, listArticleLinks, getArticle, groupByTopic } from '@/lib/articles/queries';
import { STATIC_SECTION_ARTICLES } from '@/lib/articles/static-articles';
import ArticlesIndexPage from '@/app/articles/page';

const OLD = 'kogda-luchshe-ehat-na-kamchatku';
const rows = [
  { id: '1', slug: 'zima', title: 'Зима на Камчатке', body: 'Текст о зиме.', topic: 'Сезон и поездка', source_url: null, source_name: null },
  { id: '2', slug: OLD, title: 'Старая статья о сезоне', body: 'Старый текст.', topic: 'Сезон и поездка', source_url: null, source_name: null },
  { id: '3', slug: 'flora', title: 'Флора Камчатки', body: 'Текст о флоре.', topic: 'Природа', source_url: null, source_name: null },
];

beforeEach(() => {
  queryMock.mockReset();
  queryMock.mockImplementation(async (sql: unknown, params?: unknown[]) => {
    if (String(sql).includes('WHERE slug = $1')) {
      return { rows: rows.filter((r) => r.slug === params?.[0]) };
    }
    return { rows };
  });
});

describe('перенесённая статья о сезоне не показывается отдельной карточкой', () => {
  const expected = ['zima', 'flora', ...STATIC_SECTION_ARTICLES.map((a) => a.slug)];

  it('убрана из полных статей и из короткого списка, порядок остальных сохранён', async () => {
    expect((await listArticles()).map((a) => a.slug)).toEqual(expected);
    expect((await listArticleLinks()).map((a) => a.slug)).toEqual(expected);
  });

  it('на /articles нет старой карточки, остальные статьи на месте', async () => {
    const html = renderToStaticMarkup(await ArticlesIndexPage());
    expect(html).not.toContain('Старая статья о сезоне');
    expect(html).not.toContain(OLD);
    expect(html).toContain('href="/articles/zima"');
    expect(html).toContain('href="/articles/flora"');
  });

  it('тема, в которой была только перенесённая статья, не создаёт пустой раздел', async () => {
    queryMock.mockResolvedValue({ rows: [rows[1]] });
    expect(groupByTopic(await listArticles()).map((g) => g.topic)).not.toContain('Сезон и поездка');
  });

  it('запись статьи остаётся доступной для чтения из базы', async () => {
    expect((await getArticle(OLD))?.slug).toBe(OLD);
  });
});
