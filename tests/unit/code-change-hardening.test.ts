/**
 * T-117 PR-4b: закрытие нефатальных рисков читателя 3 и обходов читателя 4
 * (раздел 7: комментарии в импорте, process, eval/Function/globalThis, NEXT_PUBLIC_*).
 *  1. «use server» с экранированием; 2. импорты серверного слоя и process.env в
 *  правках агента; 3. файлы и каталоги поимённо; 4. слова-триггеры, аббревиатуры
 *  и catch-all; 5. подсказка не расходится со сторожем; 6. сторож не попадает
 *  в клиентский код.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import {
  AGENT_FORBIDDEN_PATHS,
  AGENT_PROMPT_ALLOWED_HINT,
  APP_PAGE_BASENAMES,
  judgeCodeChangePath,
  judgeDenylistOnly,
} from '../../lib/agents/execution/code-change-paths';
import {
  containsServerDirective,
  decodeEscapes,
  forbiddenImportReason,
  judgeAgentContent,
} from '../../lib/agents/execution/code-change-content';

const callAI = vi.hoisted(() => vi.fn(async (..._a: unknown[]) => 'x'.repeat(10)));
vi.mock('@/lib/ai/providers', () => ({ callAIWithModelDirect: callAI }));
vi.mock('@/lib/ai/agent-models', () => ({ getModelForAgent: vi.fn(() => 'test-model') }));

const ROOT = process.cwd();
const refused = (p: unknown) => judgeCodeChangePath(p).ok === false;
const allowed = (p: unknown) => judgeCodeChangePath(p).ok === true;
const deniedByLayer2 = (p: unknown) => judgeDenylistOnly(p).ok === false;
const bad = (path: string, text: string) => judgeAgentContent(path, text).ok === false;
const good = (path: string, text: string) => judgeAgentContent(path, text).ok === true;
const PAGE = 'app/about/page.tsx';

describe('1. «use server» с экранированием', () => {
  it.each([
    "'use server';",
    '"use server"',
    "'use\\u0020server'",
    '"use\\x20server"',
    "'use\\u{20}server'",
    "'use\\040server'",
    "'\\u0075se server'",
    "'use\\x20\\x73erver'",
    "'use\\u0020\\u0073erver'",
    '`use server`',
    "'use  server'",
    "'use\\tserver'",
    "'use\\u00a0server'",
    "'use\\u200b server'",
    "'\\\\u0075se server'",
    "'use \\\nserver'",
    "'ｕｓｅ ｓｅｒｖｅｒ'",
  ])('директива найдена: %s', (src) => {
    expect(containsServerDirective(src + '\nexport async function a() {}'), src).toBe(true);
    expect(bad(PAGE, src + '\nexport const a = 1;'), src).toBe(true);
  });

  it('обычный код не задет', () => {
    for (const src of ['export const a = 1;', "const s = 'use client';", "const t = 'we use servers daily';", "// просто use и server"]) {
      expect(containsServerDirective(src), src).toBe(false);
    }
  });

  it('decodeEscapes раскрывает \\u, \\x, \\u{…}, восьмеричные и продолжение строки', () => {
    expect(decodeEscapes('a\\u0062\\x63\\u{64}\\145\\\nf')).toBe('abcdef');
    expect(decodeEscapes('\\u{110000}')).toBe('');
  });
});

describe('2. импорты серверного слоя и process.env в содержимом', () => {
  it.each([
    "import { pool } from '@/lib/db-pool';",
    'import { pool } from "@/lib/db-pool"',
    "import { q } from '@/lib/database';",
    "import { q } from '@/lib/database/queries';",
    "import { createPayment } from '@/lib/payments/commission';",
    "import { getSession } from '@/lib/auth';",
    "import { getSession } from '@/lib/auth/jwt';",
    "import { authOptions } from '@/lib/auth-helpers';",
    "import { eq } from '@/lib/security/constant-time-equal';",
    "import { GET } from '@/app/api/tours/route';",
    "import { x } from '@/lib/encryption';",
    "import { x } from '@/lib/config';",
    "import { x } from '@/lib/db/tours';",
    "import { x } from 'lib/payments/commission';", // baseUrl «.»
    "import { x } from 'app/api/x/route';",
    "import { x } from '../../lib/payments/commission';", // из app/about/page.tsx
    "import { x } from '../../../lib/db-pool';",
    "import { x } from './../../lib/auth';",
    "import { x } from '@/LIB/Payments/Commission';",
    "import { x } from '@/lib/payments/commission.ts';",
    "import x from '@/lib/db-pool'",
    "import '@/lib/db-pool';",
    "export { pool } from '@/lib/db-pool';",
    "export * from '@/lib/payments';",
    "const m = await import('@/lib/payments/commission');",
    "const m = require('@/lib/db-pool');",
    "const m = require('../../lib/auth');",
    "import { x } from '@/lib\\u002fpayments';",
    "import { x } from '@/lib\\x2fdb-pool';",
    "import { x } from '@\\u002flib/auth';",
    "const m = import(`@/lib/${name}`);",
    "const m = import(path);",
    "const m = import('@/lib/' + 'payments');",
    "const m = require(path);",
    "const m = require('@/lib/' + 'db-pool');",
    "const load = require;",
    "import fs from 'fs';",
    "import { readFile } from 'node:fs/promises';",
    "import { Pool } from 'pg';",
    "import cp from 'child_process';",
    "import { x } from 'node:crypto';",
  ])('отказ: %s', (src) => {
    expect(bad(PAGE, `${src}\nexport default function P() { return null; }`), src).toBe(true);
  });

  it.each([
    'const k = process.env.DATABASE_URL;',
    'const k = process.env["JWT_SECRET"];',
    "const k = process['env'].X;",
    "const k = process[`env`].X;",
    'const k = process?.env?.X;',
    'const k = process . env . X;',
    'const { env } = process;',
    'const p = process;',
    'const k = globalThis.process.env.X;',
    "const k = globalThis['process'].env.X;",
    'const k = window.process.env.X;',
    'const e = import.meta.env.X;',
    "const k = process.\\u0065nv.X;",
    'const k = process\n  .env\n  .X;',
  ])('process.env: %s', (src) => {
    expect(bad(PAGE, `${src}\nexport default function P() { return null; }`), src).toBe(true);
  });

  it('код презентации проходит', () => {
    expect(good(PAGE, [
      "import Link from 'next/link';",
      "import { Hero } from '@/components/homepage/Hero';",
      "import { formatPrice } from '@/lib/tours/format-price';",
      "import styles from './page.module.css';",
      "import type { Metadata } from 'next';",
      "const Lazy = dynamic(() => import('@/components/ui/Button'));",
      "const t = 'process is fine; env too';",
      "export default function About() { return <Hero />; }",
    ].join('\n'))).toBe(true);
    // относительный импорт соседа внутри того же дерева
    expect(good('app/faq/page.tsx', "import { A } from './_FaqClient';\nimport { B } from '../tours/shared';")).toBe(true);
    // слова lib/payments в прозе и в чужом пути не считаются импортом
    expect(good(PAGE, "const link = '/lib/payments is a folder';")).toBe(true);
  });

  it('файлы, не являющиеся кодом, не проверяются на импорты (md, txt); стили закрыты целиком', () => {
    expect(good('content/articles/x.md', "Пример: import x from '@/lib/db-pool' и process.env.X в тексте статьи.")).toBe(true);
    expect(bad('app/faq/faq.css', ".a { color: red; }")).toBe(true);
    // но «use server» ловится везде
    expect(bad('content/articles/x.md', "'use server'")).toBe(true);
  });

  it('mdx проверяется как код', () => {
    expect(bad('content/pages/x.mdx', "import { pool } from '@/lib/db-pool'\n\n# Заголовок")).toBe(true);
  });

  it('все файлы app/**: opengraph-image, layout, template, default, twitter-image проверяются так же', () => {
    for (const b of APP_PAGE_BASENAMES) {
      expect(bad(`app/faq/${b}.tsx`, "import { pool } from '@/lib/db-pool';"), b).toBe(true);
      expect(bad(`app/faq/${b}.tsx`, 'const k = process.env.X;'), b).toBe(true);
      expect(good(`app/faq/${b}.tsx`, 'export default function X() { return null; }'), b).toBe(true);
    }
  });

  it('forbiddenImportReason: относительный выход за корень и пустая строка', () => {
    expect(forbiddenImportReason('../../../../../etc/passwd', 'app/a/page.tsx')).toMatch(/за корень/);
    expect(forbiddenImportReason('', 'app/a/page.tsx')).toMatch(/пустой/);
    expect(forbiddenImportReason('next/link', 'app/a/page.tsx')).toBeNull();
  });
});

describe('2b. исполнитель: сторож содержимого останавливает правку до PUT', () => {
  const fetchMock = vi.fn();
  const task = (file_path: string, action = 'code_change') => ({
    id: 'task-1', approval_id: 'abcdef1234567890', action_type: action, title: 't', description: 'd',
    agent: 'dev', context: { file_path }, created_at: new Date().toISOString(),
  } as never);
  const OLD = '// страница\nexport default function P() {\n  return <p>Привет, Камчатка!</p>;\n}\n';
  const NEW = '// страница\nexport default function P() {\n  return <p>Здравствуй, Камчатка!</p>;\n}\n';

  beforeEach(() => {
    callAI.mockReset();
    callAI.mockResolvedValue(NEW);
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubEnv('GITHUB_TOKEN', 'test-token');
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

  function fakeGithub(current = OLD) {
    const calls: Array<{ method: string; url: string }> = [];
    fetchMock.mockImplementation(async (url: unknown, init?: { method?: string }) => {
      const method = init?.method ?? 'GET';
      const u = String(url);
      calls.push({ method, url: u });
      const json = (o: unknown) => new Response(JSON.stringify(o), { status: 200 });
      if (method === 'GET' && u.includes('/contents/')) return json({ content: Buffer.from(current).toString('base64'), sha: 'abc1234567', size: current.length });
      if (method === 'GET' && u.includes('/pulls?')) return json([]);
      if (method === 'GET' && u.includes('/git/refs/heads/main')) return json({ object: { sha: 'mainsha' } });
      if (method === 'POST' && u.endsWith('/pulls')) return json({ number: 9001, html_url: 'https://example.test/pr/9001' });
      return json({});
    });
    return calls;
  }

  it.each([
    ["'use\\u0020server';\n" + NEW, 'use server'],
    ['"use\\x20server";\n' + NEW, 'use server'],
    ["import { pool } from '@/lib/db-pool';\n" + NEW, 'db-pool'],
    ["import { p } from '../../lib/payments/commission';\n" + NEW, 'payments'],
    ['const k = process.env.JWT_SECRET;\n' + NEW, 'process.env'],
    ["const m = import(name);\n" + NEW, 'import()'],
  ])('code_change: модель вернула «%s» — отказ, PUT не уходит', async (bodyText, _needle) => {
    const calls = fakeGithub();
    callAI.mockResolvedValueOnce(bodyText);
    const { executeCodeChange } = await import('../../lib/agents/execution/handlers/code-change-executor');
    const res = await executeCodeChange(task('app/about/page.tsx'));
    expect(res.success).toBe(false);
    expect(res.errors.join(' ')).toContain('правка кода агентом запрещена, только человек');
    expect(calls.some((c) => c.method === 'PUT')).toBe(false);
    expect(calls.some((c) => c.method === 'POST' && c.url.includes('/git/refs'))).toBe(false);
  });

  it.each([
    ["import { pool } from '@/lib/db-pool';\n" + OLD, 'db-pool'],
    ['const k = process.env.X;\n' + OLD, 'process.env'],
    ["'use\\x20server';\n" + OLD, 'use server'],
  ])('code_change: файл уже с серверной логикой «%s» — агент его не правит, модель не зовётся', async (current, needle) => {
    const calls = fakeGithub(current);
    const { executeCodeChange } = await import('../../lib/agents/execution/handlers/code-change-executor');
    const res = await executeCodeChange(task('app/about/page.tsx'));
    expect(res.success).toBe(false);
    expect(res.errors.join(' ')).toContain(needle);
    expect(callAI).not.toHaveBeenCalled();
    expect(calls.some((c) => c.method === 'PUT')).toBe(false);
  });

  it.each([
    ['app/new-thing/page.tsx'],
    ['components/shared/NewThing.tsx'],
    ['lib/landings/texts-batch9.ts'],
  ])('new_page_create: новый файл кода «%s» — отказ до модели и до GitHub', async (p) => {
    const calls = fakeGithub();
    const { executeNewPageCreate } = await import('../../lib/agents/execution/handlers/code-change-executor');
    const res = await executeNewPageCreate(task(p, 'new_page_create'));
    expect(res.success).toBe(false);
    expect(res.errors.join(' ')).toContain('Новый файл отклонён');
    expect(callAI).not.toHaveBeenCalled();
    expect(calls).toHaveLength(0);
  });

  it.each([
    ['<script>alert(1)</script>\n' + 'Текст про вулкан, достаточно длинный, чтобы пройти проверку размера.'],
    ['[x](javascript:alert(1))\n' + 'Текст про вулкан, достаточно длинный, чтобы пройти проверку размера.'],
  ])('new_page_create: новый .md с опасной разметкой — отказ, PUT не уходит', async (bodyText) => {
    const calls = fakeGithub();
    callAI.mockResolvedValueOnce(bodyText);
    const { executeNewPageCreate } = await import('../../lib/agents/execution/handlers/code-change-executor');
    const res = await executeNewPageCreate(task('content/places-update/new.md', 'new_page_create'));
    expect(res.success).toBe(false);
    expect(res.errors.join(' ')).toContain('сторожем содержимого');
    expect(calls.some((c) => c.method === 'PUT')).toBe(false);
  });

  it.each([
    ['import { x } from "y";\n' + NEW, 'структура'],
    ['export const z = 1;\n' + NEW, 'структура'],
    [NEW.replace('<p>', '<p onClick={() => {}}>'), 'структура'],
    [NEW.replace('Здравствуй', 'Здравствуй <script>x</script>'), 'литерал'],
  ])('code_change: правка не только текста «%s» — отказ режима литералов, PUT не уходит', async (bodyText) => {
    const calls = fakeGithub();
    callAI.mockResolvedValueOnce(bodyText);
    const { executeCodeChange } = await import('../../lib/agents/execution/handlers/code-change-executor');
    const res = await executeCodeChange(task('app/about/page.tsx'));
    expect(res.success).toBe(false);
    expect(res.errors.join(' ')).toContain('сторожем содержимого');
    expect(calls.some((c) => c.method === 'PUT')).toBe(false);
  });

  it('code_change: исходник читается из базовой ветки (ref=main), а не из ввода агента', async () => {
    const calls = fakeGithub();
    callAI.mockResolvedValueOnce(NEW);
    const { executeCodeChange } = await import('../../lib/agents/execution/handlers/code-change-executor');
    await executeCodeChange(task('app/about/page.tsx'));
    const get = calls.find((c) => c.method === 'GET' && c.url.includes('/contents/'));
    expect(get?.url).toMatch(/\?ref=main$/);
  });

  it('code_change: исходник не получен (пустой, не base64) — отказ без обращения к модели', async () => {
    for (const body of [{ content: '', sha: 'abc1234567', size: 0 }, { content: 'eA==', encoding: 'none', sha: 'abc1234567', size: 1 }, { sha: 'abc1234567', size: 1 }]) {
      callAI.mockClear();
      fetchMock.mockImplementation(async () => new Response(JSON.stringify(body), { status: 200 }));
      const { executeCodeChange } = await import('../../lib/agents/execution/handlers/code-change-executor');
      const res = await executeCodeChange(task('app/about/page.tsx'));
      expect(res.success).toBe(false);
      expect(res.errors.join(' ')).toContain('не получен');
      expect(callAI).not.toHaveBeenCalled();
    }
  });

  it('code_change: файл длиннее 40 000 символов — отказ без обращения к модели', async () => {
    const big = '// x\nexport default function P() { return <p>Привет</p>; }\n' + '// '.padEnd(41_000, 'я') + '\n';
    fakeGithub(big);
    const { executeCodeChange } = await import('../../lib/agents/execution/handlers/code-change-executor');
    const res = await executeCodeChange(task('app/about/page.tsx'));
    expect(res.success).toBe(false);
    expect(res.errors.join(' ')).toContain('длиннее');
    expect(callAI).not.toHaveBeenCalled();
  });

  it('чистая правка литерала в .tsx — отказ, без ветки/коммита/PR (круг 12)', async () => {
    const calls = fakeGithub();
    callAI.mockResolvedValueOnce(NEW);
    const { executeCodeChange } = await import('../../lib/agents/execution/handlers/code-change-executor');
    const res = await executeCodeChange(task('app/about/page.tsx'));
    expect(res.success).toBe(false);
    expect(res.errors.join(' ')).toContain('правка кода агентом запрещена, только человек');
    expect(calls.some((c) => c.method === 'PUT')).toBe(false);
    expect(calls.some((c) => c.method === 'POST' && (c.url.includes('/git/refs') || c.url.endsWith('/pulls')))).toBe(false);
  });

  it('побайтное равенство: исполнитель не создаёт ветку, коммит и PR', async () => {
    const calls = fakeGithub();
    callAI.mockResolvedValueOnce(OLD);
    const { executeCodeChange } = await import('../../lib/agents/execution/handlers/code-change-executor');
    const res = await executeCodeChange(task('app/about/page.tsx'));
    expect(res.success).toBe(true);
    expect(res.changes_made.join(' ')).toContain('изменения не нужны');
    expect(calls.some((c) => c.method === 'PUT')).toBe(false);
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });

  it.each([
    ['A4', '\u00a0'],
    ['A6', '\ufeff'],
  ])('%s: лже-identity в JsxText — отказ, нет ветки/коммита/PR', async (_id, ch) => {
    const aOld = '// страница\nexport default function P({ a, b }: { a: string; b: string }) {\n  return <p><b>{a}</b> <b>{b}</b> Привет, Камчатка!</p>;\n}\n';
    const aNext = aOld.replace('</b> <b>', `</b>${ch}<b>`);
    expect(aNext).not.toBe(aOld);
    const calls = fakeGithub(aOld);
    callAI.mockResolvedValueOnce(aNext);
    const { executeCodeChange } = await import('../../lib/agents/execution/handlers/code-change-executor');
    const res = await executeCodeChange(task('app/about/page.tsx'));
    expect(res.success).toBe(false);
    expect(res.errors.join(' ')).toContain('правка кода агентом запрещена, только человек');
    expect(calls.some((c) => c.method === 'PUT')).toBe(false);
    expect(calls.some((c) => c.method === 'POST' && (c.url.includes('/git/refs') || c.url.endsWith('/pulls')))).toBe(false);
  });
});

describe('3. файлы и каталоги, закрытые поимённо', () => {
  const NAMED = [
    'components/marketplace/BookingFormClient.tsx',
    'app/kuzmich/_KuzmichClient.tsx',
    'app/p/[code]/_SelectionClient.tsx',
    'components/shared/ReferralCapture.tsx',
    'app/map/_MapPageClient.tsx',
    'app/error.tsx',
    'app/globals.css',
    'components/shared/WebMcpTools.tsx',
    'app/legal/page.tsx',
    'app/legal/privacy/page.tsx',
    'app/legal/terms/[slug]/page.tsx',
    'app/zh/booking/page.tsx',
    'app/zh/booking/[id]/page.tsx',
    'app/zh/booking/_BookingClient.tsx',
    'app/park/[slug]/_ParkClient.tsx',
    'app/offline/page.tsx',
    'components/routes/LeadModal.tsx',
    'components/stay/StayRequestForm.tsx',
    'components/rental/RentalRequestForm.tsx',
    'app/widget/lead-form/[slug]/page.tsx',
    'app/catalog/tours/[id]/request/page.tsx',
  ];

  it.each(NAMED)('закрыт: %s', (p) => {
    expect(refused(p), p).toBe(true);
  });

  it.each(NAMED.filter((p) => AGENT_FORBIDDEN_PATHS.some((g) => g === p || (g.endsWith('/**') && p.startsWith(g.slice(0, -2))))))(
    'чёрный список закрывает сам, без списка разрешённого: %s', (p) => {
      expect(deniedByLayer2(p), p).toBe(true);
    });

  it.each([
    'APP/ERROR.TSX', 'app/./error.tsx', 'app/(g)/error.tsx'.replace('(g)/', ''), 'App/Globals.css',
    'app/legal/../legal/page.tsx', 'APP/LEGAL/page.tsx', 'app/(site)/legal/page.tsx', 'app/zh/(g)/booking/page.tsx',
    'app/zh/BOOKING/page.tsx',
  ])('обходы регистром и алиасами: %s', (p) => {
    expect(refused(p), p).toBe(true);
  });

  it('закрытые поимённо файлы существуют (переименование не сотрёт защиту молча)', () => {
    const exact = AGENT_FORBIDDEN_PATHS.filter((g) => !g.includes('*'));
    for (const p of [
      'components/marketplace/BookingFormClient.tsx', 'app/kuzmich/_KuzmichClient.tsx', 'app/p/[code]/_SelectionClient.tsx',
      'components/shared/ReferralCapture.tsx', 'app/map/_MapPageClient.tsx', 'app/error.tsx', 'app/globals.css',
      'components/shared/WebMcpTools.tsx',
      'app/park/[slug]/_ParkClient.tsx', 'app/offline/page.tsx', 'components/routes/LeadModal.tsx',
      'components/stay/StayRequestForm.tsx', 'components/rental/RentalRequestForm.tsx',
      'app/widget/lead-form/[slug]/page.tsx', 'app/catalog/tours/[id]/request/page.tsx',
    ]) {
      expect(exact, p).toContain(p);
      expect(existsSync(join(ROOT, p)), `файл ${p} исчез или переименован — обнови сторож`).toBe(true);
    }
    for (const dir of ['app/legal', 'app/zh/booking']) {
      expect(AGENT_FORBIDDEN_PATHS, dir).toContain(`${dir}/**`);
      expect(existsSync(join(ROOT, dir)), `каталог ${dir} исчез`).toBe(true);
    }
  });

  it('SOS и safety в имени файла — отказ, как бы ни были написаны', () => {
    for (const p of [
      'components/ui/SosHelp.tsx', 'components/ui/SOSButton.tsx', 'components/ui/sos-banner.tsx', 'components/ui/Sos.tsx',
      'components/ui/safety-note.tsx', 'components/ui/SafetyBadge.tsx', 'components/shared/Safety.module.css',
      'app/tours/eco/_SafetyClient.tsx', 'app/tours/eco/sos_info/page.tsx', 'components/tools/ToSOS.tsx',
      'content/articles/safety.md', 'content/articles/sos-guide.mdx', 'public/images/sos.png', 'public/images/safety-banner.webp',
      'components/ui/s-o-s.tsx'.replace('s-o-s', 'sos'),
    ]) expect(refused(p), p).toBe(true);
  });
});

describe('4. слова-триггеры, аббревиатуры, catch-all', () => {
  it.each([
    'components/ui/SOSButton.tsx', 'components/ui/OTPInput.tsx', 'components/ui/JWTDecoder.tsx',
    'components/ui/SOSButtonClient.tsx', 'components/shared/OTPInputField.tsx', 'components/shared/JWTDecoder.module.css',
    'components/ui/SosButton.tsx', 'components/ui/otp-input.tsx', 'components/ui/Otp_Input.tsx',
    'components/ui/MFACode.tsx', 'components/ui/CTAOTP.tsx', 'components/ui/HTMLJWT.tsx',
  ])('аббревиатуры: %s', (p) => {
    expect(refused(p), p).toBe(true);
  });

  it.each([
    'components/shared/PrepaymentBanner.tsx', 'components/shared/prepayment-note.tsx',
    'components/shared/SignIn.tsx', 'components/shared/sign-in.tsx', 'components/shared/Sign_In.tsx', 'components/shared/SignInLink.tsx',
    'components/shared/Login.tsx', 'components/shared/log-in.tsx', 'components/shared/LogIn.tsx',
    'components/shared/OAuthButton.tsx', 'components/shared/oauth.tsx', 'components/shared/DepositInfo.tsx',
    'components/shared/Deposits.tsx', 'components/shared/WalletCard.tsx', 'components/shared/Booking.tsx',
    'components/shared/MyBookings.tsx', 'components/shared/ReferralBanner.tsx', 'components/shared/Referrals.tsx',
    'components/shared/Account.tsx', 'components/shared/AccountMenu.tsx', 'components/shared/Signup.tsx',
    'components/shared/SignUp.tsx', 'components/shared/sign-up.tsx', 'components/shared/Cabinet.tsx',
    'components/shared/PersonalCabinet.tsx', 'app/tours/cabinet/page.tsx', 'app/tours/account/page.tsx',
    'app/tours/wallet/page.tsx', 'app/tours/deposit/page.tsx', 'app/tours/referral/page.tsx', 'app/tours/booking/page.tsx',
    'app/tours/signup/page.tsx', 'app/tours/sign-in/page.tsx', 'app/tours/login/page.tsx', 'app/tours/oauth/page.tsx',
    'app/tours/prepayment/page.tsx', 'content/articles/booking-rules.md', 'public/images/wallet.png',
  ])('новые слова: %s', (p) => {
    expect(refused(p), p).toBe(true);
  });

  it('обычные имена не задеты (нет ложных отказов на частых словах)', () => {
    for (const p of [
      'components/ui/Button.tsx', 'components/ui/Tabs.tsx', 'components/ui/Signal.tsx', 'components/ui/Design.tsx',
      'components/homepage/Hero.tsx', 'components/places/PlaceCard.tsx', 'components/ui/Assign.tsx',
      'components/ui/CTAButton.tsx', 'components/ui/HTMLContent.tsx', 'components/ui/URLInput.tsx',
      'components/ui/Cabin.tsx', 'components/ui/Counter.tsx', 'components/ui/Sosna.tsx',
      'app/tours/sosnovy-bor/page.tsx', 'app/guides/kamchatka/page.tsx', 'components/ui/Signpost.tsx',
    ]) expect(allowed(p), p).toBe(true);
  });

  it.each([
    'app/docs/[...slug]/page.tsx', 'app/docs/[[...slug]]/page.tsx', 'app/[...all]/page.tsx', 'app/[[...all]]/page.tsx',
    'app/(site)/[...rest]/page.tsx', 'app/tours/[id]/[...path]/page.tsx', 'app/faq/[...x]/_FaqClient.tsx',
    'app/faq/[...x]/layout.tsx', 'app/faq/[[...x]]/opengraph-image.tsx',
  ])('catch-all: %s', (p) => {
    expect(refused(p), p).toBe(true);
  });

  it('обычные динамические сегменты по-прежнему разрешены', () => {
    for (const p of ['app/places/[id]/page.tsx', 'app/tours/[slug]/page.tsx', 'app/a/[x]/[y]/page.tsx']) expect(allowed(p), p).toBe(true);
  });
});

describe('5. подсказка модели и сторож говорят одно', () => {
  it('каждый служебный файл, разрешённый сторожем, назван в подсказке', () => {
    for (const b of APP_PAGE_BASENAMES) {
      expect(allowed(`app/faq/${b}.tsx`), b).toBe(true);
      expect(AGENT_PROMPT_ALLOWED_HINT, b).toContain(`${b}.tsx`);
    }
    expect(AGENT_PROMPT_ALLOWED_HINT).toContain('default.tsx');
    expect(AGENT_PROMPT_ALLOWED_HINT).toContain('twitter-image.tsx');
  });

  it('подсказка говорит запреты содержимого и корня', () => {
    for (const frag of ['lib/payments', 'lib/db-pool', 'lib/database', 'app/api', 'process.env', 'use server', 'app/globals.css', '[...x]']) {
      expect(AGENT_PROMPT_ALLOWED_HINT, frag).toContain(frag);
    }
  });

  it('и всё, что подсказка запрещает в корне app/, сторож отклоняет', () => {
    for (const p of ['app/layout.tsx', 'app/error.tsx', 'app/global-error.tsx', 'app/globals.css', 'app/loading.tsx', 'app/template.tsx', 'app/default.tsx']) {
      expect(refused(p), p).toBe(true);
    }
    // Главная — зона §7 homepage (решение владельца 20.12): агенту закрыта.
    expect(refused('app/page.tsx')).toBe(true);
    expect(allowed('app/not-found.tsx')).toBe(true);
  });
});

describe('6. сторож не попадает в клиентский код', () => {
  /** Рекурсивный список исходников без node_modules и служебных каталогов. */
  function sources(dir: string, out: string[] = []): string[] {
    for (const name of readdirSync(dir)) {
      if (['node_modules', '.next', '.git', 'dist', 'build', 'coverage', 'tests', 'docs', 'public'].includes(name)) continue;
      const full = join(dir, name);
      const st = statSync(full);
      if (st.isDirectory()) sources(full, out);
      else if (/\.(tsx?|jsx?|mjs|cjs)$/.test(name)) out.push(full);
    }
    return out;
  }

  it('code-change-paths, code-change-content и protected-zones.mjs (node:fs) импортирует только серверный исполнитель', () => {
    const files = [...sources(join(ROOT, 'app')), ...sources(join(ROOT, 'components')), ...sources(join(ROOT, 'hooks')), ...sources(join(ROOT, 'lib'))];
    const offenders: string[] = [];
    for (const f of files) {
      const rel = relative(ROOT, f);
      if (rel.startsWith('lib/agents/execution/')) continue;
      const src = readFileSync(f, 'utf-8');
      if (/(?:from|import|require)\s*\(?\s*['"][^'"]*(?:code-change-paths|code-change-content|protected-zones)/.test(src)) offenders.push(rel);
    }
    expect(offenders, 'клиентский бандл с node:fs ломается — не импортируй сторож вне lib/agents/execution').toEqual([]);
  });

  it('внутри lib/agents/execution сторож тянет только исполнитель; клиентских файлов там нет', () => {
    const dir = join(ROOT, 'lib/agents/execution');
    const users: string[] = [];
    for (const f of sources(dir)) {
      const rel = relative(ROOT, f);
      const src = readFileSync(f, 'utf-8');
      if (/^\s*['"]use client['"]/m.test(src)) throw new Error(`клиентский файл в lib/agents/execution: ${rel}`);
      if (/from '\.\.?\/(?:\.\.\/)?code-change-(?:paths|content)'/.test(src)) users.push(rel);
    }
    expect(users.sort()).toEqual(['lib/agents/execution/code-change-literal-edit.ts', 'lib/agents/execution/handlers/code-change-executor.ts']);
  });

  it('модуль содержимого: node:path и только тип typescript; сам парсер грузится лениво (PR-4c)', () => {
    const src = readFileSync(join(ROOT, 'lib/agents/execution/code-change-content.ts'), 'utf-8');
    const imports = [...src.matchAll(/^import (?!type ).* from '([^']+)'/gm)].map((m) => m[1]);
    expect(imports).toEqual(['node:path']);
    expect(src).toMatch(/^import type \* as TS from 'typescript';$/m);
    expect(src).toMatch(/require\('typescript'\)/);
  });
});

describe('7. обходы читателя 4: комментарии, process, eval/Function/globalThis, NEXT_PUBLIC_*', () => {
  const tail = '\nexport default function P() { return null; }';

  it.each([
    "import { pool } from /* x */ '@/lib/db-pool';",
    "import /* x */ '@/lib/db-pool';",
    "import { pool } from // x\n '@/lib/db-pool';",
    "import { pool } from /* a */ /* b */ '@/lib/db-pool';",
    "import {\n pool, // тут\n} from '@/lib/db-pool';",
    "export { pool } from /* x */ '@/lib/payments';",
    "const m = await import(/* webpackChunkName: 'x' */ '@/lib/db-pool');",
    "const m = require(/* x */ '@/lib/db-pool');",
    "import { x } from /* x */ '../../lib/auth';",
    "import { x } from /*\n многострочный\n */ '@/lib/security/x';",
    "import { x } from '@/lib/db-pool' /* хвост */;",
    // регулярное выражение с кавычкой сбивает разбор «с учётом строк»; нужен просто вырезающий
    "const r = /\"/; import { pool } from /* x */ '@/lib/db-pool';",
    "import { pool } from /* \\u0078 */ '@/lib\\u002fdb-pool';",
  ])('комментарий не прячет импорт: %s', (src) => {
    expect(bad(PAGE, src + tail), src).toBe(true);
  });

  it('комментарии в обычном коде не мешают; закомментированный импорт — не код (PR-4c: разбор, не текст)', () => {
    expect(good(PAGE, "// import { pool } from '@/lib/db-pool';\nimport Link from 'next/link';" + tail)).toBe(true);
    expect(good(PAGE, "/* const k = process.env.JWT_SECRET; eval('1') */\nimport Link from 'next/link';" + tail)).toBe(true);
    expect(good(PAGE, "import Link from /* ok */ 'next/link';" + tail)).toBe(true);
    expect(good(PAGE, "import { Hero } from /* hero */ '@/components/homepage/Hero';" + tail)).toBe(true);
    expect(good(PAGE, "const url = 'https://vedarai.ru/x'; // ссылка\nconst t = '/* не комментарий */';" + tail)).toBe(true);
  });


  it.each([
    "import { env } from 'process';",
    "import p from 'process';",
    "import * as p from 'process';",
    "const p = require('process');",
    "const p = await import('process');",
    "import { env } from 'PROCESS';",
    "import p from 'node:process';",
  ])('голый модуль process: %s', (src) => {
    expect(bad(PAGE, src + tail), src).toBe(true);
    expect(forbiddenImportReason('process', PAGE)).toMatch(/process/);
  });

  it('слово process в пути пакета, не равного process, не считается модулем', () => {
    expect(good(PAGE, "import steps from '@/components/shared/process-steps';" + tail)).toBe(true);
    expect(forbiddenImportReason('@/components/shared/process', PAGE)).toBeNull();
  });

  it.each([
    "const x = eval('process.env.X');",
    "const x = (0, eval)('1');",
    "const f = eval;",
    "const x = window.eval('1');",
    "const f = new Function('return process')();",
    "const f = Function('return process')();",
    "const f = new  Function ('a', 'return a');",
    "const F = Function.prototype;",
    "const v = Reflect.get(globalThis, 'process');",
    "const v = Reflect.get(globalThis, 'pro' + 'cess');",
    "const v = Reflect.get( global , 'process');",
    "const v = Reflect.get(window, 'process');",
    "const v = Reflect?.get(self, 'process');",
    "const v = globalThis['pro' + 'cess'];",
    "const v = globalThis[['pro', 'cess'].join('')];",
    "const v = globalThis?.['pro' + 'cess'];",
    "const v = global['pro' + 'cess'];",
    "const g = globalThis;\nconst v = g['pro' + 'cess'];",
    "const g = global; const v = g[k];",
    "foo(globalThis);",
    "const o = { g: globalThis };",
  ])('динамическое выполнение и доступ к process в обход: %s', (src) => {
    expect(bad(PAGE, src + tail), src).toBe(true);
  });

  it('eval/Function/globalThis в экранированной записи тоже отказ', () => {
    expect(bad(PAGE, "const x = \\u0065val('1');" + tail)).toBe(true);
    expect(bad(PAGE, "const x = \\u0046unction('return process')();" + tail)).toBe(true);
  });

  it('похожие слова и обычное использование проходят', () => {
    for (const src of [
      "const retrieval = 1; const evaluate = (a: number) => a; const medieval = 'medieval';",
      "const label = 'Functionality';",
      "type Cb = (f: Function) => void;".replace('Function', 'Fn'),
      "const f = () => window.location.pathname;",
      "const w = window['dataLayer'];",
      "const t = typeof window !== 'undefined';",
      "const g = global_settings;",
      "const x = { globally: 1 };",
    ]) {
      expect(good(PAGE, src + tail), src).toBe(true);
    }
  });

  it.each([
    'const u = process.env.NEXT_PUBLIC_SITE_URL;',
    'const u = process.env.NEXT_PUBLIC_SITE_URL ?? "https://vedarai.ru";',
    'const u = `${process.env.NEXT_PUBLIC_SITE_URL}/x`;',
    'const a = process.env.NEXT_PUBLIC_A, b = process.env.NEXT_PUBLIC_B_2;',
    "const k = process.env.NEXT_PUBLIC_SITE_URL!.replace(/\\/$/, '');",
    "const k = process.env.NEXT_PUBLIC_YM_ID || '';",
  ])('NEXT_PUBLIC_* разрешён: %s', (src) => {
    expect(good(PAGE, src + tail), src).toBe(true);
    expect(good('app/faq/_FaqClient.tsx', src + tail), src).toBe(true);
  });

  it.each([
    'const k = process.env.JWT_SECRET;',
    'const k = process.env.DATABASE_URL;',
    'const k = process.env.NEXT_SECRET;',
    'const k = process.env.NEXT_PUBLICK;',
    'const k = process.env.PUBLIC_NEXT_PUBLIC_X;',
    'const k = process.env["NEXT_PUBLIC_SITE_URL"];',
    "const k = process['env'].NEXT_PUBLIC_SITE_URL;",
    'const k = process . env . NEXT_PUBLIC_SITE_URL;',
    'const k = process?.env?.NEXT_PUBLIC_SITE_URL;',
    'const k = process.env;',
    'const k = process.env.NEXT_PUBLIC_A + process.env.JWT_SECRET;',
    'const k = { ...process.env };',
    'const k = Object.keys(process.env);',
    'const { NEXT_PUBLIC_SITE_URL } = process.env;',
    'const { JWT_SECRET } = process.env;',
    'const k = globalThis.process.env.NEXT_PUBLIC_SITE_URL;',
    'const k = window.process.env.NEXT_PUBLIC_SITE_URL;',
    'const k = foo.process.env.NEXT_PUBLIC_SITE_URL;',
    'const k = process.env.NEXT_PUBLIC_SITE_URL, s = process.env.SECRET_KEY;',
    'const k = process.env./* x */JWT_SECRET;',
    'const k = process.env./* x */NEXT_PUBLIC_SITE_URL;',
    'const e = import.meta.env.NEXT_PUBLIC_SITE_URL;',
    'const e = import.meta.env.VITE_X;',
    'const e = import.meta.env;',
  ])('остальное окружение закрыто: %s', (src) => {
    expect(bad(PAGE, src + tail), src).toBe(true);
  });

  it('причина отказа по process.env называет окружение, по eval — eval', () => {
    const r1 = judgeAgentContent(PAGE, 'const k = process.env.JWT_SECRET;');
    expect(r1.ok === false && r1.reason).toMatch(/process\.env/);
    const r2 = judgeAgentContent(PAGE, "eval('1');");
    expect(r2.ok === false && r2.reason).toMatch(/eval/);
  });
});
