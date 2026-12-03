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
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PROTECTED_ZONES } from '../../scripts/protected-zones.mjs';
import {
  AGENT_FORBIDDEN_PATHS,
  AGENT_PROMPT_FORBIDDEN_HINT,
  LEGACY_SUBSTRINGS,
  judgeCodeChangePath,
  routeAliasVariants,
} from '../../lib/agents/execution/code-change-paths';

const callAI = vi.hoisted(() => vi.fn(async (..._a: unknown[]) => 'x'.repeat(10)));
vi.mock('@/lib/ai/providers', () => ({ callAIWithModelDirect: callAI }));
vi.mock('@/lib/ai/agent-models', () => ({ getModelForAgent: vi.fn(() => 'test-model') }));

const ROOT = process.cwd();
const refused = (p: unknown) => judgeCodeChangePath(p).ok === false;
const allowed = (p: unknown) => judgeCodeChangePath(p).ok === true;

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

  it('имена файлов secret/credentials — известный безопасный ложный отказ', () => {
    // Намеренно: лучше отказать лишний раз, чем пустить файл с секретом.
    expect(refused('content/articles/how-to-keep-secrets.md')).toBe(true);
    expect(refused('app/legal/credentials/page.tsx')).toBe(false); // каталог — не имя файла
    expect(refused('content/credentials.md')).toBe(true);
  });

  it('обычные пути агента проходят: страницы, компоненты, тексты', () => {
    for (const p of [
      'app/about/page.tsx',
      'components/home/Hero.tsx',
      'app/tours/[slug]/page.tsx',
      'app/(site)/faq/page.tsx',
      'content/articles/avacha.md',
      'lib/tours/format-duration.ts',
      'app/(site)/faq/page.tsx',
      'app/(site)/(marketing)/about/page.tsx',
      'app/@modal/(.)tours/[slug]/page.tsx',
      'app/api/places/route.ts',
    ]) {
      const v = judgeCodeChangePath(p);
      expect(v, p).toEqual({ ok: true, path: p });
    }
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
    expect(judgeCodeChangePath('./components/Hero.tsx')).toEqual({ ok: true, path: 'components/Hero.tsx' });
  });

  it('секреты и служебное по имени, на любой глубине', () => {
    for (const p of [
      'app/about/secrets.ts', 'content/credentials.json', 'lib/x/server.pem', 'lib/x/id.key',
      'app/about/.env.local', '.git/config', 'app/.git/HEAD',
    ]) expect(refused(p), p).toBe(true);
    // «key» внутри слова — не секрет
    expect(allowed('components/monkey.tsx')).toBe(true);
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
  });

  it('отказ называет алиас, а не молчит', () => {
    const v = judgeCodeChangePath('app/(g)/api/safety/sos/route.ts');
    expect(v.ok).toBe(false);
    expect(v.ok === false && v.reason).toContain('алиас маршрута Next.js');
  });

  it('безобидные группы, слоты и перехваты проходят', () => {
    for (const p of [
      'app/(site)/faq/page.tsx',
      'app/(site)/(marketing)/about/page.tsx',
      'app/@modal/default.tsx',
      'app/@modal/(.)tours/[slug]/page.tsx',
      'app/tours/(..)gallery/page.tsx',
      'components/(ui)/Button.tsx',
    ]) {
      expect(judgeCodeChangePath(p), p).toEqual({ ok: true, path: p });
    }
  });

  it('варианты пути: дословный, без групп и слотов, без префиксов, с перехватами', () => {
    expect(routeAliasVariants('app/(g)/api/@s/payments/x.ts')).toContain('app/api/payments/x.ts');
    expect(routeAliasVariants('app/a/b/(..)c/x.ts')).toContain('app/a/c/x.ts');
    expect(routeAliasVariants('app/a/b/(...)c/x.ts')).toContain('app/c/x.ts');
    expect(routeAliasVariants('app/a/(.)c/x.ts')).toContain('app/a/c/x.ts');
    expect(routeAliasVariants('app/faq/page.tsx')).toEqual(['app/faq/page.tsx']);
  });

  it('каждый зональный путь реестра закрыт и через группу, и через слот', () => {
    const open: string[] = [];
    for (const zone of PROTECTED_ZONES) {
      for (const p of zone.paths) {
        const probe = p.endsWith('/**') ? `${p.slice(0, -2)}probe/x.ts` : p;
        const segs = probe.split('/');
        const withGroup = [segs[0], '(g)', ...segs.slice(1)].join('/');
        const withSlot = [segs[0], '@s', ...segs.slice(1)].join('/');
        const midGroup = segs.length > 2 ? [...segs.slice(0, 2), '(g)', ...segs.slice(2)].join('/') : withGroup;
        for (const v of [withGroup, withSlot, midGroup]) if (!refused(v)) open.push(`${zone.id}: ${v}`);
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

  const SAFE_OLD = "export const A = 1;\n".repeat(10);
  const SAFE_NEW = "export const A = 2;\n".repeat(10);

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

  it('безопасный путь: чтение и PUT идут в GitHub уже нормализованным путём', async () => {
    const calls = installFakeGithub();
    callAI.mockResolvedValueOnce(SAFE_NEW);
    const { executeCodeChange } = await import('../../lib/agents/execution/handlers/code-change-executor');
    const res = await executeCodeChange(task('/app/./about//page.tsx'));
    expect(res.success).toBe(true);
    const get = calls.find((c) => c.method === 'GET' && c.url.includes('/contents/'));
    expect(get?.url).toMatch(/\/contents\/app\/about\/page\.tsx$/);
    const put = calls.find((c) => c.method === 'PUT');
    expect(put?.url).toMatch(/\/contents\/app\/about\/page\.tsx$/);
    expect(put?.body).toMatchObject({ sha: 'abc1234567', branch: 'agent/code-abcdef12' });
    expect(Buffer.from((put?.body as { content: string }).content, 'base64').toString('utf-8')).toBe(SAFE_NEW);
    expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/pulls'))).toBe(true);
  });

  it('new_page_create: безопасный путь — PUT создаёт файл без sha, по нормализованному пути', async () => {
    const calls = installFakeGithub();
    callAI.mockResolvedValueOnce(SAFE_NEW);
    const { executeNewPageCreate } = await import('../../lib/agents/execution/handlers/code-change-executor');
    const res = await executeNewPageCreate(task('./app/(site)//faq/new/page.tsx', 'new_page_create'));
    expect(res.success).toBe(true);
    const put = calls.find((c) => c.method === 'PUT');
    expect(put?.url).toMatch(/\/contents\/app\/\(site\)\/faq\/new\/page\.tsx$/);
    expect(put?.body).not.toHaveProperty('sha');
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
      callAI.mockResolvedValueOnce('"./components//Hero.tsx"').mockResolvedValueOnce(SAFE_NEW);
      const res = await executeCodeChange(noPath());
      expect(res.success).toBe(true);
      expect(calls.find((c) => c.method === 'PUT')?.url).toMatch(/\/contents\/components\/Hero\.tsx$/);
    });

    it('промпты модели не предлагают migrations/ и называют закрытое', async () => {
      callAI.mockResolvedValueOnce('UNKNOWN');
      const { executeCodeChange, executeNewPageCreate } = await import('../../lib/agents/execution/handlers/code-change-executor');
      await executeCodeChange(noPath());
      callAI.mockResolvedValueOnce('UNKNOWN');
      await executeNewPageCreate(noPath('new_page_create'));
      const systems = callAI.mock.calls.map((c) => (c[0] as Array<{ role: string; content: string }>)[0].content);
      expect(systems).toHaveLength(2);
      for (const sys of systems) {
        expect(sys).toContain(AGENT_PROMPT_FORBIDDEN_HINT);
        expect(sys).not.toContain('migrations/ — SQL-миграции');
      }
      const src = readFileSync(join(ROOT, 'lib/agents/execution/handlers/code-change-executor.ts'), 'utf-8');
      expect(src).not.toContain('Схему БД меняй только через');
    });
  });

  it('подсказка модели не расходится со сторожем: каждый каталог из неё закрыт', () => {
    const dirs = AGENT_PROMPT_FORBIDDEN_HINT.split(/[,(]/).map((x) => x.trim()).filter((x) => /^(\.?[a-z]+)(\/[a-z/]+)?$/.test(x) && x.includes('/'));
    expect(dirs.length).toBeGreaterThan(8);
    for (const d of dirs) expect(refused(`${d}/probe/x.ts`), d).toBe(true);
    for (const d of ['.github', '.claude', 'migrations', 'scripts', 'tests', 'infra']) expect(refused(`${d}/probe/x.ts`), d).toBe(true);
  });

  it('исполнитель зовёт сторож и не держит своего списка', () => {
    const src = readFileSync(join(ROOT, 'lib/agents/execution/handlers/code-change-executor.ts'), 'utf-8');
    expect(src).toContain("from '../code-change-paths'");
    expect(src).not.toContain('FORBIDDEN_PATHS');
    expect((src.match(/judgeCodeChangePath\(/g) ?? []).length).toBe(2);
  });
});
