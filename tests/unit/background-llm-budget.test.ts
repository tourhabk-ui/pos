/**
 * PR 1c серии «ядро» (29.11): суточный стоп трат LLM закрывает фоновых
 * агентов на семи входах, которые раньше шли мимо стопа (callAIFast,
 * callAIQuality, callAIDecisionDetailed, callAICheap, callVisionDetailed,
 * callGeminiPDF, callGeminiTranscribe).
 *
 * Держит:
 *   - assertBackgroundLlmBudget вызовом: стоп в фоне — DailyBudgetStopped;
 *     освобождённые агенты, вне фона, раннер, выключатель, открытый стоп —
 *     ничего; порядок проверок (раннер и выключатель — до чтения контекста);
 *   - сторожа чтением исходников: состав BUDGET_EXEMPT_AGENT_IDS, перечень
 *     всех id фонового контекста, где он вообще ставится, первые строки
 *     семи входов и отсутствие гейта в листьях;
 *   - callAIFastOrNull / callAIQualityOrNull: стоп в фоне — null без сети,
 *     вне фона — исключение, как раньше.
 * Ни одного вызова модели: сумма подменена, fetch подменён.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const h = vi.hoisted(() => ({
  currentAgentSpy: null as null | ReturnType<typeof vi.fn>,
}));

// Запись стопа в ядро (PR 1a) — динамический импорт ядра → БД и Telegram.
vi.mock('@/lib/agents/kernel/llm-budget', () => ({
  recordBudgetStop: vi.fn(async () => ({ first: false, throttled: true, taskId: null, spentUsd: null, dayKey: null })),
  ensureBudgetAlert: vi.fn(async () => ({ status: 'skipped' })),
  recordAgentBudgetDenial: vi.fn(async () => 'written'),
}));
vi.mock('@/lib/db-pool', () => ({ pool: { query: vi.fn(async () => ({ rows: [], rowCount: 0 })) } }));
vi.mock('@/lib/database', () => ({ query: vi.fn(async () => ({ rows: [], rowCount: 0 })) }));
// currentAgentId — шпион поверх настоящей: порядок проверок виден по вызовам.
vi.mock('@/lib/ai/usage-context', async (orig) => {
  const actual = await orig<typeof import('@/lib/ai/usage-context')>();
  const spy = vi.fn(actual.currentAgentId);
  h.currentAgentSpy = spy;
  return { ...actual, currentAgentId: spy };
});

import {
  assertBackgroundLlmBudget,
  BUDGET_EXEMPT_AGENT_IDS,
  configureDailySpendGateForTests,
  DailyBudgetStopped,
  isBackgroundLlmBudgetStopped,
} from '@/lib/ai/daily-spend-gate';
import { runWithUsageTracking } from '@/lib/ai/usage-context';
import { callAIFastOrNull, callAIQualityOrNull } from '@/lib/ai/providers';
import { LLM_AGENTS, LLM_BUDGET_EXEMPT_IDS, llmAgentEntry } from '@/lib/ai/llm-agent-registry';

const EXEMPT = ['kuzmich-grader', 'tour-reminder', 'road-basis', 'danger-analysis', 'rescue'];
const ROOT = process.cwd();
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

let spent = 5.4;
let errSpy: ReturnType<typeof vi.spyOn>;

/** Ключи провайдеров — пустые: ноги возвращают null, не обращаясь к сети. */
const PROVIDER_KEYS = [
  'ANTHROPIC_API_KEY', 'CEREBRAS_API_KEY', 'DASHSCOPE_API_KEY', 'DEEPSEEK_API_KEY', 'FUGU_API_KEY',
  'GEMINI_API_KEY', 'GLM_API_KEY', 'GROQ_API_KEY', 'MINIMAX_API_KEY', 'MISTRAL_API_KEY', 'MOONSHOT_API_KEY',
  'MUSE_SPARK_API_KEY', 'NVIDIA_API_KEY', 'OPENROUTER_API_KEY', 'OPENROUTER_MANAGEMENT_KEY', 'OR_API_KEY',
  'TIMEWEB_AI_GATEWAY_KEY', 'XAI_API_KEY', 'XIAOMI_API_KEY', 'YANDEX_AGENT_API_KEY', 'YANDEX_API_KEY',
];

beforeEach(() => {
  // На CI GITHUB_ACTIONS задана, и гейт в фоне там ничего не делает: без
  // снятия кейсы «стоп в фоне» зелёные локально и ложны на CI.
  vi.stubEnv('GITHUB_ACTIONS', '');
  vi.stubEnv('LLM_BUDGET_KERNEL', '');
  for (const k of PROVIDER_KEYS) vi.stubEnv(k, '');
  spent = 5.4;
  configureDailySpendGateForTests({ readSpendToday: async () => spent, budgetUsd: () => 5 });
  h.currentAgentSpy?.mockClear();
  errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  // Любой выход в сеть — не бросок, а 500: ноги отвечают отказом, как без сети.
  vi.stubGlobal('fetch', vi.fn(async () => new Response('нет сети в тесте', { status: 500 })));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  configureDailySpendGateForTests(null);
  errSpy.mockRestore();
});

const inAgent = <T>(id: string, fn: () => Promise<T>) => runWithUsageTracking(id, fn).then((r) => r.result);

describe('assertBackgroundLlmBudget', () => {
  it('стоп закрыт, фоновый агент не из списка — DailyBudgetStopped', async () => {
    await expect(inAgent('x', () => assertBackgroundLlmBudget())).rejects.toBeInstanceOf(DailyBudgetStopped);
  });

  it.each(EXEMPT)('освобождённый агент %s — не бросает', async (id) => {
    await expect(inAgent(id, () => assertBackgroundLlmBudget())).resolves.toBeUndefined();
  });

  it('вне фонового контекста (турист, админка) — не бросает', async () => {
    await expect(assertBackgroundLlmBudget()).resolves.toBeUndefined();
  });

  it('раннер GitHub внутри фонового контекста при стопе — не бросает и контекст не читает', async () => {
    vi.stubEnv('GITHUB_ACTIONS', 'true');
    await expect(inAgent('x', () => assertBackgroundLlmBudget())).resolves.toBeUndefined();
    expect(h.currentAgentSpy).not.toHaveBeenCalled();
  });

  it('LLM_BUDGET_KERNEL=off внутри фонового контекста при стопе — не бросает и контекст не читает', async () => {
    vi.stubEnv('LLM_BUDGET_KERNEL', ' Off ');
    await expect(inAgent('x', () => assertBackgroundLlmBudget())).resolves.toBeUndefined();
    expect(h.currentAgentSpy).not.toHaveBeenCalled();
  });

  it('стоп открыт — не бросает', async () => {
    spent = 1;
    configureDailySpendGateForTests({ readSpendToday: async () => spent, budgetUsd: () => 5 });
    await expect(inAgent('x', () => assertBackgroundLlmBudget())).resolves.toBeUndefined();
  });

  // Кейс выше берёт id 'x', которого в реестре нет. Каждый gated id реестра
  // обязан останавливаться: иначе освобождение «по факту записи в реестре»
  // прошло бы незамеченным.
  const GATED = Object.entries(LLM_AGENTS).filter(([, e]) => e.budget === 'gated').map(([id]) => id);
  it.each(GATED)('gated id %s при закрытом стопе — DailyBudgetStopped', async (id) => {
    await expect(inAgent(id, () => assertBackgroundLlmBudget())).rejects.toBeInstanceOf(DailyBudgetStopped);
  });
});

// PR 2c шага 2: та же проверка ответом, а не броском, — для прямых путей в
// фоне (картинки DashScope, первая ступень разведчика). Те же шесть случаев.
describe('isBackgroundLlmBudgetStopped', () => {
  it('стоп закрыт, фоновый агент не из списка — true', async () => {
    expect(await inAgent('x', () => isBackgroundLlmBudgetStopped())).toBe(true);
  });

  it.each(EXEMPT)('освобождённый агент %s — false', async (id) => {
    expect(await inAgent(id, () => isBackgroundLlmBudgetStopped())).toBe(false);
  });

  it('вне фонового контекста (турист, админка) — false', async () => {
    expect(await isBackgroundLlmBudgetStopped()).toBe(false);
  });

  it('раннер GitHub внутри фонового контекста при стопе — false и контекст не читает', async () => {
    vi.stubEnv('GITHUB_ACTIONS', 'true');
    expect(await inAgent('x', () => isBackgroundLlmBudgetStopped())).toBe(false);
    expect(h.currentAgentSpy).not.toHaveBeenCalled();
  });

  it('LLM_BUDGET_KERNEL=off внутри фонового контекста при стопе — false и контекст не читает', async () => {
    vi.stubEnv('LLM_BUDGET_KERNEL', ' Off ');
    expect(await inAgent('x', () => isBackgroundLlmBudgetStopped())).toBe(false);
    expect(h.currentAgentSpy).not.toHaveBeenCalled();
  });

  it('стоп открыт — false', async () => {
    spent = 1;
    configureDailySpendGateForTests({ readSpendToday: async () => spent, budgetUsd: () => 5 });
    expect(await inAgent('x', () => isBackgroundLlmBudgetStopped())).toBe(false);
  });
});

describe('callAIFastOrNull / callAIQualityOrNull при стопе', () => {
  it('в фоне — null без обращения к сети', async () => {
    expect(await inAgent('x', () => callAIFastOrNull([{ role: 'user', content: 'вопрос' }]))).toBeNull();
    expect(await inAgent('x', () => callAIQualityOrNull([{ role: 'user', content: 'вопрос' }]))).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('вне фона callAIQualityOrNull стоп не глотает: исключение, как раньше из водопада', async () => {
    await expect(callAIQualityOrNull([{ role: 'user', content: 'вопрос' }])).rejects.toBeInstanceOf(DailyBudgetStopped);
  });

  it('LLM_BUDGET_KERNEL=off: в фоне стоп из водопада не глотается — как на main', async () => {
    vi.stubEnv('LLM_BUDGET_KERNEL', 'off');
    // Новый гейт выключен, ноги без ключей молчат, водопад упирается в
    // прежний стоп (callAIWaterfallDetailed) — исключение, а не null.
    await expect(inAgent('x', () => callAIQualityOrNull([{ role: 'user', content: 'вопрос' }])))
      .rejects.toBeInstanceOf(DailyBudgetStopped);
  });

  it('в фоне прочие ошибки не глотаются', async () => {
    spent = 0;
    configureDailySpendGateForTests({ readSpendToday: async () => spent, budgetUsd: () => { throw new Error('порог не прочитан'); } });
    await expect(inAgent('x', () => callAIFastOrNull([{ role: 'user', content: 'вопрос' }]))).rejects.toThrow('порог не прочитан');
  });
});

// ── Сторожа чтением исходников ─────────────────────────────────────────────

function walk(dir: string, out: string[] = []): string[] {
  for (const f of readdirSync(join(ROOT, dir))) {
    const rel = `${dir}/${f}`;
    if (f === 'node_modules' || f.startsWith('.')) continue;
    if (statSync(join(ROOT, rel)).isDirectory()) walk(rel, out);
    else if (/\.(ts|tsx|js|mjs|cjs)$/.test(f)) out.push(rel);
  }
  return out;
}
const SOURCES = ['app', 'lib', 'scripts'].flatMap((d) => walk(d));
/** Объявление и внутренний вызов самих обёрток — не контекст агента. */
const USAGE_CONTEXT = 'lib/ai/usage-context.ts';
const CALL_RE = /(withSpendAgent|runWithUsageTracking)\(\s*['"]([^'"]+)['"]/g;
const ANY_CALL_RE = /(withSpendAgent|runWithUsageTracking)\(\s*([^\s)])/g;

/**
 * Перечень всех id фонового контекста — из реестра меток
 * lib/ai/llm-agent-registry.ts (PR 2a шага 2). Новый id в коде без записи
 * там — красный тест с просьбой решить: туристский он, безопасный или фон.
 */
const AGENT_IDS: ReadonlyArray<{ id: string; exempt: boolean }> = Object.entries(LLM_AGENTS)
  .map(([id, e]) => ({ id, exempt: e.budget === 'exempt' }));
/** Id, которые передаются не литералом: имя переменной и где она задана. */
const COMPUTED: ReadonlyArray<{ file: string; arg: string; ids: string[] }> = [
  { file: 'app/api/cron/kuzmich-eval/route.ts', arg: 'agentId', ids: ['kuzmich-eval', 'kuzmich-eval-live', 'kuzmich-eval-commercial'] },
  { file: 'lib/agents/managed/kuzmich-outcomes.ts', arg: 'GRADER_AGENT_ID', ids: ['kuzmich-grader'] },
  // Шаг 3 (30.11): помощник пропуска прогона при стопе спрашивает ворота от
  // имени крона. Перечень id закрыт типом BudgetSkippingAgent в самом файле.
  { file: 'lib/agents/budget-stop-skip.ts', arg: 'agentId', ids: ['editor', 'leads', 'user-photo-moderate'] },
];

describe('сторож: список освобождённых', () => {
  it('ровно пять id', () => {
    expect([...BUDGET_EXEMPT_AGENT_IDS].sort()).toEqual([...EXEMPT].sort());
  });

  it("'kuzmich-grader' — это GRADER_AGENT_ID оценщика ответов", () => {
    expect(read('lib/agents/managed/kuzmich-outcomes.ts')).toMatch(/const GRADER_AGENT_ID = 'kuzmich-grader';/);
  });

  it('пометки exempt в перечне совпадают со списком', () => {
    for (const a of AGENT_IDS) expect(BUDGET_EXEMPT_AGENT_IDS.has(a.id), a.id).toBe(a.exempt);
    expect(new Set(AGENT_IDS.map((a) => a.id)).size).toBe(AGENT_IDS.length);
  });
});

describe('сторож: реестр меток', () => {
  it('выведенный список освобождённых равен литеральным пяти id', () => {
    expect([...LLM_BUDGET_EXEMPT_IDS].sort()).toEqual([...EXEMPT].sort());
  });

  it('у каждого освобождённого есть непустая причина', () => {
    for (const [id, e] of Object.entries(LLM_AGENTS)) {
      if (e.budget === 'exempt') expect(e.reason?.trim(), id).toBeTruthy();
    }
  });

  it('id в исходнике реестра уникальны (объект молча взял бы последний)', () => {
    const src = read('lib/ai/llm-agent-registry.ts');
    const body = src.slice(src.indexOf('export const LLM_AGENTS'), src.indexOf('export function llmAgentEntry'));
    const keys = [...body.matchAll(/^\s+'([^']+)':/gm)].map((m) => m[1]);
    expect(keys.length).toBe(Object.keys(LLM_AGENTS).length);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('llmAgentEntry: запись или null', () => {
    expect(llmAgentEntry('leads')).toEqual({ budget: 'gated', group: 'leads_moderation_digest' });
    expect(llmAgentEntry('нет-такого')).toBeNull();
    expect(llmAgentEntry('toString')).toBeNull();
  });

  it('модуль реестра без импортов', () => {
    expect(read('lib/ai/llm-agent-registry.ts')).not.toMatch(/^\s*(import|export)\b[^\n]*\bfrom\s+['"]/m);
    expect(read('lib/ai/llm-agent-registry.ts')).not.toMatch(/\brequire\(|\bimport\(/);
  });
});

describe('сторож: перечень id фонового контекста', () => {
  const literal = new Map<string, string[]>();
  const nonLiteral: Array<{ file: string; arg: string }> = [];
  for (const file of SOURCES) {
    if (file === USAGE_CONTEXT) continue;
    const src = readFileSync(join(ROOT, file), 'utf8');
    for (const m of src.matchAll(CALL_RE)) literal.set(m[2], [...(literal.get(m[2]) ?? []), file]);
    for (const m of src.matchAll(ANY_CALL_RE)) {
      if (m[2] === "'" || m[2] === '"') continue;
      const arg = src.slice((m.index ?? 0) + m[0].length - 1).match(/^[A-Za-z_$][\w$]*/)?.[0] ?? m[2];
      nonLiteral.push({ file, arg });
    }
  }

  it('новый литеральный id в коде — красный: решить, туристский он или безопасный', () => {
    const known = new Set(AGENT_IDS.map((a) => a.id));
    const unknown = [...literal.keys()].filter((id) => !known.has(id));
    expect(unknown, `новые id: ${unknown.join(', ')} — внести в AGENT_IDS с решением exempt`).toEqual([]);
  });

  it('id из перечня есть в коде (литералом или известной переменной) — устаревших записей нет', () => {
    const computed = new Set(COMPUTED.flatMap((c) => c.ids));
    const stale = AGENT_IDS.map((a) => a.id).filter((id) => !literal.has(id) && !computed.has(id));
    expect(stale).toEqual([]);
  });

  it('нелитеральный первый аргумент — только agentId эвала, GRADER_AGENT_ID и помощник пропуска при стопе', () => {
    const allowed = new Set(COMPUTED.map((c) => `${c.file}:${c.arg}`));
    const extra = nonLiteral.filter((n) => !allowed.has(`${n.file}:${n.arg}`));
    expect(extra).toEqual([]);
    for (const c of COMPUTED) {
      expect(nonLiteral.some((n) => n.file === c.file && n.arg === c.arg), c.file).toBe(true);
      const src = read(c.file);
      for (const id of c.ids) expect(src, `${c.file}: ${id}`).toContain(`'${id}'`);
    }
  });
});

describe('сторож: где ставится фоновый контекст', () => {
  it('вне кронов и скриптов — оценщик Кузьмича, прогон дайджеста разведчика, помощник пропуска при стопе и PR-студия', () => {
    const outside = SOURCES.filter((f) => !f.startsWith('app/api/cron/') && !f.startsWith('scripts/') && f !== USAGE_CONTEXT)
      .filter((f) => /(withSpendAgent|runWithUsageTracking)\(/.test(readFileSync(join(ROOT, f), 'utf8')));
    expect(outside.sort(), 'новый вызов вне кронов: достижим ли он с пути туриста?').toEqual([
      'lib/agents/budget-stop-skip.ts',
      'lib/agents/managed/kuzmich-outcomes.ts',
      'lib/agents/scout-digest-run.ts',
      // 27.12: помощники редактора. Кто их зовёт — тест ниже.
      'lib/pr-studio/assist.ts',
    ]);
  });

  it('помощников PR-студии зовут только два роута администратора — с пути туриста они недостижимы', () => {
    // Типы не в счёт: импорт типа модель не зовёт.
    const importers = SOURCES.filter((f) => /import \{[^}]*\} from ['"](?:@\/lib\/pr-studio|\.)\/assist['"]/.test(readFileSync(join(ROOT, f), 'utf8')));
    expect(importers.sort()).toEqual([
      'app/api/admin/pr-studio/platform-adapter/route.ts',
      'app/api/admin/pr-studio/viral-editor/route.ts',
    ]);
    for (const f of importers) expect(read(f), f).toMatch(/const auth = await requireAdmin\(req\);\s*if \(auth instanceof NextResponse\) return auth;/);
  });

  it('помощник пропуска при стопе зовут только три крона — с пути туриста он недостижим', () => {
    // Он ставит метку агента вне крона. Позови его туристский путь — вызов
    // стал бы «фоновым» и остановился стопом, чего владелец не решал.
    const importers = SOURCES.filter((f) => /from ['"]@\/lib\/agents\/budget-stop-skip['"]/.test(readFileSync(join(ROOT, f), 'utf8')));
    expect(importers.sort()).toEqual([
      'app/api/cron/editor/route.ts',
      'app/api/cron/leads-process/route.ts',
      'app/api/cron/user-photo-moderate/route.ts',
    ]);
  });
});

describe('сторож: providers.ts', () => {
  const SRC = read('lib/ai/providers.ts');
  function body(name: string): string {
    const at = SRC.search(new RegExp(`\\n(?:export )?async function ${name}\\(`));
    expect(at, `${name} не найдена`).toBeGreaterThan(0);
    const sig = SRC.slice(at).match(/\):\s*Promise<[^\n]*>\s*\{\n/);
    expect(sig, `${name}: подпись не разобралась`).not.toBeNull();
    const start = at + (sig!.index ?? 0) + sig![0].length;
    return SRC.slice(start, SRC.indexOf('\n}\n', start));
  }
  const firstStatement = (name: string): string => body(name).split('\n').map((l) => l.trim())
    .find((l) => l !== '' && !l.startsWith('//')) ?? '';

  it.each([
    'callAIFast', 'callAIQuality', 'callAIDecisionDetailed', 'callAICheap',
    'callVisionDetailed', 'callGeminiPDF', 'callGeminiTranscribe',
  ])('%s начинается со стопа для фона', (name) => {
    expect(firstStatement(name)).toBe('await assertBackgroundLlmBudget();');
  });

  it('callVision и callAIDecision делегируют проверяемым входам — своей проверки не нужно', () => {
    expect(firstStatement('callVision')).toMatch(/^return \(await callVisionDetailed\(/);
    expect(firstStatement('callAIDecision')).toBe('return (await callAIDecisionDetailed(messages)).text;');
  });

  it.each([
    'callDeepSeek', 'callKimi', 'callQwen', 'callQwenSearch', 'callYandexGPT',
    'callMinimax', 'callXai', 'callAnthropic', 'callOpenrouter', 'callGeminiDirect',
  ])('лист %s стопа не содержит: исключение в одной ноге ломало бы гонку', (name) => {
    expect(body(name)).not.toContain('assertBackgroundLlmBudget');
  });

  it.each(['callToolsWaterfall', 'callAIWithModel', 'callAIWaterfallDetailed'])(
    'прежний вход %s по-прежнему со своим стопом',
    (name) => {
      expect(firstStatement(name)).toBe('await assertDailyLlmBudget();');
    },
  );
});
