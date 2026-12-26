/**
 * Внутренний route handler Markdown-версий пилотных страниц (26.12.2026).
 *
 * Сюда попадает только внутренний rewrite из middleware.ts для GET/HEAD на
 * /fish, /fish/forel, /voshozhdenie-na-avachinskij-vulkan,
 * /kogda-ehat-na-kamchatku с Accept: text/markdown. Прямой внешний запрос на
 * /api/internal/markdown middleware закрывает 404 ещё до роута; здесь вторая
 * проверка — служебный заголовок и белый список путей.
 */

import { timingSafeEqual } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import {
  MARKDOWN_CONTENT_TYPE,
  MARKDOWN_INTERNAL_HEADER,
  MARKDOWN_INTERNAL_HEADER_VALUE,
  MARKDOWN_VARY,
  appendVaryAccept,
  isMarkdownPilotPath,
  markdownCanonicalUrl,
} from '@/lib/seo/markdown-negotiation';
import { buildPilotMarkdown } from '@/lib/seo/markdown-pages';

export const dynamic = 'force-dynamic';

const NO_STORE = 'no-store, no-cache, must-revalidate, proxy-revalidate';

function notFound(): NextResponse {
  return new NextResponse('Not Found', {
    status: 404,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'X-Robots-Tag': 'noindex, nofollow',
      'Cache-Control': NO_STORE,
    },
  });
}

/** Служебный заголовок совпадает с ожидаемым (сравнение постоянным временем). */
function fromMiddleware(request: NextRequest): boolean {
  const got = request.headers.get(MARKDOWN_INTERNAL_HEADER);
  if (got === null) return false;
  const a = Buffer.from(got);
  const b = Buffer.from(MARKDOWN_INTERNAL_HEADER_VALUE);
  return a.length === b.length && timingSafeEqual(a, b);
}

function serve(request: NextRequest, head: boolean): NextResponse {
  if (!fromMiddleware(request)) return notFound();
  // Next сохраняет у внутреннего rewrite исходный адрес страницы: в dev и в
  // next start сюда приходит pathname = /fish без ?path=. Поэтому путь берём
  // из ?path=, а если его нет — из самого адреса запроса; оба сверяются с
  // белым списком.
  const fromQuery = request.nextUrl.searchParams.get('path');
  const path = fromQuery ?? request.nextUrl.pathname;
  if (!isMarkdownPilotPath(path)) return notFound();

  const markdown = buildPilotMarkdown(path);
  if (!markdown) return notFound();

  return new NextResponse(head ? null : markdown, {
    status: 200,
    headers: {
      'Content-Type': MARKDOWN_CONTENT_TYPE,
      Vary: appendVaryAccept(MARKDOWN_VARY),
      // Если Link на ответе уже стоит (next.config: llms.txt), Next этот
      // заголовок не переносит; canonical тогда доклеивает прокси start.js.
      Link: `<${markdownCanonicalUrl(path)}>; rel="canonical"`,
      'Cache-Control': NO_STORE,
      'Surrogate-Control': 'no-store',
    },
  });
}

export async function GET(request: NextRequest) {
  return serve(request, false);
}

export async function HEAD(request: NextRequest) {
  return serve(request, true);
}
