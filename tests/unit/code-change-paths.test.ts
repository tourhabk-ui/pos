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
  LEGACY_SUBSTRINGS,
  judgeCodeChangePath,
} from '../../lib/agents/execution/code-change-paths';

vi.mock('@/lib/ai/providers', () => ({ callAIWithModelDirect: vi.fn(async () => 'x'.repeat(10)) }));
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
  ])('отказ: %s', (p) => {
    const v = judgeCodeChangePath(p);
    expect(v.ok).toBe(false);
    expect(v).toHaveProperty('reason');
  });

  it('обычные пути агента проходят: страницы, компоненты, тексты', () => {
    for (const p of [
      'app/about/page.tsx',
      'components/home/Hero.tsx',
      'app/tours/[slug]/page.tsx',
      'app/(site)/faq/page.tsx',
      'content/articles/avacha.md',
      'lib/tours/format-duration.ts',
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
    expect(AGENT_FORBIDDEN_PATHS.length).toBeGreaterThan(20);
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

  it('безопасный путь доходит до GitHub уже нормализованным', async () => {
    const { executeCodeChange } = await import('../../lib/agents/execution/handlers/code-change-executor');
    await executeCodeChange(task('/app/./about//page.tsx'));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toMatch(/\/contents\/app\/about\/page\.tsx$/);
  });

  it('исполнитель зовёт сторож и не держит своего списка', () => {
    const src = readFileSync(join(ROOT, 'lib/agents/execution/handlers/code-change-executor.ts'), 'utf-8');
    expect(src).toContain("from '../code-change-paths'");
    expect(src).not.toContain('FORBIDDEN_PATHS');
    expect((src.match(/judgeCodeChangePath\(/g) ?? []).length).toBe(2);
  });
});
