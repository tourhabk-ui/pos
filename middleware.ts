/**
 * NEXT.JS MIDDLEWARE
 * Глобальный middleware для всех запросов
 * 
 * Выполняется перед каждым запросом к приложению
 * 
 * ВАЖНО: Middleware работает в Edge Runtime
 * Не поддерживает Node.js модули (crypto, fs и т.д.)
 */

import { NextRequest, NextResponse } from 'next/server';
import { jwtVerify } from 'jose';
import { Ratelimit } from '@upstash/ratelimit';
import { Redis } from '@upstash/redis/cloudflare';
import { isPathMatch, isPublicApiPath } from '@/lib/auth/public-api-routes';
import { getTrustedClientIp } from '@/lib/rate-limit';
import { constantTimeEqual } from '@/lib/security/constant-time-equal';
import {
  MARKDOWN_CONTENT_TYPE,
  MARKDOWN_VARY,
  appendVaryAccept,
  isMarkdownInternalPath,
  isMarkdownPilotPath,
  markdownCanonicalUrl,
  wantsMarkdown,
} from '@/lib/seo/markdown-negotiation';
import { pilotMarkdownBody } from '@/lib/seo/markdown-pilot-bodies';

const JWT_ALGORITHM = 'HS256';

// JWT_SECRET читается в runtime, не при сборке
function getJWTSecret(): Uint8Array {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error('JWT_SECRET is required');
  }
  return new TextEncoder().encode(secret);
}

// Protected routes that require authentication
const PROTECTED_ROUTES = ['/hub', '/profile'];

/**
 * Public sub-paths inside protected prefixes (no auth needed).
 *
 * ── Чистка 26.09 (слово владельца по §7) ──────────────────────────────────
 *
 * Здесь стоял '/hub/transfer'. Каталога `app/hub/transfer` не существует:
 * кабинет перевозчика назван `/hub/carrier` (02.09, вместе с удалением
 * мёртвого модуля). Пока рядом жил `app/hub/transfer-operator`, эта запись
 * делала ВЕСЬ кабинет перевозчика публичным на Edge — сверка ниже шла простым
 * `startsWith` без разделителя, и '/hub/transfer' накрывал
 * '/hub/transfer-operator'.
 *
 * Сегодня накрывать нечего, но запись оставалась заряженной: заведи кто-нибудь
 * снова путь, начинающийся на '/hub/transfer', — он открылся бы анониму молча.
 * Поэтому запись убрана, а сверка переведена на сегментную (`isPathMatch`):
 * '/hub/safety' больше не откроет гипотетический '/hub/safety-drafts'.
 *
 * Сторож: tests/unit/hub-role-gates.test.ts.
 */
const PUBLIC_HUB_PATHS = ['/hub/safety', '/hub/fishing'];

type AuthRole =
  | 'tourist' | 'operator' | 'guide'
  | 'transfer_operator' | 'transfer'
  | 'agent'
  // stay и gear — живые роли с 715/1005, но в этом типе их не было: на Edge
  // они не значились ни в одном правиле, и потому `normalizeRole` отвечал о
  // них null. Молчание читалось как «роли нет» (§4.0).
  | 'stay' | 'gear'
  // Прокат автомобилей (23.11, миграция 1506). Правила доступа по роли для
  // него на Edge нет — кабинет проверяет роль сам (requireCarrier); здесь
  // роль названа, чтобы `normalizeRole` не отвечал о ней null.
  | 'cars'
  | 'admin';

const API_ROLE_REQUIREMENTS: Record<string, AuthRole> = {
  '/api/tourist': 'tourist',
  '/api/operator': 'operator',
  '/api/admin': 'admin',
  '/api/guide': 'guide',
  // '/api/transfer-operator' и '/api/transfer' убраны 26.09: таких роутов в
  // репозитории нет ни одного (модуль удалён 02.09, API перевозчика живёт по
  // '/api/hub/carrier/*' и проверяет роль сам — requireCarrier). Правило,
  // нацеленное в пустоту, не защищает ничего и заставляет думать, что защищает.
  '/api/agent': 'agent',
  '/api/agents/operator': 'operator',
};

/**
 * Адреса под ролевым префиксом, которые пускают ЛЮБУЮ вошедшую роль (слово
 * владельца 09.10, §7: «я админ/оператор/гид, нужно работать и там»).
 *
 * Избранное — это сердечко на карточках каталога, и нажимается оно у всех
 * ролей. А `/api/tourist` стоит под правилом «только tourist»: оператор, гид,
 * агент, администратор получали здесь 403 «Forbidden», и человек читал «Не
 * удалось сохранить» на каждое нажатие (скрин владельца 09.10 с телефона).
 *
 * Исключение УЗКОЕ — один адрес, а не префикс: документы, поездки и
 * настройки туриста остаются за ролью. Токен по-прежнему обязателен —
 * проверка JWT ниже не обходится, снимается только требование роли. Роут сам
 * проверяет вход (requireAuth) и работает с профилем вошедшего, чужое
 * избранное из него не достать.
 *
 * Сторож: tests/unit/edge-wishlist-any-role.test.ts.
 */
const API_ANY_ROLE_PATHS = ['/api/tourist/wishlist'];

function normalizeRole(role: string | null | undefined): AuthRole | null {
  if (!role) {
    return null;
  }

  const allowedRoles = new Set<AuthRole>([
    'tourist',
    'operator',
    'guide',
    'transfer_operator',
    'transfer',
    'agent',
    'stay',
    'gear',
    'cars',
    'admin',
  ]);

  return allowedRoles.has(role as AuthRole) ? (role as AuthRole) : null;
}

function hasRequiredRole(userRole: string | null, requiredRole: AuthRole): boolean {
  const normalizedUserRole = normalizeRole(userRole);
  const normalizedRequiredRole = normalizeRole(requiredRole);

  if (!normalizedUserRole || !normalizedRequiredRole) {
    return false;
  }

  if (normalizedRequiredRole === 'transfer_operator' || normalizedRequiredRole === 'transfer') {
    return normalizedUserRole === 'transfer_operator' || normalizedUserRole === 'transfer';
  }

  // Четвёртое исключение §7 — слово владельца 15.11 «Разрешить админу».
  // Кабинет оператора пускает администратора (app/hub/operator/layout.tsx,
  // роли operator и admin), и роуты /api/operator/* — тоже (requireOperator:
  // operator или admin, компанию проверяет requireOperatorTeam). Не пускал
  // только этот вход: администратор с компанией видел кабинет, а каждый
  // запрос — 403 «Forbidden» на экране (скрин владельца 15.11, «Обзор
  // оператора»). Расширено одно правило, а не все: /api/tourist, /api/guide
  // и прочие по-прежнему только своей роли.
  if (normalizedRequiredRole === 'operator') {
    return normalizedUserRole === 'operator' || normalizedUserRole === 'admin';
  }

  return normalizedUserRole === normalizedRequiredRole;
}

function extractBearerToken(authHeader: string | null): string | null {
  if (!authHeader) {
    return null;
  }

  const trimmedHeader = authHeader.trim();
  if (!trimmedHeader.toLowerCase().startsWith('bearer ')) {
    return null;
  }

  return trimmedHeader.slice(7).trim() || null;
}

function applySecurityHeaders(response: NextResponse, pathname?: string): NextResponse {
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('X-XSS-Protection', '1; mode=block');
  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');

  // Widget paths: allow iframe embedding
  if (pathname && (pathname.startsWith('/widget/') || pathname.startsWith('/api/widget'))) {
    response.headers.set('X-Frame-Options', 'ALLOWALL');
  } else {
    response.headers.set('X-Frame-Options', 'DENY');
  }

  // Content Security Policy (базовый)
  if (process.env.NODE_ENV === 'production') {
    // unpkg.com снят 16.11 (аудит 09.11, слово владельца «карт-бланш»): ни один
    // скрипт и ни один стиль сайта с него не грузится, а лишний источник в
    // script-src — лишняя дверь для чужого кода.
    // Метрика / Вебвизор — официальная CSP:
    // https://yandex.ru/support/metrica/ru/code/install-counter-csp
    // Берутся хосты из примеров и общего списка, нужные счётчику и Вебвизору:
    // mc.yandex.ru, mc.yandex.com, yastatic.net, mc.webvisor.com, mc.webvisor.org.
    // Региональные зоны (kz, by и пр.) не добавляем: счётчик грузится с .ru/.com.
    // img-src https: уже покрывает пиксель /watch/.
    const scriptSrc = "'self' 'unsafe-inline' https://api-maps.yandex.ru https://*.yandex.ru https://mc.yandex.ru https://mc.yandex.com https://yastatic.net";
    const styleSrc = "'self' 'unsafe-inline' https://*.yandex.ru";
    const imgSrc = "'self' data: https: blob:";
    const connectSrc = "'self' https://*.yandex.ru https://*.yandex.net https://mc.yandex.ru https://mc.yandex.com https://mc.yandex.md https://mc.webvisor.com https://mc.webvisor.org wss://mc.yandex.ru wss://mc.yandex.com wss://mc.webvisor.com wss://mc.webvisor.org https://tile.openstreetmap.org https://*.tile.openstreetmap.org https://tile.opentopomap.org https://*.tile.opentopomap.org https://tiles.maps.eox.at https://s3.twcstorage.ru https://web.telegram.org https://oauth.telegram.org";
    // Виджет входа и страница бота. Без frame-src iframe падает под default-src 'self'.
    // blob: и хосты Метрики — Вебвизор и карта кликов (офиц. док., frame-src / child-src).
    const frameSrc = "'self' blob: https://oauth.telegram.org https://web.telegram.org https://t.me https://mc.yandex.ru https://mc.yandex.com https://mc.webvisor.com https://mc.webvisor.org";
    const childSrc = "'self' blob: https://mc.yandex.ru https://mc.yandex.com https://mc.webvisor.com https://mc.webvisor.org";
    const fontSrc = "'self' data: https://*.yandex.ru";
    const workerSrc = "'self' blob:";
    // Клипы туров лежат в хранилище (решение владельца 09.10, миграция 1190).
    // Без media-src видео падало под default-src 'self' и не играло.
    const mediaSrc = "'self' https://s3.twcstorage.ru";

    if (pathname && pathname.startsWith('/widget/')) {
      response.headers.set(
        'Content-Security-Policy',
        `default-src 'self'; script-src ${scriptSrc}; style-src ${styleSrc}; img-src ${imgSrc}; connect-src ${connectSrc}; font-src ${fontSrc}; worker-src ${workerSrc}; frame-src ${frameSrc}; frame-ancestors *;`
      );
    } else {
      response.headers.set(
        'Content-Security-Policy',
        `default-src 'self'; script-src ${scriptSrc}; style-src ${styleSrc}; img-src ${imgSrc}; media-src ${mediaSrc}; connect-src ${connectSrc}; font-src ${fontSrc}; worker-src ${workerSrc}; child-src ${childSrc}; frame-src ${frameSrc};`
      );
    }
  }

  return response;
}

// Public route check учитывает путь и HTTP метод
function getRequiredRole(pathname: string): AuthRole | null {
  if (API_ANY_ROLE_PATHS.some((p) => isPathMatch(pathname, p))) return null;

  const matchedRoute = Object.entries(API_ROLE_REQUIREMENTS).find(([route]) =>
    isPathMatch(pathname, route)
  );

  return matchedRoute?.[1] ?? null;
}

const redis = process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN
  ? new Redis({
      url: process.env.UPSTASH_REDIS_REST_URL,
      token: process.env.UPSTASH_REDIS_REST_TOKEN,
    })
  : null;

const ratelimit = redis
  ? new Ratelimit({
      redis,
      limiter: Ratelimit.slidingWindow(100, '60 s'), // 100 req/min per IP — защита от DoS, не мешает нормальному браузингу
    })
  : null;

export async function middleware(request: NextRequest) {
  // ── Пилот Accept: text/markdown (26.12.2026, слово владельца «делай карт-бланш») ──
  // Стоит первым: до rate-limit и auth. Markdown отдаётся прямо отсюда, без
  // rewrite на внутренний route handler: на проде (Caddy → start.js → Next)
  // nextUrl.clone() получал схему https: при хосте localhost:3001, и Next 15
  // считал rewrite внешним HTTPS-прокси на plain-HTTP порт — ответ был 500
  // с x-middleware-rewrite: https://localhost:3001/api/internal/markdown?…
  // Бывший внутренний путь /api/internal/markdown (и всё под ним) по-прежнему
  // всегда 404 снаружи.
  const mdPathname = request.nextUrl.pathname;
  if (isMarkdownInternalPath(mdPathname)) {
    return applySecurityHeaders(
      new NextResponse('Not Found', {
        status: 404,
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
        },
      }),
      mdPathname,
    );
  }
  // Четыре пилотные страницы: без явного запроса Markdown — обычный HTML,
  // только с Accept в Vary (без дублей). Ни rate-limit, ни auth здесь нет.
  if (isMarkdownPilotPath(mdPathname)) {
    if (wantsMarkdown({ method: request.method, headers: request.headers })) {
      const markdown = pilotMarkdownBody(mdPathname);
      if (markdown) {
        return applySecurityHeaders(
          new NextResponse(request.method === 'HEAD' ? null : markdown, {
            status: 200,
            headers: {
              'Content-Type': MARKDOWN_CONTENT_TYPE,
              Vary: appendVaryAccept(MARKDOWN_VARY),
              // Link из next.config (llms.txt) может перекрыть этот заголовок;
              // canonical тогда доклеивает прокси start.js, без дублей.
              Link: `<${markdownCanonicalUrl(mdPathname)}>; rel="canonical"`,
              'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
              'Surrogate-Control': 'no-store',
            },
          }),
          mdPathname,
        );
      }
    }
    const pass = NextResponse.next();
    pass.headers.set('Vary', appendVaryAccept(pass.headers.get('Vary')));
    return applySecurityHeaders(pass, mdPathname);
  }

  // Языковые разделы (вариант А, 19.10): корневому layout нужен первый сегмент
  // пути, чтобы поставить <html lang="en"> / lang="zh-CN" вместо общего "ru".
  // Сюда middleware пускает матчер (только /en/* и /zh/* сверх прежних путей);
  // дальше этим страницам ничего не нужно — ни rate-limit, ни auth: как раньше,
  // просто пропускаем, но с заголовком пути для layout. Заголовок внутренний:
  // клиентский x-vedar-pathname перезаписывается, а не читается.
  const firstSegment = request.nextUrl.pathname.split('/').filter(Boolean)[0];
  if (firstSegment === 'en' || firstSegment === 'zh') {
    const headers = new Headers(request.headers);
    headers.set('x-vedar-pathname', request.nextUrl.pathname);
    return applySecurityHeaders(NextResponse.next({ request: { headers } }), request.nextUrl.pathname);
  }

  // ── Redirect legacy /routes?kind=tour → /marketplace ──
  const kind = request.nextUrl.searchParams.get('kind');
  if (request.nextUrl.pathname === '/routes' && kind === 'tour') {
    const url = new URL('/marketplace', request.url);
    return NextResponse.redirect(url, 301);
  }

  // Skip rate limiting if Redis is not configured (development mode)
  if (ratelimit) {
    // Адрес — доверенный порядок lib/rate-limit (x-real-ip ставит start.js из
    // правого элемента XFF от Caddy; присланные клиентом заголовки адреса
    // start.js стирает — замер пробы client-ip-headers-probe 21.11).
    const ip = getTrustedClientIp(request.headers);
    const { success } = await ratelimit.limit(ip);

    if (!success) {
      return applySecurityHeaders(
        NextResponse.json({ error: 'Too many requests' }, { status: 429 }),
        request.nextUrl.pathname
      );
    }
  }

  const { pathname } = request.nextUrl;
  const method = request.method;

  // MCP server — public, no auth required (Timeweb AI agent calls this).
  // Сверка по сегментам, а не startsWith (проверка безопасности 26.11, слово
  // владельца «чини Карт бланш»): префикс строки пускал бы без входа любой
  // будущий роут, чьё имя начинается с mcp, — /api/mcp-admin, /api/mcpstats.
  if (isPathMatch(pathname, '/api/mcp')) {
    return applySecurityHeaders(NextResponse.next(), pathname);
  }

  // Check if route requires authentication
  const isProtectedRoute = PROTECTED_ROUTES.some(route => pathname.startsWith(route))
    // Сегментная сверка, а не startsWith: см. разбор у PUBLIC_HUB_PATHS.
    && !PUBLIC_HUB_PATHS.some(p => isPathMatch(pathname, p));
  const isPublicApiRoute = isPublicApiPath(pathname, method);
  const isApiRoute = pathname.startsWith('/api');

  // /api/admin закрыт на Edge с 01.09 (периметр, часть 2; слово владельца по §7).
  // Раньше префикс стоял в PUBLIC_API_ROUTES как 'ALL', и правило
  // '/api/admin': 'admin' в API_ROLE_REQUIREMENTS не достигалось никогда:
  // аноним уходил на публичном пропуске ниже. Теперь два пути: admin-JWT
  // (RBAC ниже по потоку) либо CRON_SECRET в заголовке Authorization: Bearer —
  // так админские ручки зовут workflow. Параметр ?secret= на Edge не читается:
  // он оседает в access-логах. Сравнение — постоянным временем, без Node crypto.
  if (isPathMatch(pathname, '/api/admin')) {
    const bearer = extractBearerToken(request.headers.get('authorization'));
    const cronSecret = process.env.CRON_SECRET;
    if (bearer && cronSecret && constantTimeEqual(bearer, cronSecret)) {
      return applySecurityHeaders(NextResponse.next(), pathname);
    }
  }

  // Skip auth check for public routes
  if (!isProtectedRoute && (isPublicApiRoute || !isApiRoute)) {
    return applySecurityHeaders(NextResponse.next(), pathname);
  }
  
  // Get token from cookie or Authorization header
  const token = request.cookies.get('auth_token')?.value ||
                extractBearerToken(request.headers.get('authorization'));
  
  if (!token) {
    // Redirect to login for protected pages
    if (isProtectedRoute) {
      // Use x-forwarded-host so redirect goes to the real domain, not internal localhost
      const proto = request.headers.get('x-forwarded-proto') ?? request.nextUrl.protocol.replace(':', '');
      const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host') ?? request.nextUrl.host;
      const base = `${proto}://${host}`;
      const url = new URL(`/auth/login?from=${encodeURIComponent(pathname)}`, base);
      return applySecurityHeaders(NextResponse.redirect(url), pathname);
    }

    // Return 401 for protected API routes
    if (isApiRoute && !isPublicApiRoute) {
      return applySecurityHeaders(
        NextResponse.json(
          { success: false, error: 'Не авторизован' },
          { status: 401 }
        ),
        pathname
      );
    }
  }

  // Verify JWT token
  if (token) {
    try {
      // Пин алгоритма HS256 (защита в глубину против algorithm-confusion) —
      // тот же контракт, что в lib/auth/jwt.ts, чтобы Edge и Node проверяли
      // токен одинаково строго.
      const { payload } = await jwtVerify(token, getJWTSecret(), { algorithms: [JWT_ALGORITHM] });

      const userRole = typeof payload.role === 'string' ? payload.role : null;

      // Проверяем RBAC для API-маршрутов на основе роли из JWT
      if (isApiRoute) {
        const requiredRole = getRequiredRole(pathname);
        if (requiredRole && !hasRequiredRole(userRole, requiredRole)) {
          return applySecurityHeaders(
            NextResponse.json(
              { success: false, error: 'Forbidden' },
              { status: 403 }
            ),
            pathname
          );
        }
        return applySecurityHeaders(NextResponse.next(), pathname);
      }

      return applySecurityHeaders(NextResponse.next(), pathname);

    } catch {

      // Clear invalid token
      if (isProtectedRoute) {
        const proto = request.headers.get('x-forwarded-proto') ?? request.nextUrl.protocol.replace(':', '');
        const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host') ?? request.nextUrl.host;
        const base = `${proto}://${host}`;
        const url = new URL(`/auth/login?from=${encodeURIComponent(pathname)}&error=session_expired`, base);
        const redirect = NextResponse.redirect(url);
        redirect.cookies.delete('auth_token');
        return applySecurityHeaders(redirect, pathname);
      }

      if (isApiRoute && !isPublicApiRoute) {
        return applySecurityHeaders(
          NextResponse.json(
            { success: false, error: 'Неверный или истекший токен' },
            { status: 401 }
          ),
          pathname
        );
      }
    }
  }

  return applySecurityHeaders(NextResponse.next(), pathname);
}

// Apply middleware to specific routes
export const config = {
  matcher: [
    '/api/:path*',
    '/hub/:path*',
    '/profile/:path*',
    '/widget/:path*',
    '/routes',
    // Только чтобы передать layout первый сегмент (см. выше): обработка этих
    // разделов заканчивается ранним пропуском в начале middleware.
    '/en/:path*',
    '/zh/:path*',
    // Пилот Accept: text/markdown (26.12.2026): ровно четыре страницы.
    // Внутренний /api/internal/markdown уже покрыт '/api/:path*' выше.
    '/fish',
    '/fish/forel',
    '/voshozhdenie-na-avachinskij-vulkan',
    '/kogda-ehat-na-kamchatku',
  ],
};
// Build ID: 1774529925
