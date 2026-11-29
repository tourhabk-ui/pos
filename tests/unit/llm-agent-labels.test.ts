/**
 * Шаг 2 серии «ядро», PR 2a (29.11): метки фонового контекста LLM и одни
 * ворота суточного стопа.
 *
 * Стоп фона (assertBackgroundLlmBudget, PR 1c) срабатывает только под
 * меткой агента. Крон без метки для стопа — «турист» и тратит мимо $5 молча.
 * Три сторожа чтением исходников:
 *   (а) у каждого крона с возможностью `ai` (замороженный перечень
 *       lib/agents/cron-capability-registry.ts) есть метка из реестра
 *       lib/ai/llm-agent-registry.ts;
 *   (б) кроны БЕЗ метки, из которых по графу исполняемых импортов достижим
 *       lib/ai/providers.ts, — замороженный список с доказательством, что
 *       модель в их прогоне не зовётся;
 *   (в) решение «стоп закрыт?» принимает только daily-spend-gate: импортёры
 *       его функций — замороженный список.
 * Поведение во время выполнения этот PR не меняет.
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import ts from 'typescript';
import { CRON_CAPABILITIES } from '@/lib/agents/cron-capability-registry';
import { LLM_AGENTS } from '@/lib/ai/llm-agent-registry';

const ROOT = process.cwd();
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');
const rel = (abs: string) => relative(ROOT, abs).split('\\').join('/');
const CRON_DIR = 'app/api/cron';
const LABEL_RE = /(withSpendAgent|runWithUsageTracking)\(/;
const PROVIDERS = 'lib/ai/providers.ts';

const crons = readdirSync(join(ROOT, CRON_DIR))
  .filter((d) => existsSync(join(ROOT, CRON_DIR, d, 'route.ts')))
  .sort();
const routeOf = (cron: string) => `${CRON_DIR}/${cron}/route.ts`;
const labelled = (cron: string) => LABEL_RE.test(read(routeOf(cron)));

describe('(а) метка у каждого крона, который зовёт модель', () => {
  const aiCrons = Object.entries(CRON_CAPABILITIES).filter(([, c]) => c.includes('ai')).map(([k]) => k).sort();
  /** Крон, где id передаётся переменной: какие id она может принять. */
  const COMPUTED_LABEL = { cron: 'kuzmich-eval', arg: 'agentId', ids: ['kuzmich-eval', 'kuzmich-eval-live', 'kuzmich-eval-commercial'] };
  const LITERAL_RE = /(?:withSpendAgent|runWithUsageTracking)\(\s*'([^']+)'/g;
  const ARG_RE = /(?:withSpendAgent|runWithUsageTracking)\(\s*([A-Za-z_$][\w$]*)/g;

  it('перечень не пуст: сторож проверяет хоть что-то', () => {
    expect(aiCrons.length).toBeGreaterThan(0);
  });

  it.each(aiCrons)('%s: метка есть, и это id из реестра', (cron) => {
    const src = read(routeOf(cron));
    expect(LABEL_RE.test(src), `${cron}: крон с ai без withSpendAgent/runWithUsageTracking — стоп фона его не видит`).toBe(true);
    const literals = [...src.matchAll(LITERAL_RE)].map((m) => m[1]!);
    const args = [...src.matchAll(ARG_RE)].map((m) => m[1]!);
    if (cron === COMPUTED_LABEL.cron) {
      expect(args).toContain(COMPUTED_LABEL.arg);
      for (const id of COMPUTED_LABEL.ids) {
        expect(src, `${cron}: ${id}`).toContain(`'${id}'`);
        expect(LLM_AGENTS[id], `${id} нет в реестре`).toBeDefined();
      }
      return;
    }
    expect(args, `${cron}: первый аргумент метки — не литерал`).toEqual([]);
    expect(literals.length, `${cron}: литеральной метки нет`).toBeGreaterThan(0);
    for (const id of literals) expect(LLM_AGENTS[id], `${cron}: id '${id}' нет в lib/ai/llm-agent-registry.ts`).toBeDefined();
  });
});

// ── Граф исполняемых импортов ─────────────────────────────────────────────

const EXTS = ['', '.ts', '.tsx', '.js', '.mjs', '/index.ts', '/index.tsx', '/index.js'];

function resolveSpec(from: string, spec: string): string | null {
  let base: string;
  if (spec.startsWith('@/')) base = join(ROOT, spec.slice(2));
  else if (spec.startsWith('./') || spec.startsWith('../')) base = resolve(dirname(join(ROOT, from)), spec);
  else return null;
  for (const ext of EXTS) {
    const p = base + ext;
    if (existsSync(p) && statSync(p).isFile()) return rel(p);
  }
  return null;
}

/**
 * Исполняемые зависимости файла: `import … from` и `export … from` (кроме
 * `import type` / `export type`; `import { type X, y }` — исполняемый),
 * `import('…')`, `require('…')`. Типы стираются при сборке — по ним модель
 * не позовётся.
 */
function executableSpecs(file: string): string[] {
  const src = read(file);
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true,
    file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out: string[] = [];
  const lit = (n: ts.Node | undefined) =>
    n && (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) ? n.text : null;
  const visit = (n: ts.Node) => {
    if (ts.isImportDeclaration(n)) {
      const s = lit(n.moduleSpecifier);
      if (s && !n.importClause?.isTypeOnly) out.push(s);
    } else if (ts.isExportDeclaration(n)) {
      const s = lit(n.moduleSpecifier);
      if (s && !n.isTypeOnly) out.push(s);
    } else if (ts.isImportEqualsDeclaration(n) && ts.isExternalModuleReference(n.moduleReference)) {
      const s = lit(n.moduleReference.expression);
      if (s && !n.isTypeOnly) out.push(s);
    } else if (ts.isCallExpression(n)) {
      const callee = n.expression;
      const isImport = callee.kind === ts.SyntaxKind.ImportKeyword;
      const isRequire = ts.isIdentifier(callee) && callee.text === 'require';
      const s = lit(n.arguments[0]);
      if ((isImport || isRequire) && s) out.push(s);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

const edgeCache = new Map<string, string[]>();
function edges(file: string): string[] {
  const cached = edgeCache.get(file);
  if (cached) return cached;
  const list = executableSpecs(file)
    .map((s) => resolveSpec(file, s))
    .filter((p): p is string => p !== null && !/\.test\.tsx?$/.test(p));
  edgeCache.set(file, list);
  return list;
}

/** Путь от файла до providers.ts по исполняемым импортам или null. */
function pathToProviders(start: string): string[] | null {
  const prev = new Map<string, string | null>([[start, null]]);
  const queue = [start];
  while (queue.length) {
    const f = queue.shift()!;
    if (f === PROVIDERS) {
      const path: string[] = [];
      for (let cur: string | null = f; cur !== null; cur = prev.get(cur) ?? null) path.unshift(cur);
      return path;
    }
    for (const next of edges(f)) {
      if (!prev.has(next)) { prev.set(next, f); queue.push(next); }
    }
  }
  return null;
}

/**
 * Кроны без метки, из которых достижим providers.ts, — с доказательством, что
 * модель в прогоне не зовётся (ревизия PR 2a, 29.11, на c752a4999).
 */
const UNLABELLED_REACHING_PROVIDERS: ReadonlyArray<{ cron: string; reason: string }> = [
  {
    cron: 'answer-notices',
    reason: 'answer-notice → my-trip-date → notify-request-operator → lead-notify → foreign-text → translate-text. '
      + 'Крон зовёт runAnswerNotices; из my-trip-date тот берёт только MY_TRIP_DATE_ACTIONS_SQL и чистую '
      + 'myTripDatePressable, а notify-request-operator подгружает lead-notify ради кнопок ownerLeadAnswerButtons. '
      + 'Перевод (clientTranslationLines → translateToRussian) зовут уведомления о новой заявке — в прогоне их нет',
  },
  {
    cron: 'watchdog',
    reason: 'lib/agents/watchdog → operator-agency → auto-fill-ai/route и watchdog → answer-notice → … → translate-text. '
      + 'Из агентства watchdog берёт только detectRegistrationSpike (один SQL), runAutoFillAI зовёт другая функция; '
      + 'из answer-notice — только константу NOTICE_STUCK_SQL через import()',
  },
];

describe('(б) кроны без метки, достающие providers.ts', () => {
  const found = new Map<string, string[]>();
  for (const cron of crons) {
    if (labelled(cron)) continue;
    const path = pathToProviders(routeOf(cron));
    if (path) found.set(cron, path);
  }
  const known = new Map(UNLABELLED_REACHING_PROVIDERS.map((e) => [e.cron, e]));

  it('обход видит граф: помеченный крон с ai доходит до providers.ts', () => {
    expect(pathToProviders(routeOf('kb-gap'))).not.toBeNull();
  });

  it('новый крон без метки, достающий providers.ts, — красный', () => {
    const fresh = [...found.keys()].filter((c) => !known.has(c));
    expect(fresh.map((c) => `${c}: ${found.get(c)!.join(' → ')}`),
      'поставить метку из реестра или внести сюда с доказательством, что модель не зовётся').toEqual([]);
  });

  it('запись, которая больше не достаёт providers.ts или получила метку, — устаревшая', () => {
    const stale = [...known.keys()].filter((c) => !found.has(c));
    expect(stale, 'убрать устаревшую запись из UNLABELLED_REACHING_PROVIDERS').toEqual([]);
  });

  it('у каждой записи есть причина', () => {
    for (const e of UNLABELLED_REACHING_PROVIDERS) expect(e.reason.trim(), e.cron).not.toBe('');
  });
});

// ── (в) Одни ворота ───────────────────────────────────────────────────────

const DECISION_NAMES = [
  'isDailyLlmBudgetStopped', 'assertDailyLlmBudget', 'assertBackgroundLlmBudget', 'readDailyBudgetSnapshot',
  'cachedLlmSpendToday', 'readLlmSpendToday', 'readLlmSpendWithDayKey', 'readBudgetState', 'STOP_SPEND_SQL',
];

/**
 * Кто импортирует функции решения о стопе (ревизия PR 2a, 29.11). Решение
 * принимает только daily-spend-gate; остальные — его вход или чтение суммы
 * для своего ответа.
 */
const DECISION_IMPORTERS: readonly string[] = [
  'app/api/ai/chat-stream/route.ts',
  'app/api/ai/chat/route.ts',
  'app/api/cron/kuzmich-eval/route.ts',
  'app/api/cron/llm-budget-check/route.ts',
  'app/api/widget/chat/route.ts',
  'lib/a2a/chat.ts',
  'lib/agents/kernel/adapters/initiative-tasks.ts',
  'lib/agents/kernel/llm-budget.ts',
  'lib/agents/kernel/policy.ts',
  'lib/ai/anon-chat-guard.ts',
  'lib/ai/daily-spend-gate.ts',
  'lib/ai/providers.ts',
  'lib/kuzmich/core.ts',
  'lib/kuzmich/operator-chat.ts',
];

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(join(ROOT, d), { withFileTypes: true })) {
      if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
      const p = `${d}/${e.name}`;
      if (e.isDirectory()) walk(p);
      else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) out.push(p);
    }
  };
  walk(dir);
  return out;
}

describe('(в) одни ворота: импортёры функций решения о стопе', () => {
  const IMPORT_RE = new RegExp(`import \\{[^}]*\\b(${DECISION_NAMES.join('|')})\\b[^}]*\\} from`);
  const importers = ['app', 'lib', 'scripts'].flatMap(sourceFiles).filter((f) => IMPORT_RE.test(read(f))).sort();

  it('состав импортёров заморожен', () => {
    const fresh = importers.filter((f) => !DECISION_IMPORTERS.includes(f));
    expect(fresh, 'решение о стопе принимает только daily-spend-gate; новый вход — через '
      + 'assertBackgroundLlmBudget или явная запись сюда с причиной').toEqual([]);
    const stale = DECISION_IMPORTERS.filter((f) => !importers.includes(f));
    expect(stale, 'устаревшая запись: файл больше не импортирует функции решения').toEqual([]);
  });
});
