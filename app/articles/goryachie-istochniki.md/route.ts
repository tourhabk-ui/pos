import { NextResponse } from 'next/server';
import { getArticle } from '@/lib/articles/queries';
import { isArticleIndexable } from '@/lib/articles/noindex';
import { buildArticleMarkdown } from '@/lib/seo/eskiz-markdown';

export const dynamic = 'force-dynamic';

export async function GET() {
  const slug = 'goryachie-istochniki';
  const article = await getArticle(slug);
  if (!article) {
    return new NextResponse('Not Found', {
      status: 404,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  }
  const headers: Record<string, string> = {
    'Content-Type': 'text/markdown; charset=utf-8',
    'Content-Language': 'ru',
    Link: '<https://vedarai.ru/articles/' + slug + '>; rel="canonical"',
    'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
    'Surrogate-Control': 'no-store',
  };
  if (!isArticleIndexable(article.slug, article.sourceUrl)) headers['X-Robots-Tag'] = 'noindex, follow';
  return new NextResponse(buildArticleMarkdown(article), { headers });
}
