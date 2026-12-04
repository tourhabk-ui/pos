// @vitest-environment node
/**
 * Шаг 5 серии «ядро» (30.11): утренняя сводка ядра владельцу — сборка текста
 * (lib/agents/kernel-digest.ts). Чистые функции: окно отправки, выключатель,
 * спокойный день одной строкой, запреты, поломки, траты LLM и стоп.
 *
 * Что сводка не печатает никогда: текст ошибок прогонов, текст исключений из
 * причин отказа, id ресурсов, персональные данные, секреты и зашитый час
 * границы суток стопа. Граница читается из базы и печатается по Камчатке.
 *
 * База подменена, сеть не трогается, модель не зовётся.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const poolQuery = vi.hoisted(() => vi.fn());
vi.mock('@/lib/db-pool', () => ({ pool: { query: (sql: string, params?: unknown[]) => poolQuery(sql, params) } }));
// Петлю самоулучшения читает свой модуль (GitHub и база) — здесь он подменён.
const loopRead = vi.hoisted(() => vi.fn());
vi.mock('@/lib/agents/pulse/pulse-loop-read', () => ({ readPulseLoop: (...a: unknown[]) => loopRead(...a) }));

import {
  LLM_BUDGET_DENY_PREFIX, LLM_BUDGET_DENY_TAIL, PRECOMMIT_FAILED_PREFIX,
  buildKernelDigest, cleanDenyReason, isKernelDigestWindow, kernelDigestCounts, kernelDigestDate,
  kernelDigestEnabled, readKernelDigestData, type DigestLlmDay, type KernelDigestData,
} from '@/lib/agents/kernel-digest';
import { LLM_BUDGET_DENY_REASON } from '@/lib/agents/kernel/llm-budget';
import { SPEND_PREV_DAY_SQL, SPEND_TODAY_SQL, STOP_DAY_START_SQL } from '@/lib/ai/spend-scope';
import { FAILING_RUNS_THRESHOLD } from '@/lib/agents/cron-failing';
import { WATCHDOG_MESSAGE_LIMIT } from '@/lib/agents/watchdog-message';
import { CRON_REGISTRY } from '@/lib/agents/cron-registry';
import { judgeLoop, type LoopInput } from '@/lib/agents/pulse/pulse-loop';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');

/** 01.12 09:12 по Камчатке. */
const NOW = new Date('2026-11-30T21:12:00Z');
/** Сутки стопа начинаются в 00:00 МСК = 09:00 КМЧ. */
const DAY_START_MSK = '2026-11-30T21:00:00.000Z';

/** Петля по настоящему правилу: все шаги живы, если не сказано иное. */
const loopOf = (over: Partial<LoopInput> = {}) => judgeLoop({
  today: '2026-12-01', last_snapshot: { date: '2026-12-01' }, triage_days: { n: 0 }, hand_days: { n: 0 },
  hand_failed: { n: 0 }, gate: { streak: 0, read: 30 }, edits: { claimed: 0 }, ...over,
});

const day = (over: Partial<DigestLlmDay> = {}): DigestLlmDay =>
  ({ spent: 0, runner: 0, unpriced: 0, stop_at: null, agents_denied: 0, ...over });

const TOURISTS: NonNullable<KernelDigestData['tourists']> = {
  day: { bookings: 1, leads: 2, stays: 0 },
  week: { bookings: 5, leads: 6, stays: 1 },
  unanswered: { open: 2, total: 40 },
  refusals: 4,
  replaced: { asked: 3, taken: 1 },
};

function quietData(over: Partial<KernelDigestData> = {}): KernelDigestData {
  return {
    tourists: TOURISTS,
    agents: {
      runs: 142, agents: 31, ok: 130, partial: 9, failed: 3, items_created: 57,
      top: [{ label: 'Scout Digest', items_created: 20 }, { label: 'Editor', items_created: 12 }],
    },
    kernel: { succeeded: 4, awaiting_merge: 1 },
    denied: [],
    failing: [],
    failed_terminal: [],
    stuck_effects: 0,
    llm: {
      day_start: DAY_START_MSK, limit: 5, stops_read: true,
      prev: day({ spent: 1.24, runner: 0.8 }),
      today: day({ spent: 0.03 }),
    },
    loop: loopOf(),
    read_failures: [],
    ...over,
  };
}
const text = (over: Partial<KernelDigestData> = {}) => buildKernelDigest(quietData(over), NOW).text;

beforeEach(() => {
  poolQuery.mockReset();
  loopRead.mockReset().mockResolvedValue(loopOf());
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('окно отправки и дата по Камчатке', () => {
  it('с 08:30 включительно до 12:00 по Камчатке', () => {
    expect(isKernelDigestWindow(new Date('2026-11-30T20:29:00Z'))).toBe(false); // 08:29
    expect(isKernelDigestWindow(new Date('2026-11-30T20:30:00Z'))).toBe(true);  // 08:30
    expect(isKernelDigestWindow(new Date('2026-11-30T23:59:00Z'))).toBe(true);  // 11:59
    expect(isKernelDigestWindow(new Date('2026-12-01T00:00:00Z'))).toBe(false); // 12:00
    expect(isKernelDigestWindow(new Date('2026-12-01T09:00:00Z'))).toBe(false); // 21:00
  });

  it('дата «уже отправлено» — камчатская: в полдень UTC она уже завтрашняя', () => {
    expect(kernelDigestDate(new Date('2026-11-30T11:59:00Z'))).toBe('2026-11-30');
    expect(kernelDigestDate(new Date('2026-11-30T12:00:00Z'))).toBe('2026-12-01');
    // Всё окно отправки лежит в одних камчатских сутках.
    expect(kernelDigestDate(new Date('2026-11-30T20:30:00Z'))).toBe('2026-12-01');
    expect(kernelDigestDate(new Date('2026-11-30T23:59:00Z'))).toBe('2026-12-01');
  });
});

describe('выключатель KERNEL_DIGEST', () => {
  it('без переменной — включено; выключает только off, без учёта регистра и пробелов', () => {
    expect(kernelDigestEnabled(undefined)).toBe(true);
    expect(kernelDigestEnabled('off')).toBe(false);
    expect(kernelDigestEnabled(' OFF ')).toBe(false);
    expect(kernelDigestEnabled('on')).toBe(true);
    expect(kernelDigestEnabled('0')).toBe(true);
    expect(kernelDigestEnabled('')).toBe(true);
  });

  it('по умолчанию читает переменную окружения', () => {
    vi.stubEnv('KERNEL_DIGEST', 'Off');
    expect(kernelDigestEnabled()).toBe(false);
  });
});

describe('граница суток стопа — одна, и час в тексте не зашит', () => {
  it('подписи суток — из момента начала, прочитанного в базе: сессия МСК даёт 09:00', () => {
    const t = text();
    expect(t).toContain('с 09:00 КМЧ');
    expect(t).toContain('30.11 09:00 — 01.12 09:00 КМЧ');
    expect(t).not.toContain('12:00');
    expect(t).not.toContain('UTC');
  });

  it('сессия UTC даёт 12:00 — тем же кодом, без правки шаблона', () => {
    const data = quietData();
    data.llm!.day_start = '2026-12-01T00:00:00.000Z';
    const t = buildKernelDigest(data, NOW).text;
    expect(t).toContain('с 12:00 КМЧ');
    expect(t).toContain('30.11 12:00 — 01.12 12:00 КМЧ');
    expect(t).not.toContain('09:00');
    expect(t).not.toContain('UTC');
  });

  it('и в неспокойном дне подписи считаются из той же границы', () => {
    const t = text({ stuck_effects: 2 });
    expect(t).toContain('закрытые сутки (30.11 09:00 — 01.12 09:00 КМЧ)');
    expect(t).toContain('Текущие (с 09:00 КМЧ)');
    expect(t).not.toContain('UTC');
  });

  it('стоп, сводка и ключ задачи стопа берут границу одним выражением', () => {
    expect(SPEND_TODAY_SQL).toContain(STOP_DAY_START_SQL);
    expect(SPEND_PREV_DAY_SQL).toContain(STOP_DAY_START_SQL);
    // Ключ суток задачи стопа пишет readLlmSpendWithDayKey — тем же выражением.
    const guard = read('lib/ai/anon-chat-guard.ts');
    const fn = guard.slice(guard.indexOf('export async function readLlmSpendWithDayKey'));
    expect(fn.slice(0, fn.indexOf('\n}\n'))).toContain(`to_char(${STOP_DAY_START_SQL}, 'YYYY-MM-DD')`);
  });
});

describe('спокойный день — одна строка, не молчание', () => {
  it('всё штатно: прогоны, траты двух суток из лимита, раннер вне лимита, стоп не срабатывал', () => {
    const { text: t, quiet } = buildKernelDigest(quietData(), NOW);
    expect(quiet).toBe(true);
    // Две строки: заявки туристов и одна строка о ядре.
    expect(t.split('\n')).toHaveLength(2);
    expect(t).toContain('всё штатно');
    expect(t).toContain('прогонов 142, агентов 31');
    expect(t).toContain('$1.24 из $5.00');
    expect(t).toContain('$0.03 из $5.00');
    expect(t).toContain('раннер вне лимита $0.80 и $0.00');
    expect(t).toContain('стоп не срабатывал');
  });

  it('раннер назван и при нуле', () => {
    const data = quietData();
    data.llm!.prev.runner = 0;
    expect(buildKernelDigest(data, NOW).text).toContain('раннер вне лимита $0.00 и $0.00');
  });

  it('одна выборка не прочиталась — день не спокойный, и это названо', () => {
    const { text: t, quiet } = buildKernelDigest(quietData({ kernel: null, read_failures: ['исполнено ядром'] }), NOW);
    expect(quiet).toBe(false);
    expect(t).toContain('Не прочитано: исполнено ядром');
    expect(t).toContain('Ядро: не прочитано');
    expect(t).not.toContain('всё штатно');
  });

  it('траты не прочитались — не спокойный день: нуля вместо суммы нет', () => {
    const { text: t, quiet } = buildKernelDigest(quietData({ llm: null, read_failures: ['траты LLM'] }), NOW);
    expect(quiet).toBe(false);
    expect(t).toContain('LLM: не прочитано');
    expect(t).not.toContain('$0.00');
  });
});

describe('стоп LLM', () => {
  it('закрывался в закрытых сутках, а запретов за 24 часа нет — день не спокойный: время и число агентов', () => {
    const data = quietData();
    data.llm!.prev = day({ spent: 5.02, runner: 0.8, stop_at: '2026-11-30T02:05:00.000Z', agents_denied: 3 });
    const { text: t, quiet } = buildKernelDigest(data, NOW);
    expect(quiet).toBe(false);
    expect(t).toContain('$5.02 из $5.00, стоп в 14:05 КМЧ, упёрлось агентов: 3');
    expect(t).toContain('Запрещено ядром: 0');
    // У текущих суток стопа нет — так и сказано.
    expect(t).toContain('$0.03 из $5.00, стоп не срабатывал');
  });

  it('закрылся в текущих сутках — тоже не спокойный день', () => {
    const data = quietData();
    data.llm!.today = day({ spent: 5.4, stop_at: '2026-11-30T21:07:00.000Z', agents_denied: 1 });
    const { text: t, quiet } = buildKernelDigest(data, NOW);
    expect(quiet).toBe(false);
    expect(t).toContain('стоп в 09:07 КМЧ, упёрлось агентов: 1');
  });

  it('сумма дошла до лимита, а записи стопа нет (ядро выключено) — «момент не записан»', () => {
    const data = quietData();
    data.llm!.prev = day({ spent: 5.5 });
    const { text: t, quiet } = buildKernelDigest(data, NOW);
    expect(quiet).toBe(false);
    expect(t).toContain('стоп по сумме закрыт, момент не записан');
  });

  it('вызовы без цены названы числом, раннер — у обоих суток', () => {
    const data = quietData({ stuck_effects: 1 });
    data.llm!.prev.unpriced = 3;
    data.llm!.today.unpriced = 1;
    const t = buildKernelDigest(data, NOW).text;
    expect(t).toContain('Вызовов без цены: 4.');
    expect(t).toContain('раннер вне лимита $0.80.');
    expect(t).toContain('раннер вне лимита $0.00.');
  });

  it('сумма дошла до лимита, а записи стопа не прочитались — «не прочитаны», а не «не записан»', () => {
    const data = quietData({ read_failures: ['стоп LLM'] });
    data.llm!.stops_read = false;
    data.llm!.prev = day({ spent: 5.5 });
    const t = buildKernelDigest(data, NOW).text;
    expect(t).toContain('стоп по сумме закрыт, записи стопа не прочитаны');
    expect(t).not.toContain('момент не записан');
  });

  it('записи стопа не прочитались — так и сказано, а не «не срабатывал»', () => {
    const data = quietData({ read_failures: ['стоп LLM'] });
    data.llm!.stops_read = false;
    const t = buildKernelDigest(data, NOW).text;
    expect(t).toContain('записи стопа не прочитаны');
    expect(t).not.toContain('стоп не срабатывал');
  });
});

describe('запреты ядра', () => {
  const group = (i: number, over: Partial<NonNullable<KernelDigestData['denied']>[number]> = {}) =>
    ({ capability: `cap.${i}`, agent_id: null, n: 1, reason: `причина ${i}`, ...over });

  it('запрет — не спокойный день; группа с агентом и без', () => {
    const { text: t, quiet } = buildKernelDigest(quietData({
      denied: [
        group(1, { capability: 'llm.budget_stop', agent_id: 'editor', reason: 'дневной бюджет LLM сайта исчерпан (потрачено $5.02 из $5.00)' }),
        group(2, { capability: 'tour.set_published', n: 3, reason: 'оператор не владеет туром' }),
      ],
    }), NOW);
    expect(quiet).toBe(false);
    expect(t).toContain('Запрещено ядром: 4');
    expect(t).toContain('• llm.budget_stop · агент editor — дневной бюджет LLM сайта исчерпан (потрачено $5.02 из $5.00)');
    expect(t).toContain('• tour.set_published — оператор не владеет туром (×3)');
  });

  it('телефон и почта в причине — плейсхолдерами, цифр номера в тексте нет', () => {
    const t = text({ denied: [group(1, { reason: 'клиент +7 914 123-45-67, почта ivan.petrov@example.com просил отменить' })] });
    expect(t).not.toMatch(/914|123-45-67|example\.com|ivan\.petrov/);
    expect(t).toContain('[email]');
    expect(t).toMatch(/клиент \[[^\]]+\]/);
  });

  it('разметка в причине, имени возможности и id агента экранирована', () => {
    const t = text({ denied: [group(1, { capability: 'cap<x>', agent_id: 'a&b', reason: 'поле <b>цена</b> & "скидка"' })] });
    expect(t).toContain('cap&lt;x&gt;');
    expect(t).toContain('агент a&amp;b');
    expect(t).toContain('поле &lt;b&gt;цена&lt;/b&gt; &amp; &quot;скидка&quot;');
    expect(t).not.toContain('<b>цена');
  });

  it('длинная причина обрезана до 140 знаков с многоточием', () => {
    const long = 'я'.repeat(300);
    expect(cleanDenyReason(long)).toBe(`${'я'.repeat(140)}…`);
  });

  it('семь групп — пять строк и «и ещё 2»', () => {
    const t = text({ denied: Array.from({ length: 7 }, (_, i) => group(i + 1)) });
    expect(t.split('\n').filter((l) => l.startsWith('• cap.'))).toHaveLength(5);
    expect(t).toContain('и ещё 2');
    expect(t).toContain('Запрещено ядром: 7');
  });

  it('причины нет — так и сказано', () => {
    expect(text({ denied: [group(1, { reason: null })] })).toContain('• cap.1 — причина не записана');
  });
});

describe('cleanDenyReason: что из причины не печатается', () => {
  it('проверка перед записью упала — остаётся префикс, текст исключения отсечён', () => {
    const cleaned = cleanDenyReason('pre_commit проверка не выполнена: duplicate key value violates unique constraint "x" DETAIL: Key (id)=(42)');
    expect(cleaned).toBe('pre_commit проверка не выполнена (подробности — Работа Volcano OS)');
    expect(cleaned).not.toMatch(/duplicate|DETAIL|42/);
  });

  it('префикс совпадает с шаблоном причины в политике ядра', () => {
    expect(read('lib/agents/kernel/policy.ts')).toContain(`reason: \`${PRECOMMIT_FAILED_PREFIX}: \${`);
  });

  it('id тура и UUID — как «#…»', () => {
    expect(cleanDenyReason('тур 123 принадлежит другому оператору')).toBe('тур #… принадлежит другому оператору');
    expect(cleanDenyReason('тур 123 не найден или удалён')).toBe('тур #… не найден или удалён');
    expect(cleanDenyReason('некорректный id тура: abc')).toBe('некорректный id тура: #…');
    expect(cleanDenyReason('ресурс 3f2c1a9e-5b7d-4c1a-9e2f-0a1b2c3d4e5f занят другой задачей')).toBe('ресурс #… занят другой задачей');
  });

  it('причина стопа: суммы остаются, хвост с часом границы отсечён', () => {
    const cleaned = cleanDenyReason(LLM_BUDGET_DENY_REASON(5.02, 5));
    expect(cleaned).toBe('дневной бюджет LLM сайта исчерпан (потрачено $5.02 из $5.00)');
    expect(cleaned).not.toMatch(/UTC|00:00|AI_DAILY_BUDGET_USD|действие, которое тратит ИИ/);
  });

  it('начало и разделитель хвоста совпадают с настоящей причиной стопа', () => {
    const reason = LLM_BUDGET_DENY_REASON(1, 2);
    expect(reason.startsWith(LLM_BUDGET_DENY_PREFIX)).toBe(true);
    expect(reason).toContain(LLM_BUDGET_DENY_TAIL);
    expect(read('lib/agents/kernel/llm-budget.ts')).toContain(`return \`${LLM_BUDGET_DENY_PREFIX} (`);
  });

  it('в сводку причина стопа попадает уже без часа', () => {
    const t = text({ denied: [{ capability: 'llm.budget_stop', agent_id: 'leads', n: 1, reason: LLM_BUDGET_DENY_REASON(5.02, 5) }] });
    expect(t).toContain('агент leads — дневной бюджет LLM сайта исчерпан (потрачено $5.02 из $5.00)');
    expect(t).not.toMatch(/UTC|00:00|AI_DAILY_BUDGET_USD/);
  });
});

describe('что сломалось', () => {
  it('крон — подписью и без числа серии; провалы ядра и зависшие эффекты', () => {
    const { text: t, quiet } = buildKernelDigest(quietData({
      failing: [{ label: 'Editor' }, { label: 'Lead Processing' }],
      failed_terminal: [{ capability: 'tour.set_published', n: 2 }, { capability: 'code.merge', n: 1 }],
      stuck_effects: 3,
    }), NOW);
    expect(quiet).toBe(false);
    expect(t).toContain('Сломалось:');
    expect(t).toContain(`• Editor: падает подряд (≥${FAILING_RUNS_THRESHOLD} прогонов)`);
    expect(t).toContain('• Lead Processing: падает подряд (≥2 прогонов)');
    expect(t).toContain('• ядро: failed_terminal 3 (tour.set_published 2, code.merge 1)');
    expect(t).toContain('• ядро: зависших эффектов 3');
  });

  it('каждое по отдельности делает день неспокойным', () => {
    expect(buildKernelDigest(quietData({ failing: [{ label: 'Editor' }] }), NOW).quiet).toBe(false);
    expect(buildKernelDigest(quietData({ failed_terminal: [{ capability: 'x', n: 1 }] }), NOW).quiet).toBe(false);
    expect(buildKernelDigest(quietData({ stuck_effects: 1 }), NOW).quiet).toBe(false);
  });

  it('ничего не сломано — блока «Сломалось» нет', () => {
    expect(text({ denied: [{ capability: 'c', agent_id: null, n: 1, reason: 'r' }] })).not.toContain('Сломалось');
  });

  it('много кронов — пять строк блока и остаток числом', () => {
    const t = text({ failing: Array.from({ length: 9 }, (_, i) => ({ label: `Крон ${i + 1}` })), stuck_effects: 1 });
    expect(t.split('\n').filter((l) => l.startsWith('• '))).toHaveLength(5);
    expect(t).toContain('и ещё кронов: 5');
    expect(t).toContain('• ядро: зависших эффектов 1');
  });
});

describe('длина и разметка', () => {
  it('сто групп запретов и сто кронов — не длиннее предела, теги закрыты', () => {
    const long = 'очень длинная причина отказа '.repeat(20);
    const t = text({
      denied: Array.from({ length: 100 }, (_, i) => ({ capability: `capability.${'x'.repeat(200)}.${i}`, agent_id: `agent-${'y'.repeat(200)}-${i}`, n: i + 1, reason: long })),
      failing: Array.from({ length: 100 }, (_, i) => ({ label: `Крон ${'z'.repeat(200)} ${i}` })),
      failed_terminal: Array.from({ length: 30 }, (_, i) => ({ capability: `cap.${i}`, n: 1 })),
      stuck_effects: 50,
    });
    expect(t.length).toBeLessThanOrEqual(WATCHDOG_MESSAGE_LIMIT);
    expect((t.match(/<b>/g) ?? []).length).toBe((t.match(/<\/b>/g) ?? []).length);
    expect((t.match(/<a /g) ?? []).length).toBe((t.match(/<\/a>/g) ?? []).length);
    // Кроме своих тегов, в тексте нет ни одного «<».
    expect(t.replace(/<\/?b>|<a href="[^"<>]*">|<\/a>/g, '')).not.toMatch(/[<>]/);
  });

  it('ссылка одна — на «Работу Volcano OS»', () => {
    const t = text({ stuck_effects: 1 });
    expect(t.match(/<a /g)).toHaveLength(1);
    expect(t).toContain('<a href="https://vedarai.ru/hub/admin/volcano">подробности — Работа Volcano OS</a>');
  });

  it('значений и имён секретов в тексте нет', () => {
    vi.stubEnv('TELEGRAM_BOT_TOKEN', '123456:секретный-токен-бота');
    vi.stubEnv('CRON_SECRET', 'секрет-крона-значение');
    vi.stubEnv('AI_DAILY_BUDGET_USD', '5');
    for (const t of [text(), text({ stuck_effects: 1, denied: [{ capability: 'c', agent_id: 'a', n: 1, reason: 'r' }] })]) {
      expect(t).not.toMatch(/секретный-токен-бота|секрет-крона-значение|TELEGRAM_BOT_TOKEN|CRON_SECRET/);
    }
  });

  it('числа для отметки прогона — без текста', () => {
    expect(kernelDigestCounts(quietData({
      denied: [{ capability: 'c', agent_id: null, n: 5, reason: 'r' }],
      failing: [{ label: 'a' }, { label: 'b' }], failed_terminal: [{ capability: 'c', n: 9 }], stuck_effects: 4,
      read_failures: ['агенты'],
    }))).toEqual({ denied_groups: 1, broken: 4, read_failures: 1, loop_broken: 0, loop_unknown: 0 });
    expect(kernelDigestCounts(quietData({
      loop: loopOf({ hand_days: { n: 14 }, hand_failed: { n: 2 }, gate: { code: 'github_timeout' } }),
    }))).toMatchObject({ loop_broken: 1, loop_unknown: 1 });
    // Петля не прочитана целиком — null, а не ноль разрывов.
    expect(kernelDigestCounts(quietData({ loop: null }))).toMatchObject({ loop_broken: null, loop_unknown: null });
  });
});

// ── Чтение: что уходит в базу и что из ответа берётся ──────────────────

describe('туристы — первой строкой (04.12)', () => {
  it('спокойный день: первая строка — заявки, вторая — ядро', () => {
    const { text: t, quiet } = buildKernelDigest(quietData(), NOW);
    expect(quiet).toBe(true);
    const lines = t.split('\n');
    expect(lines[0]).toBe(
      'Туристы: заявок за сутки 3, за 7 дней 12 (брони туров 5, заявки 6, жильё 1). '
      + 'Без ответа дольше 48 часов: 2 из 40 за 30 дней. '
      + 'Отказов продавцов за 7 дней: 4; после отказа заявку взяла другая компания: 1 из 3.',
    );
    expect(lines[1]).toMatch(/^Ядро за сутки: всё штатно/);
  });

  it('подробная сводка тоже начинается с заявок', () => {
    const lines = text({ stuck_effects: 1 }).split('\n');
    expect(lines[0]).toMatch(/^Туристы: заявок за сутки 3, за 7 дней 12 /);
    expect(lines[1]).toMatch(/^<b>Ядро за сутки<\/b>/);
  });

  it('заявок нет вовсе — нули названы, а «без ответа» не выдаётся за «все отвечены»', () => {
    const zero = { bookings: 0, leads: 0, stays: 0 };
    const t = text({ tourists: { day: zero, week: zero, unanswered: null, refusals: 0, replaced: { asked: 0, taken: 0 } } });
    expect(t.split('\n')[0]).toBe(
      'Туристы: заявок за сутки 0, за 7 дней 0. Заявок старше 48 часов за 30 дней нет. Отказов продавцов за 7 дней: 0.',
    );
    expect(t).not.toContain('Без ответа дольше');
  });

  it('других компаний не спрашивали — о замене ни слова, а не «0 из 0»', () => {
    const t = text({ tourists: { ...TOURISTS, replaced: { asked: 0, taken: 0 } } });
    expect(t.split('\n')[0]).toMatch(/Отказов продавцов за 7 дней: 4\.$/);
  });

  it('заявки не прочитаны — так и сказано первой строкой, день не спокойный', () => {
    const { text: t, quiet } = buildKernelDigest(quietData({ tourists: null, read_failures: ['туристы'] }), NOW);
    expect(quiet).toBe(false);
    expect(t.split('\n')[0]).toBe('Туристы: не прочитано');
    expect(t).toContain('Не прочитано: туристы');
  });
});

describe('петля самоулучшения в сводке (04.12)', () => {
  const HAND = { hand_days: { n: 14 }, hand_failed: { n: 2 } } as const;
  const GATE = { gate: { streak: 30, read: 30 } } as const;

  it('петля замкнута — в сводке о ней ни слова: спокойный день остаётся одной строкой', () => {
    const { text: t, quiet } = buildKernelDigest(quietData(), NOW);
    expect(quiet).toBe(true);
    expect(t.split('\n')).toHaveLength(2);
    expect(t).not.toContain('Петля');
  });

  it('спокойный день и разрыв — строка дня и следом строка «разорвана на шаге N: причина»', () => {
    const { text: t, quiet } = buildKernelDigest(quietData({ loop: loopOf(HAND) }), NOW);
    expect(quiet).toBe(true);
    const lines = t.split('\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toMatch(/^Туристы: /);
    expect(lines[1]).toMatch(/^Ядро за сутки: всё штатно/);
    expect(lines[2]).toBe('Петля самоулучшения разорвана на шаге 3 («Берёт рука»): у руки нет успешного запуска 14 дн., отказов за 7 дней: 2');
  });

  it('обе поломки 04.12 — сводка называет и руку, и проверку защищённых зон', () => {
    const t = text({ loop: loopOf({ ...HAND, ...GATE }) });
    expect(t).toContain('Петля самоулучшения разорвана на шагах 3, 4:');
    expect(t).toContain('• шаг 3 («Берёт рука»): у руки нет успешного запуска 14 дн.');
    expect(t).toContain('• шаг 4 («Правка под замком»): проверка защищённых зон не запускается: последних прогонов подряд — не меньше 30');
  });

  it('в подробной сводке строка петли стоит после «Сломалось» и перед тратами', () => {
    const t = text({ stuck_effects: 2, loop: loopOf(GATE) });
    const lines = t.split('\n');
    const at = (re: RegExp) => lines.findIndex((l) => re.test(l));
    expect(at(/^Петля самоулучшения разорвана на шаге 4 /)).toBeGreaterThan(at(/зависших эффектов 2/));
    expect(at(/^Петля самоулучшения разорвана на шаге 4 /)).toBeLessThan(at(/^LLM:/));
  });

  it('шаг не прочитан — строка с кодом отказа, а не молчание', () => {
    const t = text({ loop: loopOf({ gate: { code: 'github_http_403' } }) });
    expect(t).toContain('Петля самоулучшения: не прочитано — шаг 4 («Правка под замком»)');
    expect(t).toContain('github_http_403');
  });

  it('петля не прочитана целиком — день не спокойный, и это названо', () => {
    const { text: t, quiet } = buildKernelDigest(quietData({ loop: null, read_failures: ['петля самоулучшения'] }), NOW);
    expect(quiet).toBe(false);
    expect(t).toContain('Не прочитано: петля самоулучшения');
  });

  it('разметка в словах шага экранируется', () => {
    const loop = loopOf();
    loop.steps[3] = { ...loop.steps[3], state: 'broken', words: 'код <b>&</b>' };
    loop.broken = [4];
    const t = text({ loop });
    expect(t).toContain('код &lt;b&gt;&amp;&lt;/b&gt;');
    expect(t).not.toContain('<b>&</b>');
  });
});

describe('readKernelDigestData', () => {
  const failingAgent = CRON_REGISTRY.find((e) => e.agentId !== null)!;
  const SECRET_ERROR = 'connect ECONNREFUSED 10.0.0.7:5432 пароль=hunter2';

  /** База отвечает по виду запроса; имена строк — как у настоящих запросов. */
  function answers(over: Record<string, () => unknown[]> = {}) {
    const table: Array<[RegExp, () => unknown[]]> = [
      // Туристы: новые заявки и три запроса строк «Пульса». Шаблон «без ответа»
      // стоит раньше общего make_interval(days — тот ловил бы и его.
      [/AS bookings_day/, over.fresh ?? (() => [{ bookings_day: 1, bookings_week: 5, leads_day: 2, leads_week: 6, stays_day: 0, stays_week: 1 }])],
      [/AS bookings_unanswered/, over.unanswered ?? (() => [{
        bookings_total: 20, bookings_unanswered: 1, leads_total: 15, leads_unanswered: 1, stays_total: 5, stays_unanswered: 0,
      }])],
      [/FROM answer_notices/, over.refusals ?? (() => [{ reason: 'seats', n: 3 }, { reason: 'weather', n: 1 }])],
      [/FROM other_offer_asks/, over.replaced ?? (() => [{ asked: 3, taken: 1, told: 1 }])],
      [/make_interval\(days/, over.agents ?? (() => [
        { agent_id: 'scout-digest', runs: 2, ok: 2, partial: 0, failed: 0, measured_runs: 2, productive_runs: 2, items_processed: 40, items_created: 20, llm_calls: 3, cost_usd: 0.1, last_run: null, last_productive: null },
        { agent_id: 'kernel-digest', runs: 48, ok: 48, partial: 0, failed: 0, measured_runs: 48, productive_runs: 1, items_processed: 1, items_created: 1, llm_calls: 0, cost_usd: 0, last_run: null, last_productive: null },
        { agent_id: 'неизвестный-агент', runs: 1, ok: 0, partial: 1, failed: 0, measured_runs: 1, productive_runs: 1, items_processed: 5, items_created: 7, llm_calls: 0, cost_usd: 0, last_run: null, last_productive: null },
      ])],
      [/event_type = 'policy_denied'\s+AND e\.created_at/, over.denied ?? (() => [])],
      [/event_type = 'transition'/, over.transitions ?? (() => [])],
      [/state = 'awaiting_merge'/, () => [{ n: 2 }]],
      [/ROW_NUMBER\(\) OVER \(PARTITION BY agent_id/, over.history ?? (() => [])],
      [/FROM agent_effects/, over.effects ?? (() => [])],
      [/FROM llm_usage_log/, over.spend ?? (() => [{
        day_start: new Date(DAY_START_MSK), prev_spent: '1.24', today_spent: '0.03',
        prev_unpriced: 0, today_unpriced: 0, prev_runner: '0.8', today_runner: '0',
      }])],
      [/llm-budget-stop:/, over.stops ?? (() => [{ which: 'prev', stop_at: null, agents_denied: 0 }, { which: 'today', stop_at: null, agents_denied: 0 }])],
    ];
    poolQuery.mockImplementation(async (sql: string) => {
      const hit = table.find(([re]) => re.test(sql));
      if (!hit) throw new Error(`неожиданный запрос: ${sql.slice(0, 80)}`);
      const rows = hit[1]();
      return { rows, rowCount: rows.length };
    });
  }
  const sqls = () => poolQuery.mock.calls.map((c) => String(c[0]));

  it('агенты: итог без прогонов самой сводки, подпись из реестра, иначе id', async () => {
    answers();
    const data = await readKernelDigestData(NOW);
    expect(data.read_failures).toEqual([]);
    expect(data.agents).toMatchObject({ runs: 3, agents: 2, ok: 2, partial: 1, failed: 0, items_created: 27 });
    const scout = CRON_REGISTRY.find((e) => e.agentId === 'scout-digest')!;
    expect(data.agents!.top).toEqual([{ label: scout.label, items_created: 20 }, { label: 'неизвестный-агент', items_created: 7 }]);
    // Запрос прогонов агентов, а не запрос «без ответа» из строки туристов (у того тоже make_interval).
    expect(poolQuery.mock.calls.find((c) => /make_interval/.test(String(c[0])) && !/bookings_unanswered/.test(String(c[0])))![1]).toEqual([1]);
  });

  it('исполнено ядром и провалы считаются по событию перехода, а не по updated_at', async () => {
    answers({ transitions: () => [{ capability: 'tour.set_published', n: 3 }, { capability: 'llm.budget_stop', n: 1 }] });
    const data = await readKernelDigestData(NOW);
    // Задача стопа LLM — запись о запрете, а не дело: в «исполнено» не входит.
    expect(data.kernel).toEqual({ succeeded: 3, awaiting_merge: 2 });
    const transitions = poolQuery.mock.calls.filter((c) => /event_type = 'transition'/.test(String(c[0])));
    expect(transitions.map((c) => c[1])).toEqual([['succeeded'], ['failed_terminal']]);
    for (const [sql] of transitions) {
      expect(String(sql)).toMatch(/e\.to_state = \$1/);
      expect(String(sql)).toMatch(/e\.created_at >= NOW\(\) - INTERVAL '24 hours'/);
    }
    expect(sqls().join('\n')).not.toContain('updated_at');
  });

  it('запреты: принципал и id ресурса не читаются', async () => {
    answers({ denied: () => [{ capability: 'tour.set_published', agent_id: null, n: 2, reason: 'тур 77 принадлежит другому оператору' }] });
    const data = await readKernelDigestData(NOW);
    expect(data.denied).toEqual([{ capability: 'tour.set_published', agent_id: null, n: 2, reason: 'тур 77 принадлежит другому оператору' }]);
    const sql = sqls().find((s) => /policy_denied'\s+AND e\.created_at/.test(s))!;
    expect(sql).not.toMatch(/principal|resource_id|resource_type/);
    expect(buildKernelDigest(data, NOW).text).toContain('тур #… принадлежит другому оператору');
  });

  it('падающий крон — подписью; текст ошибки прогона не выбирается и в сводку не попадает', async () => {
    const at = (min: number) => new Date(NOW.getTime() - min * 60_000);
    answers({
      history: () => [
        { agent_id: failingAgent.agentId, status: 'failed', ended_at: at(10), error: SECRET_ERROR, error_msg: SECRET_ERROR },
        { agent_id: failingAgent.agentId, status: 'failed', ended_at: at(40), error: SECRET_ERROR, error_msg: SECRET_ERROR },
        { agent_id: failingAgent.agentId, status: 'success', ended_at: at(70), error: null, error_msg: null },
      ],
    });
    const data = await readKernelDigestData(NOW);
    expect(data.failing).toEqual([{ label: failingAgent.label }]);
    const t = buildKernelDigest(data, NOW).text;
    expect(t).toContain(`• ${failingAgent.label}: падает подряд (≥2 прогонов)`);
    expect(t).not.toMatch(/ECONNREFUSED|hunter2|10\.0\.0\.7/);
    expect(JSON.stringify(data)).not.toMatch(/ECONNREFUSED|hunter2/);
    const history = poolQuery.mock.calls.find((c) => /ROW_NUMBER\(\)/.test(String(c[0])))!;
    expect(String(history[0])).not.toMatch(/error_msg|\berror\b/);
    // Окно — на каждого агента своё, длиной в четыре порога, как у сторожа.
    expect(history[1]![1]).toBe(FAILING_RUNS_THRESHOLD * 4);
  });

  it('траты — тем же фильтром, что у стопа, раннер отдельно; лимит — из переменной', async () => {
    vi.stubEnv('AI_DAILY_BUDGET_USD', '7');
    answers();
    const data = await readKernelDigestData(NOW);
    expect(data.llm).toMatchObject({
      day_start: DAY_START_MSK, limit: 7, stops_read: true,
      prev: { spent: 1.24, runner: 0.8 }, today: { spent: 0.03, runner: 0 },
    });
    const sql = sqls().find((s) => /FROM llm_usage_log/.test(s))!;
    expect(sql).toContain("spent_where IS DISTINCT FROM 'runner'");
    expect(sql).toContain("spent_where = 'runner'");
    expect(sql).toContain(`${STOP_DAY_START_SQL} AS day_start`);
    expect(sql).toContain(SPEND_TODAY_SQL);
    expect(sql).toContain(SPEND_PREV_DAY_SQL);
    // Каждая сумма сайта стоит под фильтром стопа.
    expect(sql.match(/SUM\(estimated_cost_usd\) FILTER \(WHERE spent_where IS DISTINCT FROM 'runner'/g)).toHaveLength(2);
  });

  it('стоп: ключ суток — выражением базы; из задач с одним ключом берётся самая ранняя', async () => {
    answers({ stops: () => [
      { which: 'prev', stop_at: new Date('2026-11-30T02:05:00Z'), agents_denied: 3 },
      { which: 'today', stop_at: null, agents_denied: 0 },
    ] });
    const data = await readKernelDigestData(NOW);
    expect(data.llm!.prev).toMatchObject({ stop_at: '2026-11-30T02:05:00.000Z', agents_denied: 3 });
    expect(data.llm!.today).toMatchObject({ stop_at: null, agents_denied: 0 });
    const call = poolQuery.mock.calls.find((c) => /llm-budget-stop:/.test(String(c[0])))!;
    const sql = String(call[0]);
    expect(call[1]).toEqual(['llm.budget_stop']);
    expect(sql).toContain(`to_char(${STOP_DAY_START_SQL} - INTERVAL '1 day', 'YYYY-MM-DD')`);
    expect(sql).toContain(`to_char(${STOP_DAY_START_SQL}, 'YYYY-MM-DD')`);
    expect(sql).toMatch(/ORDER BY t\.created_at ASC\s+LIMIT 1/);
    expect(sql).toContain("e.details->>'scope' = 'agent'");
  });

  it('туристы: новые заявки своим запросом, «без ответа», отказы и замена — запросами и разбором «Пульса»', async () => {
    answers();
    const data = await readKernelDigestData(NOW);
    expect(data.read_failures).toEqual([]);
    expect(data.tourists).toEqual({
      day: { bookings: 1, leads: 2, stays: 0 },
      week: { bookings: 5, leads: 6, stays: 1 },
      unanswered: { open: 2, total: 40 },
      refusals: 4,
      replaced: { asked: 3, taken: 1 },
    });
    // Псевдолиды чата виджета — не заявки; удалённые брони — тоже.
    const fresh = sqls().find((s) => /AS bookings_day/.test(s))!;
    expect(fresh).toContain("source_data->>'type'");
    expect(fresh).toContain('ob.deleted_at IS NULL');
    // «Без ответа» — запрос «Пульса» с его параметрами: статусы сторожа, 30 дней, 48 часов.
    const call = poolQuery.mock.calls.find((c) => /AS bookings_unanswered/.test(String(c[0])))!;
    expect(call[1]?.slice(1)).toEqual([30, 48]);
  });

  it('заявок старше 48 часов нет — «нет данных», а не ноль неотвеченных', async () => {
    answers({ unanswered: () => [{ bookings_total: 0, bookings_unanswered: 0, leads_total: 0, leads_unanswered: 0, stays_total: 0, stays_unanswered: 0 }] });
    const data = await readKernelDigestData(NOW);
    expect(data.tourists?.unanswered).toBeNull();
  });

  it('запрос заявок упал или вернул не число — «туристы» в списке непрочитанного, остальное собрано', async () => {
    answers({ fresh: () => { throw Object.assign(new Error('relation does not exist'), { code: '42P01' }); } });
    let data = await readKernelDigestData(NOW);
    expect(data.tourists).toBeNull();
    expect(data.read_failures).toEqual(['туристы']);
    expect(data.agents).not.toBeNull();

    answers({ fresh: () => [{ bookings_day: '1', bookings_week: 5, leads_day: 2, leads_week: 6, stays_day: 0, stays_week: 1 }] });
    data = await readKernelDigestData(NOW);
    expect(data.tourists).toBeNull();
    expect(data.read_failures).toEqual(['туристы']);
  });

  it('петля читается на момент сводки и доходит до текста', async () => {
    answers();
    loopRead.mockResolvedValue(loopOf({ hand_days: { n: 14 }, hand_failed: { n: 2 } }));
    const data = await readKernelDigestData(NOW);
    expect(loopRead).toHaveBeenCalledWith(NOW.getTime());
    expect(data.loop?.broken).toEqual([3]);
    expect(data.read_failures).toEqual([]);
    expect(buildKernelDigest(data, NOW).text).toContain('Петля самоулучшения разорвана на шаге 3');
  });

  it('чтение петли упало — null и имя в списке, остальная сводка собрана', async () => {
    answers();
    loopRead.mockRejectedValue(new Error('сеть легла'));
    const data = await readKernelDigestData(NOW);
    expect(data.loop).toBeNull();
    expect(data.read_failures).toEqual(['петля самоулучшения']);
    expect(data.agents).not.toBeNull();
    expect(buildKernelDigest(data, NOW).text).toContain('Не прочитано: петля самоулучшения');
  });

  it('упавшая выборка — null и имя в списке, остальные прочитаны', async () => {
    answers({ denied: () => { throw Object.assign(new Error('relation does not exist'), { code: '42P01' }); } });
    const data = await readKernelDigestData(NOW);
    expect(data.denied).toBeNull();
    expect(data.read_failures).toEqual(['запреты ядра']);
    expect(data.agents).not.toBeNull();
    expect(data.llm).not.toBeNull();
    const { text: t, quiet } = buildKernelDigest(data, NOW);
    expect(quiet).toBe(false);
    expect(t).toContain('Запрещено ядром: не прочитано');
    expect(t).toContain('Не прочитано: запреты ядра');
  });

  it('траты не прочитались — записи стопа не спрашиваются, сумма не выдумывается', async () => {
    answers({ spend: () => { throw new Error('таймаут'); } });
    const data = await readKernelDigestData(NOW);
    expect(data.llm).toBeNull();
    expect(data.read_failures).toEqual(['траты LLM']);
    expect(sqls().some((s) => /llm-budget-stop:/.test(s))).toBe(false);
  });

  it('записи стопа не прочитались — траты остаются, о стопе сказано «не прочитаны»', async () => {
    answers({ stops: () => { throw new Error('таймаут'); } });
    const data = await readKernelDigestData(NOW);
    expect(data.llm).toMatchObject({ stops_read: false, prev: { spent: 1.24, stop_at: null } });
    expect(data.read_failures).toEqual(['стоп LLM']);
  });
});
