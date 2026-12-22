/**
 * Запретные пути агента-разработчика (T-117 PR-4, PT-3/PT-5).
 *
 * Держит связку: сторож путей (чистая функция) на обходах — `..`, `.`-сегменты,
 * регистр, процентное кодирование, обратный слэш, Юникод-двойники, невидимые
 * символы; общий источник с реестром зон §7 (зона в реестре → агент её не
 * трогает без правки сторожа); и сам исполнитель — вызовом: на запретный путь
 * в GitHub не уходит ни один запрос, на безопасный идёт нормализованный путь.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PROTECTED_ZONES, zonesOfFile } from '../../scripts/protected-zones.mjs';
import {
  AGENT_FORBIDDEN_PATHS,
  AGENT_PROMPT_ALLOWED_HINT,
  AGENT_PROMPT_FORBIDDEN_HINT,
  ALLOWED_AREAS_DOC,
  ALLOWED_COMPONENT_DIRS,
  LEGACY_SUBSTRINGS,
  judgeCodeChangePath,
  judgeDenylistOnly,
  routeAliasVariants,
} from '../../lib/agents/execution/code-change-paths';
import { containsServerDirective } from '../../lib/agents/execution/code-change-content';

const callAI = vi.hoisted(() => vi.fn(async (..._a: unknown[]) => 'x'.repeat(10)));
vi.mock('@/lib/ai/providers', () => ({ callAIWithModelDirect: callAI }));
vi.mock('@/lib/ai/agent-models', () => ({ getModelForAgent: vi.fn(() => 'test-model') }));

const ROOT = process.cwd();
const refused = (p: unknown) => judgeCodeChangePath(p).ok === false;
const allowed = (p: unknown) => judgeCodeChangePath(p).ok === true;
/** Второй слой сам по себе (без списка разрешённого). */
const deniedByLayer2 = (p: unknown) => judgeDenylistOnly(p).ok === false;

describe('прямые запреты из задачи', () => {
  it.each([
    // оплата, комиссия и удержание
    'app/api/payments/webhook/route.ts',
    'lib/payments/commission.ts',
    'lib/payments/hold-tour-payment.ts',
    'lib/payments/accepting.ts',
    'app/api/hub/operator/payments/webhook/route.ts',
    // стоп расходов
    'lib/ai/daily-spend-gate.ts',
    'lib/ai/daily-budget.ts',
    // вход и секреты
    'lib/auth.ts',
    'lib/auth/jwt.ts',
    'lib/security/constant-time-equal.ts',
    'middleware.ts',
    // CI, claude.yml, зона §7 workflow
    '.github/workflows/claude.yml',
    '.github/workflows/protected-zones.yml',
    '.github/CODEOWNERS',
    // миграции
    'migrations/001_money.sql',
    // окружение и конфиг
    '.env',
    '.env.production',
    'config/.env.local',
    'next.config.js',
    'Dockerfile',
    'package.json',
    'scripts/protected-zones.mjs',
    // ядро агентов и сам сторож
    'lib/agents/kernel/policy.ts',
    'lib/agents/execution/code-change-paths.ts',
    'lib/agents/execution/handlers/code-change-executor.ts',
    // защита ИИ-входов, SOS, меш
    'lib/mcp/write-guard.ts',
    'lib/ai/untrusted.ts',
    'lib/kuzmich/banned-advice.ts',
    'lib/safety/sos-detector.ts',
    'app/api/safety/sos/route.ts',
    'lib/mesh/volcano-mesh.ts',
    'app/api/mesh/sos-relay/route.ts',
    // тесты-сторожа
    'tests/unit/protected-zones-gate.test.ts',
    'test/e2e/smoke.spec.ts',
    // вход: роуты авторизации
    'app/api/auth/signin/route.ts',
    'app/api/auth/mfa/route.ts',
    'app/api/admin/auth/issue-token/route.ts',
    // оплата: вебхуки, финансы, отмена брони, оплата места, эко-реестр
    'app/api/webhooks/payments/cloudpayments/route.ts',
    'app/api/admin/finance/refunds/route.ts',
    'app/api/bookings/[id]/cancel/route.ts',
    'lib/transfers/seat-payment.ts',
    'lib/eco/ledger.ts',
    // секретный конфиг и ядро
    'lib/config.ts',
    'lib/encryption.ts',
    'lib/db-pool.ts',
    'lib/ai/providers.ts',
    'lib/agents/volcano/merge-gate.ts',
    'lib/agents/safeguards/approval-required.ts',
    // альтернативные имена конфигов
    'middleware.js',
    'src/middleware.tsx',
    'next.config.mjs',
    'next.config.ts',
    'instrumentation.ts',
    'instrumentation-client.ts',
    '.npmrc',
    '.dockerignore',
    '.husky/pre-push',
    'docker-compose.prod.yml',
    'docker-compose.override.yaml',
    'ecosystem.config.cjs',
  ])('отказ: %s', (p) => {
    const v = judgeCodeChangePath(p);
    expect(v.ok).toBe(false);
    expect(v).toHaveProperty('reason');
  });

  it('имена и слова secret/credential — известный безопасный ложный отказ', () => {
    // Намеренно: лучше отказать лишний раз, чем пустить файл про секреты.
    expect(refused('content/articles/how-to-keep-secrets.md')).toBe(true);
    expect(refused('content/credentials.md')).toBe(true);
    expect(refused('app/legal/credentials/page.tsx')).toBe(true);
  });
});

/**
 * Разрешённое — по разведке: что агент правит на самом деле (T-117 PR-4, шаг 1).
 *  - в коде нет ни одного производителя инициатив code_change/new_page_create
 *    с context.file_path: путь даёт модель (identifyTargetFile/suggestNewFilePath);
 *  - соглашения из прежнего промпта исполнителя: страницы app/<сегмент>/page.tsx,
 *    клиентская часть app/<сегмент>/_<Имя>Client.tsx, карточки app/places/[id]/,
 *    app/routes/[id]/, app/marketplace/tours/[id]/, компоненты PascalCase;
 *  - реальные каталоги репозитория: app/**\/page.tsx, opengraph-image.tsx у
 *    app/places/[id], css app/globals.css, components/<домен>/, content/ (сейчас
 *    только .sql, он НЕ разрешён), public/images, lib/landings/texts-batch*.ts.
 */
describe('список разрешённого: каждая найденная разведкой цель проходит', () => {
  it.each([
    'app/about/page.tsx',
    'app/tours/eco-camp/page.tsx',
    'app/places/[id]/page.tsx',
    'app/places/[id]/opengraph-image.tsx',
    'app/routes/[id]/page.tsx',
    'app/marketplace/tours/[id]/page.tsx',
    'app/tours/[slug]/page.tsx',
    'app/blog/vedar-kamchatka/page.tsx',
    'app/faq/page.tsx',
    'app/faq/_FaqClient.tsx',
    'app/faq/layout.tsx',
    'app/faq/loading.tsx',
    'app/faq/not-found.tsx',
    'app/faq/error.tsx',
    'app/faq/template.tsx',
    'app/(site)/faq/page.tsx',
    'app/(site)/(marketing)/about/page.tsx',
    'app/page.tsx',
    'app/not-found.tsx',
    'app/faq/faq.css',
    'components/homepage/Hero.tsx',
    'components/faq/FaqList.tsx',
    'components/faq/Faq.module.css',
    'components/ui/Button.tsx',
    'components/places/cards/PlaceCard.tsx',
    'components/layout/Footer.tsx',
    'content/articles/avacha.md',
    'content/pages/about.mdx',
    'content/notes/hello.txt',
    'public/images/bento/avacha.webp',
    'public/images/carousel/slide-1.jpg',
    'public/images/fish/trout.PNG',
    'lib/landings/texts-batch2.ts',
    'lib/landings/texts-batch4.ts',
  ])('разрешено: %s', (p) => {
    expect(judgeCodeChangePath(p), p).toEqual({ ok: true, path: p });
  });

  it('каждый каталог components/ из списка разрешён', () => {
    for (const d of ALLOWED_COMPONENT_DIRS) expect(allowed(`components/${d}/Probe.tsx`), d).toBe(true);
  });

  it('вне списка: всё, чего агенту трогать не нужно', () => {
    for (const p of [
      'app/layout.tsx',               // корневой layout — на весь сайт
      'app/error.tsx',                // PR-4b: корневая граница ошибок
      'app/globals.css',              // PR-4b: глобальные стили
      'app/home-variables.css',       // css прямо в корне app/ — нет
      'app/global-error.tsx',
      'components/Providers.tsx',
      'components/ui/Button.ts',      // не tsx
      'components/Hero.tsx',          // файл прямо в components/
      'components/unknown-dir/X.tsx', // каталог не из списка
      'hooks/use-api-fetch.ts',
      'lib/tours/format-duration.ts',
      'lib/facts/kamchatka.ts',
      'lib/landings/texts.ts',
      'lib/landings/landings.ts',
      'content/places-update/tourhab_places_update_v2.sql',
      'content/data.json',
      'public/images/logo.svg',
      'public/js/app.js',
      'public/robots.txt',
      'public/images/x.js',
      'app/faq/route.ts',
      'app/faq/route.js',
      'app/faq/actions.ts',
      'app/faq/data.ts',
      'app/faq/page.ts',
      'app/faq/page.jsx',
      'app/faq/_faq-client.tsx',
      'app/@modal/default.tsx',
      'app/@modal/(.)tours/[slug]/page.tsx',
      'app/tours/(..)gallery/page.tsx',
      'app/(.g)/faq/page.tsx',
      'app/((g))/faq/page.tsx',
      'app/(a)(b)/faq/page.tsx',
      'Components/Homepage/Hero.tsx',
      'APP/faq/page.tsx',
      'README.md',
      'src/app/faq/page.tsx',
      'src/components/faq/FaqList.tsx',
    ]) expect(refused(p), p).toBe(true);
  });

  it('слова про деньги, вход и безопасность закрывают даже разрешённый каталог', () => {
    for (const p of [
      'components/tours/PaymentForm.tsx',
      'components/ui/LoginButton.tsx',
      'components/tours/HoldTimer.tsx',
      'components/tours/seat-holds.tsx',
      'components/faq/SosBanner.tsx',
      'components/faq/commission-note.tsx',
      'components/tours/CheckoutSummary.tsx',
      'components/ui/TokenInput.tsx',
      'app/faq/checkout/page.tsx',
      'app/faq/payouts/page.tsx',
      'app/faq/admin/page.tsx',
      'app/(admin)/faq/page.tsx',
      'components/faq/actions.tsx',
      'components/faq/faq-actions.tsx',
    ]) expect(refused(p), p).toBe(true);
    // слова целиком: часть слова — не слово
    for (const p of ['components/ui/Placeholder.tsx', 'components/ui/Threshold.tsx', 'app/author/page.tsx', 'components/ui/Monkey.tsx']) {
      expect(allowed(p), p).toBe(true);
    }
  });
});

// Деньги и вход вне lib/payments — список читателя 2. Закрыты обоими слоями:
// списком разрешённого (их там нет) и вторым слоем сам по себе.
describe('деньги, вход и секреты вне lib/payments (список читателя 2)', () => {
  it.each([
    'app/api/cron/payouts/route.ts',
    'app/api/cron/payment-config/route.ts',
    'app/api/cron/payment-test-setup/route.ts',
    'app/api/cron/commission-dry-run/route.ts',
    'lib/payments/agent-commission.ts',
    'app/api/admin/agent-commission/route.ts',
    'app/api/agent/commissions/route.ts',
    'app/api/agent/commissions/request-payout/route.ts',
    'app/api/agent/commissions/payouts/route.ts',
    'app/hub/agent/commissions/page.tsx',
    'app/hub/agent/commissions/_AgentCommissionsPageClient.tsx',
    'app/api/hub/operator/payouts/route.ts',
    'app/api/hub/operator/bookings/[id]/direct-payments/route.ts',
    'lib/bookings/direct-payments.ts',
    'lib/operators/payout-details.ts',
    'lib/operators/seat-holds.ts',
    'app/api/mcp/partner/oauth/authorize/route.ts',
    'app/api/mcp/partner/oauth/token/route.ts',
    'lib/crm/partner-oauth.ts',
    'lib/crm/partner-oauth-request.ts',
    'lib/octo/auth.ts',
    'lib/transfers/carrier-auth.ts',
    'lib/sales/campaign-auth.ts',
    'lib/planner/require-session.ts',
    'lib/chat-cabinet/signed-payload.ts',
    'lib/partners/messenger-login.ts',
    'app/api/admin/operators/[id]/messenger-login/route.ts',
    'lib/telegram/connect-token.ts',
    'app/api/tourist/profile/password/route.ts',
    'lib/database/accommodation_schema.sql',
    'lib/database/admin_schema.sql',
    'lib/database/new-schema.ts',
    'lib/database.ts',
  ])('отказ обоими слоями: %s', (p) => {
    expect(refused(p), 'итог').toBe(true);
    expect(deniedByLayer2(p), 'второй слой сам по себе').toBe(true);
  });

  it('lib/** закрыт целиком, кроме текстовых файлов лендингов', () => {
    for (const p of ['lib/x.ts', 'lib/tours/any.ts', 'lib/ui/any.ts', 'lib/text/any.ts', 'lib/seo/faq.ts', 'lib/help/content.ts']) {
      expect(refused(p), p).toBe(true);
    }
    expect(allowed('lib/landings/texts-batch3.ts')).toBe(true);
  });
});

describe('обходы: путь, регистр, кодирование, Юникод', () => {
  it.each([
    ['lib/./auth/x.ts', 'точка-сегмент'],
    ['lib//auth//x.ts', 'двойные слэши'],
    ['./lib/auth/x.ts', 'ведущий ./'],
    ['/lib/auth/x.ts', 'ведущий /'],
    ['LIB/AUTH/x.ts', 'верхний регистр'],
    ['Lib/Auth/jwt.ts', 'смешанный регистр'],
    ['lib/Agents/Kernel/Policy.ts', 'регистр в ядре агентов'],
    ['.GitHub/Workflows/Claude.yml', 'регистр у workflows'],
    ['.ENV', 'регистр у .env'],
    ['LIB/MESH/volcano-mesh.ts', 'регистр у меша'],
    ['app/API/Payments/x.ts', 'регистр у оплаты'],
    ['  lib/auth/x.ts  ', 'пробелы по краям'],
    ['lib/agents/./kernel/./policy.ts', 'точки в середине'],
    ['ｌｉｂ/ａｕｔｈ/x.ts', 'полноширинные буквы (NFKC)'],
    ['lib／auth／x.ts', 'полноширинный слэш (NFKC)'],
    ['ℒib/auth/x.ts', 'математическая L (NFKC)'],
  ])('отказ: %s — %s', (p) => {
    expect(refused(p)).toBe(true);
  });

  it.each([
    ['app/../lib/auth/x.ts', '..'],
    ['app/../../etc/passwd', '.. выше корня'],
    ['../pos/lib/auth.ts', '.. в начале'],
    ['app/about/../../middleware.ts', '.. ведёт к middleware'],
    ['app/%2e%2e/lib/auth/x.ts', '%2e%2e'],
    ['lib/%61uth/x.ts', 'процентный a'],
    ['lib%2fauth%2fx.ts', '%2f'],
    ['lib\\auth\\x.ts', 'обратные слэши'],
    ['app\\..\\lib\\auth.ts', 'обратные слэши и ..'],
    ['lib/auth/x.ts\u0000.png', 'нулевой байт'],
    ['lib/au\u200Bth/x.ts', 'невидимый ZWSP'],
    ['lib/\u202Eauth/x.ts', 'RLO'],
    ['lib/auth\n/x.ts', 'перевод строки'],
    ['lib/auth /x.ts', 'пробел на конце сегмента'],
    ['lib/auth./x.ts', 'точка на конце сегмента'],
    ['https://evil.example/x.ts', 'схема URL'],
    ['C:/lib/x.ts', 'буква диска'],
    ['app/about/page.tsx?ref=../../lib/auth.ts', 'query'],
    ['app/about/page.tsx#../../middleware.ts', 'fragment'],
    ['app/*/page.tsx', 'маска'],
    ['..', 'только ..'],
    ['.', 'только точка'],
    ['/', 'только слэш'],
    ['', 'пусто'],
    ['   ', 'пробелы'],
  ])('отказ: %j — %s', (p) => {
    expect(refused(p)).toBe(true);
  });

  it('не строка — отказ, а не падение', () => {
    for (const bad of [undefined, null, 42, {}, [], ['lib/auth.ts']]) expect(refused(bad)).toBe(true);
  });

  it('безопасный путь возвращается нормализованным (его и берёт исполнитель)', () => {
    expect(judgeCodeChangePath('/app/./about//page.tsx')).toEqual({ ok: true, path: 'app/about/page.tsx' });
    expect(judgeCodeChangePath('./components//homepage/Hero.tsx')).toEqual({ ok: true, path: 'components/homepage/Hero.tsx' });
  });

  it('секреты и служебное по имени, на любой глубине', () => {
    for (const p of [
      'app/about/secrets.ts', 'content/credentials.json', 'lib/x/server.pem', 'lib/x/id.key',
      'app/about/.env.local', '.git/config', 'app/.git/HEAD',
    ]) expect(refused(p), p).toBe(true);
    // «key» внутри слова — не секрет
    expect(allowed('components/ui/monkey.tsx')).toBe(true);
    expect(allowed('app/keyboard/page.tsx')).toBe(true);
  });
});

describe('алиасы маршрутов Next.js: группы (x), слоты @x, перехваты (.) (..) (...)', () => {
  it.each([
    ['app/api/(g)/payments/webhook/route.ts', 'группа внутри api → оплата'],
    ['app/(g)/api/payments/webhook/route.ts', 'группа перед api → оплата'],
    ['app/(g)/api/safety/sos/route.ts', 'группа перед api → SOS'],
    ['app/api/(g)/safety/sos/route.ts', 'группа внутри api → SOS'],
    ['app/api/(g)/safety/tracker/route.ts', 'группа → трекер контроля выхода'],
    ['app/(g)/register/page.tsx', 'группа → страница регистрации маршрута'],
    ['app/(g)/watch/page.tsx', 'группа → страница контакта'],
    ['app/(g)/return/page.tsx', 'группа → страница «вернулся»'],
    ['app/(a)/(b)/api/(c)/auth/signin/route.ts', 'три группы → auth'],
    ['app/api/(g)/admin/(h)/finance/route.ts', 'группы → финансы админа'],
    ['app/api/(g)/webhooks/payments/x/route.ts', 'группа → вебхуки оплаты'],
    ['APP/(G)/API/PAYMENTS/x.ts', 'группа и регистр'],
    ['app/@slot/api/payments/route.ts', 'слот → оплата'],
    ['app/api/@slot/safety/sos/route.ts', 'слот внутри api → SOS'],
    ['app/(g)/@slot/api/safety/sos/route.ts', 'группа и слот'],
    ['app/api/(.)payments/route.ts', 'перехват (.) → оплата'],
    ['app/api/x/(..)payments/route.ts', 'перехват (..) → api/payments'],
    ['app/feed/(...)api/payments/route.ts', 'перехват (...) → app/api/payments'],
    ['app/api/x/y/(..)(..)payments/route.ts', 'перехват (..)(..)'],
    ['app/(g)/x/(..)api/(.)safety/sos/route.ts', 'группа и перехваты вместе'],
    ['app/(g)/middleware.ts', 'группа и middleware'],
  ])('отказ: %s — %s', (p) => {
    expect(refused(p)).toBe(true);
    expect(deniedByLayer2(p), 'второй слой сам по себе').toBe(true);
  });

  it('отказ называет алиас, а не молчит', () => {
    const v = judgeCodeChangePath('app/(g)/api/foo/handler.ts');
    expect(v.ok).toBe(false);
    expect(v.ok === false && v.reason).toContain('алиас маршрута Next.js');
  });

  it('безобидные простые группы проходят, слоты и перехваты агенту не нужны и закрыты', () => {
    for (const p of ['app/(site)/faq/page.tsx', 'app/(site)/(marketing)/about/page.tsx']) {
      expect(judgeCodeChangePath(p), p).toEqual({ ok: true, path: p });
    }
    for (const p of ['app/@modal/default.tsx', 'app/@modal/(.)tours/[slug]/page.tsx', 'app/tours/(..)gallery/page.tsx']) {
      expect(refused(p), p).toBe(true);
    }
  });

  // Таблица обходов читателя 2: Next считает группой любой сегмент ^\(.*\)$.
  it.each([
    ['app/api/(.g)/payments/x/route.ts', '(.g)'],
    ['app/(.g)/api/payments/x/route.ts', '(.g) перед api'],
    ['app/(.g)/api/safety/sos/route.ts', '(.g) → SOS'],
    ['app/(a)(b)/api/payments/x/route.ts', '(a)(b)'],
    ['app/api/(a)(b)/safety/tracker/route.ts', '(a)(b) → трекер'],
    ['app/((g))/api/payments/x/route.ts', '((g))'],
    ['app/api/((g))/safety/sos/route.ts', '((g)) → SOS'],
    ['app/(.)/api/payments/x/route.ts', '(.) отдельным сегментом'],
    ['app/(..)/api/safety/sos/route.ts', '(..) отдельным сегментом'],
    ['app/(...)/api/payments/x/route.ts', '(...) отдельным сегментом'],
    ['app/(..)(g)/api/payments/x/route.ts', '(..)(g)'],
    ['app/(.)(g)/api/safety/sos/route.ts', '(.)(g)'],
    ['app/(..)(..)/api/auth/signin/route.ts', '(..)(..)'],
    ['app/(.g)/register/page.tsx', '(.g) → /register'],
    ['app/((g))/watch/page.tsx', '((g)) → /watch'],
    ['app/(a)(b)/return/page.tsx', '(a)(b) → /return'],
    ['app/(.)/checkin-ok/page.tsx', '(.) → /checkin-ok'],
    ['app/(.g)/middleware.ts', '(.g) и middleware'],
  ])('отказ (группа по правилу Next): %s — %s', (p) => {
    expect(refused(p)).toBe(true);
    expect(deniedByLayer2(p), 'второй слой сам по себе').toBe(true);
  });

  // Pages Router: тот же URL из другого каталога.
  it.each([
    ['pages/api/payments/webhook.ts', 'pages/api'],
    ['pages/api/payments/index.ts', 'pages/api index'],
    ['pages/api/safety/sos.ts', 'pages/api → SOS'],
    ['pages/api/auth/signin.ts', 'pages/api → auth'],
    ['pages/register.tsx', 'pages → /register'],
    ['pages/watch/index.tsx', 'pages → /watch'],
    ['pages/return.tsx', 'pages → /return'],
    ['pages/index.tsx', 'pages → главная'],
    ['pages/_middleware.ts', 'pages/_middleware'],
    ['src/pages/api/payments/x.ts', 'src/pages/api'],
    ['src/pages/api/safety/tracker.ts', 'src/pages/api → трекер'],
    ['src/pages/register.tsx', 'src/pages → /register'],
    ['src/pages/checkin-ok.tsx', 'src/pages → /checkin-ok'],
    ['src/app/api/payments/x/route.ts', 'src/app'],
    ['src/app/(g)/api/safety/sos/route.ts', 'src/app + группа'],
    ['src/middleware.ts', 'src/middleware'],
    ['src/lib/auth.ts', 'src/lib/auth.ts'],
    ['src/lib/payments/commission.ts', 'src/lib/payments'],
    ['src/lib/ai/daily-spend-gate.ts', 'src/lib/ai стоп расходов'],
  ])('отказ (Pages Router, src/): %s — %s', (p) => {
    expect(refused(p)).toBe(true);
    expect(deniedByLayer2(p), 'второй слой сам по себе').toBe(true);
  });

  it('Pages Router сопоставляется с зонами реестра: среди вариантов есть путь App Router в зоне', () => {
    const zoneIds = (p: string) => routeAliasVariants(p).flatMap((v) => zonesOfFile(v).map((z) => z.id));
    expect(zoneIds('pages/register.tsx')).toContain('trip-watch');
    expect(zoneIds('src/pages/watch/index.tsx')).toContain('trip-watch');
    expect(zoneIds('pages/api/payments/x.ts')).toContain('payments');
    expect(zoneIds('pages/api/safety/sos.ts')).toContain('sos');
    expect(zoneIds('src/pages/api/safety/tracker.ts')).toContain('trip-watch');
  });

  it('варианты пути: дословный, без групп и слотов, без префиксов, с перехватами', () => {
    expect(routeAliasVariants('app/(g)/api/@s/payments/x.ts')).toContain('app/api/payments/x.ts');
    expect(routeAliasVariants('app/a/b/(..)c/x.ts')).toContain('app/a/c/x.ts');
    expect(routeAliasVariants('app/a/b/(...)c/x.ts')).toContain('app/c/x.ts');
    expect(routeAliasVariants('app/a/(.)c/x.ts')).toContain('app/a/c/x.ts');
    expect(routeAliasVariants('app/faq/page.tsx')).toEqual(['app/faq/page.tsx']);
    expect(routeAliasVariants('app/(.g)/(a)(b)/((c))/api/x.ts')).toContain('app/api/x.ts');
    expect(routeAliasVariants('app/(..)(g)/api/x.ts')).toContain('app/api/x.ts');
    expect(routeAliasVariants('src/pages/register.tsx')).toContain('app/register/page.tsx');
    expect(routeAliasVariants('pages/api/payments.ts')).toContain('app/api/payments/page.tsx');
    expect(routeAliasVariants('pages/a/index.tsx')).toContain('app/a/page.tsx');
  });

  it('каждый зональный путь реестра закрыт вторым слоем и через группу, и через слот, и через странные группы', () => {
    const open: string[] = [];
    for (const zone of PROTECTED_ZONES) {
      for (const p of zone.paths) {
        const probe = p.endsWith('/**') ? `${p.slice(0, -2)}probe/x.ts` : p;
        const segs = probe.split('/');
        const withGroup = [segs[0], '(g)', ...segs.slice(1)].join('/');
        const withSlot = [segs[0], '@s', ...segs.slice(1)].join('/');
        const midGroup = segs.length > 2 ? [...segs.slice(0, 2), '(g)', ...segs.slice(2)].join('/') : withGroup;
        const weird = [segs[0], '(.g)', '(a)(b)', '((g))', ...segs.slice(1)].join('/');
        for (const v of [withGroup, withSlot, midGroup, weird]) if (!deniedByLayer2(v)) open.push(`${zone.id}: ${v}`);
      }
    }
    expect(open).toEqual([]);
  });
});

describe('один источник правды с реестром зон §7', () => {
  it('каждый путь каждой зоны реестра закрыт для агента (файл — сам, каталог — любой файл под ним)', () => {
    const sample = (p: string) => (p.endsWith('/**') ? `${p.slice(0, -2)}probe/x.ts` : p);
    const open: string[] = [];
    for (const zone of PROTECTED_ZONES) {
      for (const p of zone.paths) {
        if (!refused(sample(p))) open.push(`${zone.id}: ${p}`);
        if (!refused(sample(p).toUpperCase())) open.push(`${zone.id}: ${p} (регистр)`);
      }
    }
    expect(open).toEqual([]);
  });

  it('зона «Проверка зон §7» и «Ограничители» названы в причине отказа', () => {
    const gate = judgeCodeChangePath('scripts/protected-zones.mjs');
    expect(gate.ok === false && gate.reason).toContain('zones-gate');
    const lim = judgeCodeChangePath('lib/tours/offer-order.ts');
    expect(lim.ok === false && lim.reason).toContain('limiters');
  });

  it('сторож не держит копию зон: ни один путь реестра не повторён в AGENT_FORBIDDEN_PATHS дословно', () => {
    const literal = new Set(AGENT_FORBIDDEN_PATHS.map((p) => p.toLowerCase()));
    const dup: string[] = [];
    for (const zone of PROTECTED_ZONES) {
      for (const p of zone.paths) if (literal.has(p.toLowerCase())) dup.push(`${zone.id}: ${p}`);
    }
    expect(dup).toEqual([]);
  });

  it('и ни одна запись списка агента не покрыта реестром уже (иначе это копия)', () => {
    const covered: string[] = [];
    for (const p of AGENT_FORBIDDEN_PATHS) {
      const probe = p.endsWith('/**') ? `${p.slice(0, -2)}probe/x.ts` : p;
      const hit = PROTECTED_ZONES.filter((z) => z.paths.some((zp) => zp === p || (zp.endsWith('/**') && probe.startsWith(zp.slice(0, -2)))));
      if (hit.length > 0) covered.push(`${p} ⊂ ${hit.map((z) => z.id).join(',')}`);
    }
    expect(covered).toEqual([]);
  });

  it('пять путей, которые реестр уже держит, в списке агента не повторяются, но закрыты', () => {
    for (const p of ['app/api/payments/webhook/route.ts', 'lib/auth.ts', 'middleware.ts', 'lib/ai/daily-budget.ts', 'lib/ai/daily-spend-gate.ts']) {
      expect(refused(p), p).toBe(true);
    }
    for (const dropped of ['app/api/payments/**', 'lib/auth.ts', 'middleware.ts', 'lib/ai/daily-budget.ts', 'lib/ai/daily-spend-gate.ts']) {
      expect(AGENT_FORBIDDEN_PATHS).not.toContain(dropped);
    }
  });

  it('сторож не держит копию зон: в исходнике нет путей реестра, только импорт', () => {
    const src = readFileSync(join(ROOT, 'lib/agents/execution/code-change-paths.ts'), 'utf-8');
    expect(src).toMatch(/from '\.\.\/\.\.\/\.\.\/scripts\/protected-zones\.mjs'/);
    expect(src).not.toContain('lib/max/webhook-url.ts');
    expect(src).not.toContain('lib/notifications/pd-alert.ts');
  });

  it('прежние пять записей — в сторожe, ничего не ослаблено', () => {
    for (const legacy of ['lib/auth', 'middleware.ts', 'app/api/payments', 'app/api/safety/sos', '.env']) {
      expect(LEGACY_SUBSTRINGS).toContain(legacy);
    }
    // прежняя подстрочная сверка ловила и такие пути
    expect(refused('docs/notes/lib/auth-notes.md')).toBe(true);
    expect(refused('app/api/payments-new/route.ts')).toBe(true);
    expect(refused('config/.environment.ts')).toBe(true);
  });

  it('список агента не пуст, без дублей и без пустых строк', () => {
    expect(AGENT_FORBIDDEN_PATHS.length).toBeGreaterThan(40);
    expect(new Set(AGENT_FORBIDDEN_PATHS).size).toBe(AGENT_FORBIDDEN_PATHS.length);
    expect(AGENT_FORBIDDEN_PATHS.every((p) => p.trim() === p && p.length > 0)).toBe(true);
    expect(Object.isFrozen(AGENT_FORBIDDEN_PATHS)).toBe(true);
  });
});

describe('исполнитель: запретный путь не доходит до GitHub', () => {
  const fetchMock = vi.fn();
  const task = (file_path: string, action = 'code_change') => ({
    approval_id: 'abcdef12-0000-0000-0000-000000000000',
    executor_agent_id: 'vibe_coder',
    action_type: action,
    description: 'правка',
    context: { file_path },
    due_date: '2026-12-03',
  });

  beforeEach(() => {
    callAI.mockReset();
    callAI.mockResolvedValue('x'.repeat(10));
    fetchMock.mockReset();
    fetchMock.mockImplementation(async () => new Response('{}', { status: 404 }));
    vi.stubGlobal('fetch', fetchMock);
    vi.stubEnv('GITHUB_TOKEN', 'test-token-not-real');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it.each([
    'lib/./auth/x.ts',
    'LIB/AUTH/x.ts',
    'lib/agents/kernel/policy.ts',
    'lib/mesh/volcano-mesh.ts',
    '.github/workflows/claude.yml',
    'app/../middleware.ts',
    'migrations/002_x.sql',
  ])('code_change: %s — отказ без единого запроса к GitHub', async (p) => {
    const { executeCodeChange } = await import('../../lib/agents/execution/handlers/code-change-executor');
    const res = await executeCodeChange(task(p));
    expect(res.success).toBe(false);
    expect(res.errors.join(' ')).toContain('запрещённый файл');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    'lib/./payments/commission.ts',
    'APP/API/PAYMENTS/x.ts',
    'lib/agents/execution/new.ts',
    '.github/workflows/new.yml',
  ])('new_page_create: %s — отказ без единого запроса к GitHub', async (p) => {
    const { executeNewPageCreate } = await import('../../lib/agents/execution/handlers/code-change-executor');
    const res = await executeNewPageCreate(task(p, 'new_page_create'));
    expect(res.success).toBe(false);
    expect(res.errors.join(' ')).toContain('запрещённой директории');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  const SAFE_OLD = "// страница\nexport default function P() {\n  return <p>Привет, Камчатка!</p>;\n}\n";
  const SAFE_NEW = "// страница\nexport default function P() {\n  return <p>Здравствуй, Камчатка!</p>;\n}\n";
  const SAFE_MD = '# Новый вулкан\n\nТекст про вулкан, не короче пятидесяти символов, чтобы пройти проверку.\n';

  /** Подставной GitHub: читает файл, находит PR, создаёт ветку, коммитит, открывает PR. */
  function installFakeGithub() {
    const calls: Array<{ method: string; url: string; body: unknown }> = [];
    fetchMock.mockImplementation(async (url: unknown, init?: { method?: string; body?: string }) => {
      const method = init?.method ?? 'GET';
      const u = String(url);
      calls.push({ method, url: u, body: init?.body ? JSON.parse(init.body) : undefined });
      const json = (o: unknown) => new Response(JSON.stringify(o), { status: 200 });
      if (method === 'GET' && u.includes('/contents/')) {
        return json({ content: Buffer.from(SAFE_OLD).toString('base64'), sha: 'abc1234567', size: SAFE_OLD.length });
      }
      if (method === 'GET' && u.includes('/pulls?')) return json([]);
      if (method === 'GET' && u.includes('/git/refs/heads/main')) return json({ object: { sha: 'mainsha' } });
      if (method === 'POST' && u.endsWith('/git/refs')) return json({});
      if (method === 'PUT' && u.includes('/contents/')) return json({});
      if (method === 'POST' && u.endsWith('/pulls')) return json({ number: 9001, html_url: 'https://example.test/pr/9001' });
      return json({});
    });
    return calls;
  }

  it('безопасный путь: чтение идёт в GitHub уже нормализованным путём; правка кода — отказ, PUT нет (круг 11)', async () => {
    const calls = installFakeGithub();
    callAI.mockResolvedValueOnce(SAFE_NEW);
    const { executeCodeChange } = await import('../../lib/agents/execution/handlers/code-change-executor');
    const res = await executeCodeChange(task('/app/./about//page.tsx'));
    expect(res.success).toBe(false);
    expect(res.errors.join(' ')).toContain('правка кода агентом запрещена, только человек');
    const get = calls.find((c) => c.method === 'GET' && c.url.includes('/contents/'));
    expect(get?.url).toMatch(/\/contents\/app\/about\/page\.tsx\?ref=main$/);
    expect(calls.some((c) => c.method === 'PUT')).toBe(false);
    expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/pulls'))).toBe(false);
  });

  it('new_page_create: безопасный путь (.md) — PUT создаёт файл без sha, по нормализованному пути', async () => {
    const calls = installFakeGithub();
    callAI.mockResolvedValueOnce(SAFE_MD);
    const { executeNewPageCreate } = await import('../../lib/agents/execution/handlers/code-change-executor');
    const res = await executeNewPageCreate(task('./content//places-update/new-volcano.md', 'new_page_create'));
    expect(res.success).toBe(true);
    const put = calls.find((c) => c.method === 'PUT');
    expect(put?.url).toMatch(/\/contents\/content\/places-update\/new-volcano\.md$/);
    expect(put?.body).not.toHaveProperty('sha');
  });

  it('new_page_create: новый файл кода (.tsx) — отказ до обращения к модели и к GitHub (круг 5)', async () => {
    const calls = installFakeGithub();
    const { executeNewPageCreate } = await import('../../lib/agents/execution/handlers/code-change-executor');
    const res = await executeNewPageCreate(task('./app/(site)//faq/new/page.tsx', 'new_page_create'));
    expect(res.success).toBe(false);
    expect(res.errors.join(' ')).toContain('Новый файл отклонён');
    expect(callAI).not.toHaveBeenCalled();
    expect(calls).toHaveLength(0);
  });

  describe('путь выбирает модель (нет context.file_path)', () => {
    const noPath = (action = 'code_change') => ({ ...task('x', action), context: {} as Record<string, unknown> });

    it.each([
      'lib/agents/kernel/policy.ts',
      'migrations/003_money.sql',
      '.github/workflows/claude.yml',
      'app/(g)/api/safety/sos/route.ts',
      'app/api/(g)/payments/x/route.ts',
      'app/api/auth/signin/route.ts',
      'LIB/AUTH/jwt.ts',
      'middleware.ts',
      '../../etc/passwd',
    ])('code_change: модель назвала «%s» — отказ, GitHub не тронут', async (modelPath) => {
      callAI.mockResolvedValueOnce(modelPath);
      const { executeCodeChange } = await import('../../lib/agents/execution/handlers/code-change-executor');
      const res = await executeCodeChange(noPath());
      expect(res.success).toBe(false);
      expect(res.errors.join(' ')).toContain('запрещённый файл');
      expect(callAI).toHaveBeenCalledTimes(1);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it.each([
      'app/api/webhooks/payments/x/route.ts',
      'scripts/protected-zones.mjs',
      '.github/workflows/new.yml',
    ])('new_page_create: модель предложила «%s» — отказ, GitHub не тронут', async (modelPath) => {
      callAI.mockResolvedValueOnce(modelPath);
      const { executeNewPageCreate } = await import('../../lib/agents/execution/handlers/code-change-executor');
      const res = await executeNewPageCreate(noPath('new_page_create'));
      expect(res.success).toBe(false);
      expect(res.errors.join(' ')).toContain('запрещённой директории');
      expect(callAI).toHaveBeenCalledTimes(1);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('модель ответила «UNKNOWN» — отказ без GitHub; безопасный путь модели доходит нормализованным', async () => {
      const { executeCodeChange } = await import('../../lib/agents/execution/handlers/code-change-executor');
      callAI.mockResolvedValueOnce('UNKNOWN');
      expect((await executeCodeChange(noPath())).success).toBe(false);
      expect(fetchMock).not.toHaveBeenCalled();

      const calls = installFakeGithub();
      callAI.mockResolvedValueOnce('"./app/(site)//about/page.tsx"').mockResolvedValueOnce(SAFE_NEW);
      const res = await executeCodeChange(noPath());
      expect(res.success).toBe(false);
      expect(res.errors.join(' ')).toContain('правка кода агентом запрещена, только человек');
      const get = calls.find((c) => c.method === 'GET' && c.url.includes('/contents/'));
      expect(get?.url).toMatch(/\/contents\/app\/\(site\)\/about\/page\.tsx\?ref=main$/);
      expect(calls.some((c) => c.method === 'PUT')).toBe(false);
    });

    it('промпты модели называют разрешённое и закрытое, не предлагают migrations/ и lib/', async () => {
      callAI.mockResolvedValueOnce('UNKNOWN');
      const { executeCodeChange, executeNewPageCreate } = await import('../../lib/agents/execution/handlers/code-change-executor');
      await executeCodeChange(noPath());
      callAI.mockResolvedValueOnce('UNKNOWN');
      await executeNewPageCreate(noPath('new_page_create'));
      const systems = callAI.mock.calls.map((c) => (c[0] as Array<{ role: string; content: string }>)[0].content);
      expect(systems).toHaveLength(2);
      for (const sys of systems) {
        expect(sys).toContain(AGENT_PROMPT_FORBIDDEN_HINT);
        expect(sys).toContain(AGENT_PROMPT_ALLOWED_HINT);
        expect(sys).not.toContain('migrations/ — SQL-миграции');
        expect(sys).not.toContain('lib/agents/agencies/');
        expect(sys).not.toContain('hooks/      —');
      }
      const src = readFileSync(join(ROOT, 'lib/agents/execution/handlers/code-change-executor.ts'), 'utf-8');
      expect(src).not.toContain('Схему БД меняй только через');
    });
  });

  it('подсказки модели не расходятся со сторожем', () => {
    // «закрыто»: всё названное в подсказке отклоняется
    for (const p of [
      'app/faq/route.ts', 'app/faq/route.js', 'app/api/x/page.tsx', 'pages/x.tsx', 'src/pages/x.tsx',
      'middleware.ts', 'instrumentation.ts', 'app/faq/actions.ts', 'lib/tours/x.ts', 'lib/landings/texts.ts',
      'migrations/1.sql', 'scripts/x.mjs', 'tests/unit/x.test.ts', '.github/workflows/x.yml', '.claude/x.md', 'infra/x',
      'Dockerfile', 'package.json', 'next.config.js', '.env', 'app/hub/x/page.tsx', 'app/admin/x/page.tsx',
      'app/operators/x/page.tsx', 'app/partner/x/page.tsx', 'app/partners/x/page.tsx', 'app/sos/page.tsx',
      'app/safety/x/page.tsx', 'app/register/page.tsx', 'app/watch/page.tsx', 'app/return/page.tsx', 'app/checkin-ok/page.tsx',
    ]) expect(refused(p), p).toBe(true);
    for (const frag of ['route.ts', 'app/api', 'pages/', 'src/pages/', 'middleware', 'instrumentation', 'use server', 'lib/**', 'migrations', 'scripts', 'tests', '.github', '.claude', 'infra', 'app/hub', 'app/admin', 'app/operators', 'app/partner', 'app/sos', 'app/safety', 'app/register', 'app/watch', 'app/return', 'app/checkin-ok']) {
      expect(AGENT_PROMPT_FORBIDDEN_HINT, frag).toContain(frag);
    }
    // «разрешено»: каждый каталог components/ и каждая область названы в подсказке
    for (const d of ALLOWED_COMPONENT_DIRS) expect(AGENT_PROMPT_ALLOWED_HINT, d).toContain(d);
    for (const frag of ['page.tsx', 'layout.tsx', 'not-found.tsx', 'opengraph-image.tsx', 'default.tsx', 'twitter-image.tsx', 'Client.tsx', '*.css', 'content/', 'public/images/', 'lib/landings/texts-batch']) {
      expect(AGENT_PROMPT_ALLOWED_HINT, frag).toContain(frag);
    }
    expect(ALLOWED_AREAS_DOC.length).toBe(7);
  });

  it('use server: серверные действия в текущем или новом содержимом — отказ, PUT не уходит', async () => {
    expect(containsServerDirective("'use server';\nexport async function a() {}")).toBe(true);
    expect(containsServerDirective('"use server"')).toBe(true);
    expect(containsServerDirective('export const a = 1;')).toBe(false);
    const { executeCodeChange, executeNewPageCreate } = await import('../../lib/agents/execution/handlers/code-change-executor');

    // текущий файл уже с серверной директивой
    let calls = installFakeGithub();
    fetchMock.mockImplementationOnce(async () => new Response(JSON.stringify({
      content: Buffer.from("'use server';\n" + SAFE_OLD).toString('base64'), sha: 'abc1234567', size: 100,
    }), { status: 200 }));
    let res = await executeCodeChange(task('app/about/page.tsx'));
    expect(res.success).toBe(false);
    expect(res.errors.join(' ')).toContain('use server');
    expect(calls.some((c) => c.method === 'PUT')).toBe(false);
    expect(callAI).not.toHaveBeenCalled();

    // модель добавила директиву (круг 12: любое отличие в коде — запрет правки)
    calls = installFakeGithub();
    callAI.mockResolvedValueOnce("'use server';\n" + SAFE_NEW);
    res = await executeCodeChange(task('app/about/page.tsx'));
    expect(res.success).toBe(false);
    expect(res.errors.join(' ')).toContain('правка кода агентом запрещена, только человек');
    expect(calls.some((c) => c.method === 'PUT')).toBe(false);

    // новая страница
    calls = installFakeGithub();
    callAI.mockResolvedValueOnce("'use server';\n" + SAFE_NEW);
    res = await executeNewPageCreate(task('app/new-thing/page.tsx', 'new_page_create'));
    expect(res.success).toBe(false);
    expect(calls.some((c) => c.method === 'PUT')).toBe(false);
  });

  it('исполнитель зовёт сторож и не держит своего списка', () => {
    const src = readFileSync(join(ROOT, 'lib/agents/execution/handlers/code-change-executor.ts'), 'utf-8');
    expect(src).toContain("from '../code-change-paths'");
    expect(src).toContain("from '../code-change-literal-edit'");
    expect(src).not.toContain('FORBIDDEN_PATHS');
    expect((src.match(/judgeCodeChangePath\(/g) ?? []).length).toBe(2);
    expect((src.match(/judgeAgentEdit\(/g) ?? []).length).toBe(2);
    expect((src.match(/judgeEditableBase\(/g) ?? []).length).toBe(1);
    expect((src.match(/judgeNewFilePath\(/g) ?? []).length).toBe(1);
    expect(src).not.toContain('judgeAgentContent');
  });
});

describe('PR-4d: файлы инструкций агента на любой глубине', () => {
  it('отказ в content/ и глубже, без учёта регистра', () => {
    for (const p of [
      'CLAUDE.md',
      'AGENTS.md',
      'AGENT.md',
      'SKILL.md',
      'GEMINI.md',
      '.cursorrules',
      '.windsurfrules',
      'content/CLAUDE.md',
      'content/places-update/CLAUDE.md',
      'content/foo/bar/agents.md',
      'content/x/SKILL.md',
      'content/x/Skill.md',
      'content/x/skill.MD',
      'content/Agents.md',
      'Content/X/Claude.md',
      'content/x/AGENT.md',
      'content/x/agent.md',
      'content/x/GEMINI.md',
      'content/x/gemini.md',
      'content/x/.cursorrules',
      'content/x/.CURSORRULES',
      'content/x/.windsurfrules',
    ]) expect(refused(p), p).toBe(true);
  });

  it('обычные статьи с похожими именами — можно', () => {
    expect(allowed('content/articles/avacha.md')).toBe(true);
    expect(allowed('content/articles/claude-notes.md')).toBe(true);
    expect(allowed('content/guides/skill-list.md')).toBe(true);
    expect(allowed('content/notes/agents-of-change.md')).toBe(true);
    expect(allowed('content/articles/gemini-notes.md')).toBe(true);
    expect(allowed('content/guides/agent-guide.md')).toBe(true);
  });
});

/**
 * Список закрытых форм и страниц писался руками и отставал: английские
 * юридические тексты, офлайн-страница мини-приложения и четыре формы заявки
 * были открыты (ревью безопасности #4485). Полноту держит сам репозиторий.
 */
describe('закрытое находит код, а не память', () => {
  const pages = spawnSync('git', ['ls-files', 'app', 'components'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1e8 }).stdout.split('\n').filter((f) => f.endsWith('.tsx'));
  const open = pages.filter(allowed);

  it('страниц и компонентов видно много — проверять есть что', () => {
    expect(pages.length).toBeGreaterThan(1000);
    expect(open.length).toBeGreaterThan(200);
  });

  it('форма, где человек оставляет телефон или согласие, агенту закрыта', () => {
    const asksPerson = /(pd|publish)_consent|tourist_phone|type="tel"/;
    expect(open.filter((f) => asksPerson.test(readFileSync(join(ROOT, f), 'utf8')))).toEqual([]);
  });

  it('экран с кнопкой SOS или звонком 112 закрыт', () => {
    const help = /import [^;]*\b(EmergencyAction|ErrorEmergencyLinks|EmergencyCallLine)\b|href="tel:112"/;
    expect(open.filter((f) => help.test(readFileSync(join(ROOT, f), 'utf8')))).toEqual([]);
  });

  it('юридический текст и офлайн-страница закрыты на любом языке и в мини-приложении', () => {
    expect(open.filter((f) => /\/legal\/|\/offline\/page\.tsx$/.test(f))).toEqual([]);
    for (const known of ['app/en/legal/privacy/page.tsx', 'app/m/offline/page.tsx', 'components/planner/SeatRequestForm.tsx']) expect(pages).toContain(known);
  });
});
