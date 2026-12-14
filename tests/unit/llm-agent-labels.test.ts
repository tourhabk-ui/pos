/**
 * Шаг 2 серии «ядро», PR 2a (29.11): метки фонового контекста LLM и одни
 * ворота суточного стопа.
 *
 * Стоп фона (assertBackgroundLlmBudget, PR 1c) срабатывает только под
 * меткой агента. Крон без метки для стопа — «турист» и тратит мимо $5 молча.
 * Четыре сторожа чтением исходников:
 *   (а) у каждого крона с возможностью `ai` (замороженный перечень
 *       lib/agents/cron-capability-registry.ts) есть метка из реестра
 *       lib/ai/llm-agent-registry.ts;
 *   (б) кроны БЕЗ метки, из которых по графу исполняемых импортов достижим
 *       lib/ai/providers.ts, — замороженный список с доказательством, что
 *       модель в их прогоне не зовётся;
 *   (в) решение «стоп закрыт?» принимает только daily-spend-gate: импортёры
 *       его функций — замороженный список;
 *   (г) прямые пути к провайдеру в фоне (PR 2c): листья провайдеров, хосты
 *       и точки егресса в кронах и lib/agents — замороженный список с
 *       причиной у каждого. Что считать листом и хостом, сторож выводит сам:
 *       листья — из экспортов providers.ts, хосты — из реестра D2. И чтение
 *       ключа LLM-провайдера из окружения (шаг 4): имя переменной из
 *       PROVIDER_KEY_ENVS или геттер provider-config.
 * PR 2a поведение во время выполнения не менял: (а)–(в) только читают. Сторож
 * (г) пришёл с PR 2c, который поставил ворота на два прямых пути (картинки
 * DashScope и первую ступень разведчика); их поведение проверяет
 * tests/unit/background-direct-paths.test.ts. Все четыре читают исходник
 * разбором AST пакетом `typescript`, а не регэкспом по тексту: вызов метки в
 * комментарии или строке меткой не считается, а импорт решения о стопе любой
 * формы (`import * as`, `import()`, `require`, реэкспорт) — считается.
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import ts from 'typescript';
import { CRON_CAPABILITIES } from '@/lib/agents/cron-capability-registry';
import { LLM_AGENTS } from '@/lib/ai/llm-agent-registry';
import { LLM_ENDPOINTS, LLM_EGRESS_FILES } from '@/lib/agents/compliance/provider-registry';

const ROOT = process.cwd();
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');
const rel = (abs: string) => relative(ROOT, abs).split('\\').join('/');
const CRON_DIR = 'app/api/cron';
const PROVIDERS = 'lib/ai/providers.ts';

const astCache = new Map<string, ts.SourceFile>();
function ast(file: string): ts.SourceFile {
  let sf = astCache.get(file);
  if (!sf) {
    sf = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true,
      file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    astCache.set(file, sf);
  }
  return sf;
}
function walk(file: string, visit: (n: ts.Node) => void): void {
  const go = (n: ts.Node) => { visit(n); ts.forEachChild(n, go); };
  go(ast(file));
}
const isStr = (n: ts.Node | undefined): n is ts.StringLiteral | ts.NoSubstitutionTemplateLiteral =>
  !!n && (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n));

const LABEL_FNS = new Set(['withSpendAgent', 'runWithUsageTracking']);
/** Вызовы метки в коде (не в комментариях и строках): литерал id или имя переменной. */
function labelCalls(file: string): Array<{ literal: string } | { arg: string }> {
  const out: Array<{ literal: string } | { arg: string }> = [];
  walk(file, (n) => {
    if (!ts.isCallExpression(n)) return;
    const callee = ts.isPropertyAccessExpression(n.expression) ? n.expression.name : n.expression;
    if (!ts.isIdentifier(callee) || !LABEL_FNS.has(callee.text)) return;
    const first = n.arguments[0];
    out.push(isStr(first) ? { literal: first.text } : { arg: first && ts.isIdentifier(first) ? first.text : '<выражение>' });
  });
  return out;
}

const crons = readdirSync(join(ROOT, CRON_DIR))
  .filter((d) => existsSync(join(ROOT, CRON_DIR, d, 'route.ts')))
  .sort();
const routeOf = (cron: string) => `${CRON_DIR}/${cron}/route.ts`;
const labelled = (cron: string) => labelCalls(routeOf(cron)).length > 0;

describe('(а) метка у каждого крона, который зовёт модель', () => {
  const aiCrons = Object.entries(CRON_CAPABILITIES).filter(([, c]) => c.includes('ai')).map(([k]) => k).sort();
  /** Крон, где id передаётся переменной: какие id она может принять. */
  const COMPUTED_LABEL = { cron: 'kuzmich-eval', arg: 'agentId', ids: ['kuzmich-eval', 'kuzmich-eval-live', 'kuzmich-eval-commercial'] };

  it('перечень не пуст: сторож проверяет хоть что-то', () => {
    expect(aiCrons.length).toBeGreaterThan(0);
  });

  it.each(aiCrons)('%s: метка есть, и это id из реестра', (cron) => {
    const calls = labelCalls(routeOf(cron));
    expect(calls.length, `${cron}: крон с ai без withSpendAgent/runWithUsageTracking — стоп фона его не видит`).toBeGreaterThan(0);
    const literals = calls.flatMap((c) => ('literal' in c ? [c.literal] : []));
    const args = calls.flatMap((c) => ('arg' in c ? [c.arg] : []));
    if (cron === COMPUTED_LABEL.cron) {
      expect(args).toContain(COMPUTED_LABEL.arg);
      const strings = new Set<string>();
      walk(routeOf(cron), (n) => { if (isStr(n)) strings.add(n.text); });
      for (const id of COMPUTED_LABEL.ids) {
        expect(strings.has(id), `${cron}: ${id}`).toBe(true);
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
  const out: string[] = [];
  const lit = (n: ts.Node | undefined) => (isStr(n) ? n.text : null);
  walk(file, (n) => {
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
  });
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

  // Причина «модель не зовётся» — не только слова: в самом кроне и в модулях,
  // которые он импортирует напрямую, нет ни одного входа к модели. Входы —
  // все экспортированные call* из providers.ts и функции, через которые
  // модель достижима на путях этих кронов (перевод, автозаполнение тура,
  // уведомления о новой заявке, картинки). Глубже первого уровня не судим:
  // там граф вызовов статикой не восстановить.
  const MODEL_ENTRIES = new Set<string>([
    'translateToRussian', 'translateFromRussian', 'translateFieldValue', 'translateForOwner', 'translateForGuest',
    'clientTranslationLines', 'runAutoFillAI', 'notifyPartnerNewLeadPersonally', 'notifyPartnerRequestPersonally',
    'submitStayRequest', 'generateQwenImageUrl',
  ]);
  walk(PROVIDERS, (n) => {
    if (ts.isFunctionDeclaration(n) && n.name && /^call[A-Z]/.test(n.name.text)
      && n.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) MODEL_ENTRIES.add(n.name.text);
  });

  it('входы к модели известны: providers.ts даёт свои call*', () => {
    expect(MODEL_ENTRIES.has('callAIFast')).toBe(true);
    expect(MODEL_ENTRIES.size).toBeGreaterThan(20);
  });

  it.each(UNLABELLED_REACHING_PROVIDERS.map((e) => [e.cron]))(
    '%s: в кроне и его прямых модулях нет входов к модели',
    (cron) => {
      const files = [routeOf(cron), ...edges(routeOf(cron))];
      const hits: string[] = [];
      for (const f of files) {
        walk(f, (n) => { if (ts.isIdentifier(n) && MODEL_ENTRIES.has(n.text)) hits.push(`${f}: ${n.text}`); });
      }
      expect(hits, 'крон без метки начал звать модель: поставить метку из реестра (стоп фона его не видит)').toEqual([]);
    },
  );
});

// ── (в) Одни ворота ───────────────────────────────────────────────────────

const DECISION_NAMES = [
  'isDailyLlmBudgetStopped', 'assertDailyLlmBudget', 'assertBackgroundLlmBudget', 'readDailyBudgetSnapshot',
  'cachedLlmSpendToday', 'readLlmSpendToday', 'readLlmSpendWithDayKey', 'readBudgetState', 'STOP_SPEND_SQL',
  // PR 2c: ворота для прямых путей в фоне.
  'isBackgroundLlmBudgetStopped',
];

/**
 * Кто импортирует функции решения о стопе (ревизия PR 2a, 29.11). Решение
 * принимает только daily-spend-gate; остальные — его вход или чтение суммы
 * для своего ответа. PR 2c добавил два прямых пути за воротами:
 * картинки DashScope (cover-image) и первую ступень разведчика (scout-innovator).
 * #3961, шаг 3 (01.12): предел ИИ кабинета оператора (ai-quota) спрашивает
 * общий стоп до счёта вызова компании — закрыт, место не списывается
 * (замечание Bugbot #4026). Это вход: решение остаётся в daily-spend-gate.
 * 02.12 (проверка пишущих маршрутов): распознавание снимков (/api/ai/vision)
 * спрашивает общий стоп до платного вызова зрения — так же, как чат. Это
 * вход: решение остаётся в daily-spend-gate.
 * 03.12 (PR #4068, PT-7): голос в MAX спрашивает общий стоп до платной
 * расшифровки (callGeminiTranscribe) — так же, как чат в core.ts.
 * Решение остаётся в daily-spend-gate, логика стопа не менялась.
 */
const DECISION_IMPORTERS: readonly string[] = [
  'app/api/ai/chat-stream/route.ts',
  'app/api/ai/chat/route.ts',
  'app/api/ai/vision/route.ts',
  'app/api/cron/kuzmich-eval/route.ts',
  'app/api/cron/llm-budget-check/route.ts',
  // Голос MAX: чтение стопа до расшифровки, без вызова модели при закрытом стопе.
  'app/api/max/kuzmich/route.ts',
  'app/api/widget/chat/route.ts',
  'lib/a2a/chat.ts',
  'lib/agents/budget-stop-skip.ts',
  // Чтение суммы для утренней сводки ядра; решения о стопе не принимает.
  'lib/agents/kernel-digest.ts',
  'lib/agents/kernel/adapters/initiative-tasks.ts',
  'lib/agents/kernel/llm-budget.ts',
  'lib/agents/kernel/policy.ts',
  'lib/agents/scout-innovator.ts',
  'lib/ai/anon-chat-guard.ts',
  'lib/ai/daily-spend-gate.ts',
  'lib/ai/providers.ts',
  'lib/kuzmich/core.ts',
  'lib/kuzmich/operator-chat.ts',
  'lib/notifications/cover-image.ts',
  'lib/operators/ai-quota.ts',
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

/**
 * Файл берёт функцию решения о стопе в любой форме: именованный импорт или
 * реэкспорт (`import { x }`, `export { x } from`), обращение к члену модуля
 * (`gate.x` после `import * as gate` или `await import(...)`), деструктуризация
 * (`const { x } = await import(...)`). Объявление функции и её вызов по имени
 * внутри своего модуля — не импорт.
 */
function usesDecision(file: string): boolean {
  const src = read(file);
  if (!DECISION_NAMES.some((n) => src.includes(n))) return false;
  const names = new Set(DECISION_NAMES);
  let hit = false;
  walk(file, (n) => {
    if (hit) return;
    if (ts.isImportSpecifier(n) || ts.isExportSpecifier(n)) hit = names.has((n.propertyName ?? n.name).text);
    else if (ts.isPropertyAccessExpression(n)) hit = names.has(n.name.text);
    else if (ts.isBindingElement(n)) {
      const key = n.propertyName ?? n.name;
      hit = ts.isIdentifier(key) && names.has(key.text);
    }
  });
  return hit;
}

describe('(в) одни ворота: импортёры функций решения о стопе', () => {
  const importers = ['app', 'lib', 'scripts'].flatMap(sourceFiles).filter(usesDecision).sort();

  it('состав импортёров заморожен', () => {
    const fresh = importers.filter((f) => !DECISION_IMPORTERS.includes(f));
    expect(fresh, 'решение о стопе принимает только daily-spend-gate; новый вход — через '
      + 'assertBackgroundLlmBudget или явная запись сюда с причиной').toEqual([]);
    const stale = DECISION_IMPORTERS.filter((f) => !importers.includes(f));
    expect(stale, 'устаревшая запись: файл больше не импортирует функции решения').toEqual([]);
  });
});

// ── (г) Прямые пути к провайдеру в фоне ──────────────────────────────────

/** Экспортированные функции lib/ai/providers.ts по имени. */
const providerExports = new Map<string, ts.FunctionDeclaration>();
for (const st of ast(PROVIDERS).statements) {
  if (ts.isFunctionDeclaration(st) && st.name && st.body
    && st.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) providerExports.set(st.name.text, st);
}
/** Имена функций, вызванных внутри узла (на любой глубине). */
function calledNames(root: ts.Node): Set<string> {
  const out = new Set<string>();
  const go = (n: ts.Node) => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression)) out.add(n.expression.text);
    ts.forEachChild(n, go);
  };
  go(root);
  return out;
}
const STOP_ASSERTS = new Set(['assertBackgroundLlmBudget', 'assertDailyLlmBudget']);
/** Вход со стопом: ПЕРВАЯ инструкция тела — `await assert…LlmBudget()`. */
function gateIsFirst(fn: ts.FunctionDeclaration): boolean {
  const first = fn.body?.statements[0];
  if (!first || !ts.isExpressionStatement(first) || !ts.isAwaitExpression(first.expression)) return false;
  const call = first.expression.expression;
  return ts.isCallExpression(call) && ts.isIdentifier(call.expression) && STOP_ASSERTS.has(call.expression.text);
}
/**
 * Тонкие обёртки над входом со стопом: сами к провайдеру не ходят. Имя → вход,
 * который обёртка зовёт. Список рукописный намеренно: обёртку читает человек,
 * а сторож ниже проверяет, что она зовёт свой вход и не зовёт ни одного листа.
 */
const STOP_WRAPPERS: Readonly<Record<string, string>> = {
  callAIDecision: 'callAIDecisionDetailed',
  callVision: 'callVisionDetailed',
  callAIWaterfall: 'callAIWaterfallDetailed',
  callAIWaterfallOrNull: 'callAIWaterfall',
  callAIQualityOrNull: 'callAIQuality',
  callAIFastOrNull: 'callAIFast',
  callAIWithModelDirect: 'callAIWithModel',
};
const CALL_EXPORTS = [...providerExports.keys()].filter((n) => /^call[A-Z]/.test(n));
const STOP_ENTRIES = new Set(CALL_EXPORTS.filter((n) => gateIsFirst(providerExports.get(n)!)));
/**
 * Листья: любой экспорт `call*` из providers.ts, у которого ворота не стоят
 * первой инструкцией и который не обёртка над входом со стопом. Список
 * выводится из кода, а не пишется рукой: новый лист попадает под сторож сам
 * (ревью безопасности на PR 2c: в рукописных тринадцати именах не было
 * `callGLM`, который уже звала проба, и ещё шести листьев).
 */
const PROVIDER_LEAVES = CALL_EXPORTS.filter((n) => !STOP_ENTRIES.has(n) && !(n in STOP_WRAPPERS));
/** Листья провайдеров и платная картинка: ходят к провайдеру мимо входов со стопом. */
const DIRECT_NAMES = new Set([...PROVIDER_LEAVES, 'generateQwenImageUrl']);
/** Хосты задания: подстрока шире имени из реестра (`dashscope` ловит оба региона и новые). */
const TASK_HOSTS = [
  'api.deepseek.com', 'dashscope', 'openrouter.ai', 'api.anthropic.com', 'generativelanguage.googleapis.com', 'api.x.ai',
];
/** Все хосты LLM из реестра D2 (lib/agents/compliance/provider-registry.ts): новый хост реестра попадает под сторож сам. */
const PROVIDER_HOSTS = [
  ...TASK_HOSTS,
  ...LLM_ENDPOINTS.map((e) => e.host).filter((h) => !TASK_HOSTS.some((t) => h.includes(t))),
];
/** Реестр хостов — источник списка: его собственные литералы прямым путём не считаются (проверка ниже). */
const HOSTS_SOURCE = 'lib/agents/compliance/provider-registry.ts';
/** Файл записан в реестре D2 точкой егресса к LLM: прямой путь, даже когда адрес приходит из переменной. */
const EGRESS = 'egress:D2';

// ── Чтение ключа LLM-провайдера из окружения (шаг 4 серии «ядро») ─────────────
// Крон может взять ключ из process.env и сходить в модель сам: адрес из
// переменной (хоста в строке нет), листа нет. Тогда суточный стоп, метка агента
// и учёт расхода проходят мимо. Четвёртый признак прямого пути — само чтение ключа.
const PROVIDER_CONFIG = 'lib/ai/provider-config.ts';
const GIGACHAT_CLIENT = 'lib/gigachat/client.ts';
/** Где платформа сама читает ключи провайдеров: по этим файлам сверяется список ниже. */
const KEY_SOURCES = [PROVIDER_CONFIG, PROVIDERS, GIGACHAT_CLIENT];
/**
 * Переменные окружения с ключами LLM-провайдеров. Только имена: значения
 * сторожу не нужны и нигде не выводятся. У каждого имени — кто его читает.
 *
 * Сторож видит имя литералом: идентификатором или строкой, целиком равной
 * имени. Чтение по имени из переменной (`process.env[name]`, `env[k.env]`) он
 * по построению не видит — видит только место, где это имя записано.
 */
const PROVIDER_KEY_ENVS: ReadonlySet<string> = new Set([
  'OR_API_KEY', 'OPENROUTER_API_KEY', // provider-config getOpenRouterKey: OpenRouter
  'OPENROUTER_MANAGEMENT_KEY',        // providers.ts: ключ управления OpenRouter (баланс); модель не зовёт, но секрет провайдера
  'DEEPSEEK_API_KEY',                 // provider-config getDeepSeekKey
  'MOONSHOT_API_KEY',                 // provider-config getMoonshotKey
  'ANTHROPIC_API_KEY',                // provider-config getAnthropicKey
  'XAI_API_KEY',                      // provider-config getXaiKey
  'GEMINI_API_KEY',                   // provider-config getGeminiKey
  'XIAOMI_API_KEY',                   // provider-config getMiMoKey
  'MINIMAX_API_KEY',                  // provider-config getMiniMaxKey
  'MUSE_SPARK_API_KEY',               // provider-config getMuseSparkKey
  'YANDEX_API_KEY',                   // provider-config getYandexKey
  'GLM_API_KEY',                      // provider-config getGLMKey
  'NVIDIA_API_KEY',                   // provider-config getNvidiaKey
  'GROQ_API_KEY',                     // provider-config getGroqKey
  'CEREBRAS_API_KEY',                 // provider-config getCerebrasKey
  'MISTRAL_API_KEY',                  // provider-config getMistralKey
  'FUGU_API_KEY',                     // provider-config getFuguKey
  'TIMEWEB_AI_AGENTS',                // provider-config getTimewebAgents: JSON с токенами агентов Timeweb
  'DASHSCOPE_API_KEY',                // providers.ts читает сам: Qwen (DashScope)
  'YANDEX_AGENT_API_KEY',             // providers.ts читает сам: агент Yandex AI Studio
  'TIMEWEB_AI_GATEWAY_KEY',           // providers.ts читает сам: шлюз Timeweb AI Gateway
  'GIGACHAT_CREDENTIALS', 'GIGACHAT_AUTH_KEY', // lib/gigachat/client.ts
]);
/** Секреты из тех же файлов, которые ключом провайдера не являются, — с причиной. */
const NOT_PROVIDER_KEYS: Readonly<Record<string, string>> = {
  RELAY_SECRET: 'секрет реле в заголовке X-Relay-Secret: открывает наш релей, а не счёт у провайдера',
};
/**
 * Геттеры ключей — экспорты provider-config вида get…Key и getTimewebAgents
 * (отдаёт токены агентов Timeweb). Список выводится из кода, как листья:
 * новый геттер попадает под сторож сам. getOpenRouterKeySource и
 * describeOpenRouterKey сюда не входят: они отдают имя переменной и форму
 * ключа, а не сам ключ.
 */
const KEY_GETTERS: ReadonlySet<string> = new Set(
  ast(PROVIDER_CONFIG).statements
    .filter((st): st is ts.FunctionDeclaration => ts.isFunctionDeclaration(st) && !!st.name
      && !!st.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword))
    .map((st) => st.name!.text)
    .filter((n) => /^get[A-Za-z]*Key$/.test(n) || n === 'getTimewebAgents'),
);
/** Имена переменных окружения, которые файл читает: process.env.X, process.env['X'] и envKey('X'). */
function envNamesRead(file: string): Set<string> {
  const out = new Set<string>();
  const isProcessEnv = (e: ts.Expression) => ts.isPropertyAccessExpression(e) && e.name.text === 'env'
    && ts.isIdentifier(e.expression) && e.expression.text === 'process';
  walk(file, (n) => {
    if (ts.isPropertyAccessExpression(n) && isProcessEnv(n.expression)) out.add(n.name.text);
    else if (ts.isElementAccessExpression(n) && isProcessEnv(n.expression) && isStr(n.argumentExpression)) out.add(n.argumentExpression.text);
    else if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'envKey' && isStr(n.arguments[0])) {
      out.add(n.arguments[0].text);
    }
  });
  return out;
}

/**
 * Что исходник берёт у провайдера напрямую: имена листьев как идентификаторы
 * (вызов или передача функцией, например probeAI(callOpenrouter)), хосты в
 * любых строках и шаблонах и запись файла в реестре егресса D2. Импорт листа сам по себе не считается; комментарии
 * AST не видит; имя листа в тексте промпта — строка, а не идентификатор.
 * Импорт под другим именем (`import { callQwen as q }`) считается сразу:
 * дальше лист зовётся уже не своим именем, и по идентификатору его не найти.
 *
 * Шаг 4: чтение ключа провайдера из окружения. `env:<ИМЯ>` — имя из
 * PROVIDER_KEY_ENVS идентификатором вне импорта (process.env.X, env.X,
 * деструктуризация) или строкой, целиком равной имени (process.env['X'],
 * envKey('X'), keyEnv: 'X'); имя внутри текста ошибки не считается.
 * `key:<геттер>` — геттер ключа из provider-config по тем же правилам, что лист.
 */
function directPathHits(file: string, text: string): string[] {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true,
    file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found = new Set<string>();
  if (LLM_EGRESS_FILES.includes(file)) found.add(EGRESS);
  const inImport = (n: ts.Node) => {
    for (let p: ts.Node | undefined = n.parent; p; p = p.parent) if (ts.isImportDeclaration(p)) return true;
    return false;
  };
  const go = (n: ts.Node) => {
    if (ts.isImportSpecifier(n)) {
      if (n.propertyName && DIRECT_NAMES.has(n.propertyName.text)) found.add(n.propertyName.text);
      if (n.propertyName && KEY_GETTERS.has(n.propertyName.text)) found.add(`key:${n.propertyName.text}`);
    } else if (ts.isIdentifier(n)) {
      if (!inImport(n)) {
        if (DIRECT_NAMES.has(n.text)) found.add(n.text);
        if (PROVIDER_KEY_ENVS.has(n.text)) found.add(`env:${n.text}`);
        if (KEY_GETTERS.has(n.text)) found.add(`key:${n.text}`);
      }
    } else if (isStr(n) || n.kind === ts.SyntaxKind.TemplateHead || n.kind === ts.SyntaxKind.TemplateMiddle
      || n.kind === ts.SyntaxKind.TemplateTail) {
      const literal = (n as ts.LiteralLikeNode).text;
      if (file !== HOSTS_SOURCE) for (const h of PROVIDER_HOSTS) if (literal.includes(h)) found.add(`host:${h}`);
      // Строка или шаблон без подстановок, целиком равные имени ключа.
      if (isStr(n) && PROVIDER_KEY_ENVS.has(literal)) found.add(`env:${literal}`);
    }
    ts.forEachChild(n, go);
  };
  go(sf);
  return [...found].sort();
}

const PROBE = 'проба: вне стопа (решение руководителя: единицы токенов, а в день стопа нужно знать, живы ли провайдеры)';

/**
 * Прямые пути в кронах и lib/agents (ревизия PR 2c, 29.11). Состав по файлам,
 * без номеров строк: сдвиг кода сторожа не краснит, новое имя или хост — краснит.
 */
const DIRECT_PATHS: ReadonlyArray<{ file: string; found: string[]; reason: string }> = [
  { file: 'app/api/cron/ai-models/route.ts', found: ['host:api.deepseek.com'], reason: `${PROBE}; пинг ?ping=1` },
  {
    file: 'app/api/cron/anthropic-path-probe/route.ts',
    found: ['env:ANTHROPIC_API_KEY', 'host:api.anthropic.com', 'host:gateway.ai.cloudflare.com'],
    reason: 'проба пути с раннера: вне стопа',
  },
  {
    file: 'app/api/cron/deepseek-model-probe/route.ts',
    found: ['env:DEEPSEEK_API_KEY', 'host:api.deepseek.com'],
    reason: PROBE,
  },
  {
    file: 'app/api/cron/gemini-path-probe/route.ts',
    found: [EGRESS, 'env:GEMINI_API_KEY'],
    reason: 'проба пути прод → Gemini, одна генерация в один токен; метки нет — вне фона; адрес приходит из lib/ai/gemini-endpoint.ts',
  },
  {
    file: 'app/api/cron/health/route.ts',
    found: ['callAnthropic', 'callDeepSeek', 'callFugu', 'callOpenrouter', 'callQwen', 'callTimewebGateway',
      'env:ANTHROPIC_API_KEY', 'env:DASHSCOPE_API_KEY', 'env:FUGU_API_KEY', 'env:TIMEWEB_AI_GATEWAY_KEY', 'key:getTimewebAgents'],
    reason: `${PROBE}; пять листьев через probeAI`,
  },
  {
    file: 'app/api/cron/model-knowledge-probe/route.ts',
    found: ['callDeepSeek', 'callGLM', 'callKimi', 'callQwen', 'callQwenSearch', 'callYandexGPT',
      'env:DASHSCOPE_API_KEY', 'env:DEEPSEEK_API_KEY', 'env:GLM_API_KEY', 'env:MOONSHOT_API_KEY', 'env:YANDEX_API_KEY'],
    reason: PROBE,
  },
  {
    file: 'app/api/cron/voice-probe/route.ts',
    found: [EGRESS, 'env:DEEPSEEK_API_KEY', 'host:api.deepseek.com'],
    reason: `${PROBE}; синтез речи DeepSeek по литералу и DashScope по адресу из nativeBase()`,
  },
  { file: 'app/api/cron/yandex-mcp-probe/route.ts', found: ['callYandexAgentWithMcp'], reason: PROBE },
  {
    file: 'lib/agents/scout-innovator.ts',
    found: ['callQwen'],
    reason: 'за воротами: первая инструкция generateStructuredProposals — isBackgroundLlmBudgetStopped (PR 2c)',
  },
  {
    file: 'lib/agents/sdk/sdk-runner.ts',
    found: ['host:openrouter.ai', 'key:getOpenRouterKey'],
    reason: 'туристский и операторский чат: вне стопа (решение владельца 29.11)',
  },
];

/** `if (await isBackgroundLlmBudgetStopped()) …` — ворота суточного стопа на прямом пути. */
function isGateIf(st: ts.Node | undefined): st is ts.IfStatement {
  if (!st || !ts.isIfStatement(st)) return false;
  const cond = st.expression;
  return ts.isAwaitExpression(cond) && ts.isCallExpression(cond.expression)
    && ts.isIdentifier(cond.expression.expression) && cond.expression.expression.text === 'isBackgroundLlmBudgetStopped';
}
/** Есть ли внутри узла вызов одной из функций по имени (на любой глубине). */
function callsAny(root: ts.Node, names: ReadonlySet<string>): boolean {
  let hit = false;
  const go = (n: ts.Node) => {
    if (hit) return;
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && names.has(n.expression.text)) { hit = true; return; }
    ts.forEachChild(n, go);
  };
  go(root);
  return hit;
}

describe('(г) прямые пути к провайдеру в фоне — замороженный список', () => {
  const scanned = [...sourceFiles('app/api/cron'), ...sourceFiles('lib/agents')];
  const actual = new Map<string, string[]>();
  for (const f of scanned) {
    const hits = directPathHits(f, read(f));
    if (hits.length) actual.set(f, hits);
  }
  const known = new Map(DIRECT_PATHS.map((e) => [e.file, e]));
  const HINT = 'прямой путь к провайдеру в фоне (лист, хост, егресс или чтение ключа из окружения): '
    + 'за ворота isBackgroundLlmBudgetStopped или запись с причиной';

  it('новый файл с прямым путём — красный', () => {
    const fresh = [...actual.keys()].filter((f) => !known.has(f));
    expect(fresh.map((f) => `${f}: ${actual.get(f)!.join(', ')}`), HINT).toEqual([]);
  });

  it.each(DIRECT_PATHS.map((e) => [e.file]))('%s: состав имён и хостов прежний', (file) => {
    const now = actual.get(file) ?? [];
    const was = known.get(file)!.found;
    // Новое имя или хост в известном файле — прямой путь без записи.
    expect(now.filter((x) => !was.includes(x)), HINT).toEqual([]);
    // Записанного в файле больше нет — запись устарела: её убирают, а не
    // держат про запас (под ней вырос бы новый прямой путь без причины).
    expect(was.filter((x) => !now.includes(x)),
      'устаревшая запись: этого в файле больше нет — убрать из DIRECT_PATHS').toEqual([]);
  });

  it('у каждой записи есть причина', () => {
    for (const e of DIRECT_PATHS) expect(e.reason.trim(), e.file).not.toBe('');
  });

  describe('откуда берутся листья и хосты', () => {
    // Входы со стопом PR 1a и 1c: сними ворота у любого — он станет листом,
    // и каждый крон, который его зовёт, покраснеет как новый прямой путь.
    const KNOWN_ENTRIES = [
      'callToolsWaterfall', 'callAIWithModel', 'callAICheap', 'callAIDecisionDetailed', 'callVisionDetailed',
      'callGeminiTranscribe', 'callGeminiPDF', 'callAIWaterfallDetailed', 'callAIQuality', 'callAIFast',
    ];

    it('у входов со стопом ворота — первая инструкция тела', () => {
      expect(KNOWN_ENTRIES.filter((n) => !STOP_ENTRIES.has(n)), 'ворота сняты или стоят не первой инструкцией').toEqual([]);
    });

    it('обёртка зовёт свой вход со стопом и сама к провайдеру не ходит', () => {
      for (const [name, target] of Object.entries(STOP_WRAPPERS)) {
        const fn = providerExports.get(name);
        expect(fn, `${name}: обёртки больше нет в providers.ts — убрать из STOP_WRAPPERS`).toBeDefined();
        expect(STOP_ENTRIES.has(target) || target in STOP_WRAPPERS, `${name}: ${target} — не вход со стопом`).toBe(true);
        const called = calledNames(fn!.body!);
        expect(called.has(target), `${name} не зовёт ${target}`).toBe(true);
        expect([...called].filter((c) => c === 'fetch' || PROVIDER_LEAVES.includes(c)), `${name} ходит к провайдеру сама`).toEqual([]);
      }
    });

    it('листья — все остальные экспорты call* из providers.ts, включая тринадцать имён задания', () => {
      const TASK_NAMES = ['callDeepSeek', 'callKimi', 'callQwen', 'callQwenSearch', 'callYandexGPT', 'callMinimax', 'callXai',
        'callAnthropic', 'callOpenrouter', 'callGeminiDirect', 'callFugu', 'callYandexAgentWithMcp', 'generateQwenImageUrl'];
      expect(TASK_NAMES.filter((n) => !DIRECT_NAMES.has(n))).toEqual([]);
      // Находка ревью безопасности: этих листьев в рукописном списке не было.
      for (const n of ['callGLM', 'callNvidia', 'callGroq', 'callCerebras', 'callMistral', 'callMiniMax', 'callMuseSpark']) {
        expect(DIRECT_NAMES.has(n), n).toBe(true);
      }
      // Каждый экспорт call* — вход со стопом, обёртка или лист: четвёртого нет.
      for (const n of CALL_EXPORTS) {
        expect([STOP_ENTRIES.has(n), n in STOP_WRAPPERS, DIRECT_NAMES.has(n)].filter(Boolean).length, n).toBe(1);
      }
    });

    it('хосты — шесть из задания и все хосты LLM реестра D2', () => {
      for (const e of LLM_ENDPOINTS) expect(PROVIDER_HOSTS.some((h) => e.host.includes(h)), e.host).toBe(true);
      expect(PROVIDER_HOSTS).toEqual(expect.arrayContaining(['open.bigmodel.cn', 'api.groq.com', 'api.minimax.chat']));
    });

    it('ключи — все секреты провайдеров, которые читают provider-config, providers и gigachat', () => {
      const read = new Set(KEY_SOURCES.flatMap((f) => [...envNamesRead(f)]));
      const secrets = [...read].filter((n) => /(_KEY|_TOKEN|_SECRET|_CREDENTIALS|_AGENTS)$/.test(n)).sort();
      // Ноль найденных — отказ чтения, а не «секретов нет» (§4.0).
      expect(secrets.length).toBeGreaterThan(0);
      expect(secrets.filter((n) => !PROVIDER_KEY_ENVS.has(n) && !(n in NOT_PROVIDER_KEYS)),
        'новый секрет провайдера: в PROVIDER_KEY_ENVS или в NOT_PROVIDER_KEYS с причиной').toEqual([]);
      expect([...PROVIDER_KEY_ENVS].filter((n) => !read.has(n)),
        'устаревший ключ: ни provider-config, ни providers, ни gigachat его не читают — убрать из PROVIDER_KEY_ENVS').toEqual([]);
      expect(Object.keys(NOT_PROVIDER_KEYS).filter((n) => !read.has(n)),
        'устаревшее исключение: этот секрет больше никто не читает — убрать из NOT_PROVIDER_KEYS').toEqual([]);
      for (const [name, why] of Object.entries(NOT_PROVIDER_KEYS)) expect(why.trim(), name).not.toBe('');
    });

    it('геттеры ключей — экспорты provider-config', () => {
      for (const n of ['getOpenRouterKey', 'getDeepSeekKey', 'getAnthropicKey', 'getGeminiKey', 'getGroqKey', 'getTimewebAgents']) {
        expect(KEY_GETTERS.has(n), n).toBe(true);
      }
      // Эти отдают имя переменной и форму ключа, а не сам ключ.
      expect(KEY_GETTERS.has('getOpenRouterKeySource')).toBe(false);
      expect(KEY_GETTERS.has('describeOpenRouterKey')).toBe(false);
    });

    it('реестр хостов — данные, не вызов: в нём нет ни листа, ни fetch', () => {
      // Его литералы сторож не считает (он источник списка) — взамен проверяет это.
      expect(directPathHits(HOSTS_SOURCE, read(HOSTS_SOURCE))).toEqual([]);
      expect(callsAny(ast(HOSTS_SOURCE), new Set(['fetch']))).toBe(false);
    });
  });

  it('разведчик: ворота — первая инструкция generateStructuredProposals', () => {
    let first: ts.Statement | undefined;
    walk('lib/agents/scout-innovator.ts', (n) => {
      if (ts.isFunctionDeclaration(n) && n.name?.text === 'generateStructuredProposals') first = n.body?.statements[0];
    });
    expect(first, 'generateStructuredProposals не найдена').toBeDefined();
    expect(isGateIf(first), 'первая инструкция — не if (await isBackgroundLlmBudgetStopped())').toBe(true);
    // Ветка ворот возвращает управление, а не только пишет в лог.
    const then = (first as ts.IfStatement).thenStatement;
    const head = ts.isBlock(then) ? then.statements[0] : then;
    expect(head && ts.isReturnStatement(head), 'ветка ворот не начинается с return').toBe(true);
  });

  it('картинки: ворота стоят до первого обращения к сети', () => {
    const file = 'lib/notifications/cover-image.ts';
    const fns = new Map<string, ts.Block>();
    walk(file, (n) => {
      if (ts.isFunctionDeclaration(n) && n.name && n.body) fns.set(n.name.text, n.body);
    });
    const body = fns.get('generateQwenImageUrl');
    expect(body, 'generateQwenImageUrl не найдена').toBeDefined();
    // Сеть в этой функции — свой fetch и generateViaMultimodal (у неё fetch внутри).
    expect(fns.has('generateViaMultimodal') && callsAny(fns.get('generateViaMultimodal')!, new Set(['fetch'])),
      'generateViaMultimodal больше не ходит в сеть — сторож разошёлся с кодом').toBe(true);
    const NET = new Set(['fetch', 'generateViaMultimodal']);
    // Ворота — инструкция верхнего уровня тела с `return null`, а не где-то в ветке.
    const gate = body!.statements.findIndex((st) => isGateIf(st)
      && ts.isReturnStatement(st.thenStatement) && st.thenStatement.expression?.kind === ts.SyntaxKind.NullKeyword);
    const net = body!.statements.findIndex((st) => callsAny(st, NET));
    expect(gate, 'ворот верхнего уровня нет').toBeGreaterThanOrEqual(0);
    expect(net, 'обращение к сети не найдено — сторож разошёлся с кодом').toBeGreaterThan(0);
    expect(gate).toBeLessThan(net);
  });

  describe('что считается прямым путём', () => {
    const hits = (text: string) => directPathHits('x.ts', text);

    it('вызов листа и передача его функцией — считаются', () => {
      expect(hits('const r = await callQwen(messages);')).toEqual(['callQwen']);
      expect(hits('await probeAI(callOpenrouter);')).toEqual(['callOpenrouter']);
      // Листья, которых не было в рукописном списке (ревью безопасности на PR 2c).
      expect(hits('const r = await callGLM(messages);')).toEqual(['callGLM']);
      expect(hits('const r = await callGroq(messages);')).toEqual(['callGroq']);
    });

    it('вход со стопом и обёртка над ним — не прямой путь', () => {
      expect(hits('const r = await callAIFast(messages);')).toEqual([]);
      expect(hits('const r = await callAIWaterfallOrNull(messages);')).toEqual([]);
      expect(hits('const r = await callGeminiPDF(pdf, prompt);')).toEqual([]);
    });

    it('лист под другим именем и через модуль целиком — считаются', () => {
      expect(hits("import { callQwen as q } from '@/lib/ai/providers';\nexport const r = () => q([]);")).toEqual(['callQwen']);
      expect(hits("import * as p from '@/lib/ai/providers';\nexport const r = () => p.callKimi([]);")).toEqual(['callKimi']);
      expect(hits("export const r = async () => { const { callXai: x } = await import('@/lib/ai/providers'); return x([]); };"))
        .toEqual(['callXai']);
    });

    it('имя листа в строке промпта, в комментарии и в одном импорте — не считается', () => {
      expect(hits("const prompt = 'прямые вызовы callQwen/callDeepSeek запрещены';")).toEqual([]);
      expect(hits('const p = `только через callAIFast, не callQwen`;')).toEqual([]);
      expect(hits('// callQwen(messages) здесь не зовётся\nexport const x = 1;')).toEqual([]);
      expect(hits("import { callQwen } from '@/lib/ai/providers';\nexport const x = 1;")).toEqual([]);
    });

    it('чтение ключа провайдера из окружения — считается', () => {
      expect(hits('const k = process.env.DEEPSEEK_API_KEY;')).toEqual(['env:DEEPSEEK_API_KEY']);
      expect(hits("const k = process.env['GROQ_API_KEY'];")).toEqual(['env:GROQ_API_KEY']);
      expect(hits('const k = process.env[`MOONSHOT_API_KEY`];')).toEqual(['env:MOONSHOT_API_KEY']);
      expect(hits('const { ANTHROPIC_API_KEY } = process.env;')).toEqual(['env:ANTHROPIC_API_KEY']);
      expect(hits('const { GEMINI_API_KEY: k } = process.env;')).toEqual(['env:GEMINI_API_KEY']);
      expect(hits("const k = readSecret('OR_API_KEY');")).toEqual(['env:OR_API_KEY']);
      expect(hits('export const f = (env = process.env) => env.XAI_API_KEY;')).toEqual(['env:XAI_API_KEY']);
      expect(hits('const k = getDeepSeekKey();')).toEqual(['key:getDeepSeekKey']);
      expect(hits("import { getOpenRouterKey as k } from '@/lib/ai/provider-config';\nexport const r = () => k();"))
        .toEqual(['key:getOpenRouterKey']);
    });

    it('не ключ провайдера и не чтение — не считается', () => {
      expect(hits('const a = process.env.CRON_SECRET; const b = process.env.TELEGRAM_BOT_TOKEN;')).toEqual([]);
      expect(hits('const m = process.env.DEEPSEEK_MODEL;')).toEqual([]);
      expect(hits("const msg = 'DEEPSEEK_API_KEY не задан';")).toEqual([]);
      expect(hits('// ключ берётся из process.env.DEEPSEEK_API_KEY\nexport const x = 1;')).toEqual([]);
      expect(hits("import { getDeepSeekKey } from '@/lib/ai/provider-config';\nexport const x = 1;")).toEqual([]);
      expect(hits('const a = getOpenRouterKeySource(); const b = describeOpenRouterKey();')).toEqual([]);
    });

    it('хост провайдера в строке и в шаблоне — считается', () => {
      expect(hits("const u = 'https://api.deepseek.com/v1/chat';")).toEqual(['host:api.deepseek.com']);
      expect(hits('const u = `https://dashscope-intl.aliyuncs.com/${path}`;')).toEqual(['host:dashscope']);
      expect(hits('const u = `https://api.x.ai/v1`;')).toEqual(['host:api.x.ai']);
      expect(hits("const u = 'https://open.bigmodel.cn/api/paas/v4';")).toEqual(['host:open.bigmodel.cn']);
      expect(hits("const u = 'https://api.groq.com/openai/v1';")).toEqual(['host:api.groq.com']);
      expect(hits('const u = `${base}/v1 через openrouter.ai`;')).toEqual(['host:openrouter.ai']);
      expect(hits('// https://openrouter.ai/api/v1 — только в комментарии\nexport const x = 1;')).toEqual([]);
    });
  });
});
