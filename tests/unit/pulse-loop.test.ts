// @vitest-environment node
/**
 * Петля самоулучшения: пять шагов и где она разорвана
 * (`lib/agents/pulse/pulse-loop.ts`, `pulse-loop-read.ts`; слово владельца
 * 04.12 «мне важно чтоб пульс показывал rsi»).
 *
 * Держится: у шага три исхода — жив, разорван, не прочитан, и третий не равен
 * первому; обе поломки 04.12 (рука молчит 14 дней, проверка защищённых зон не
 * запускается) называются разрывом; замкнутая петля строки не даёт; отказ
 * источника доходит до своего шага кодом, а не «всё хорошо».
 * База, GitHub и приговор по правке подменены — в сеть тест не ходит.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const poolQuery = vi.hoisted(() => vi.fn());
const github = vi.hoisted(() => vi.fn());
const edits = vi.hoisted(() => vi.fn());
vi.mock('@/lib/db-pool', () => ({ pool: { query: (sql: string, params?: unknown[]) => poolQuery(sql, params) } }));
vi.mock('@/lib/agents/pulse/pulse-github', () => ({ readPulseGitHub: (...a: unknown[]) => github(...a) }));
vi.mock('@/lib/agents/pulse/pulse-edits-read', () => ({ readPulseEdits: (...a: unknown[]) => edits(...a) }));
// Причина разрыва читает логи GitHub — здесь сети нет, причины нет.
vi.mock('@/lib/agents/pulse/pulse-loop-reason', async (orig) => ({ ...(await orig<object>()), readStepReason: async () => null }));

import {
  GATE_BROKEN_STREAK, HAND_FAILING_BROKEN_DAYS, HAND_IDLE_BROKEN_DAYS, LOOP_STEP_KEYS, SEES_BROKEN_DAYS,
  TRIAGE_BROKEN_DAYS, judgeLoop, loopDigestLines, type LoopInput,
} from '@/lib/agents/pulse/pulse-loop';
import { PULSE_LAST_SNAPSHOT_SQL, readPulseLoop, readPulseLoopFull } from '@/lib/agents/pulse/pulse-loop-read';
import { PULSE_AGENT_ID } from '@/lib/agents/pulse/pulse-memory';

/** 04.12 21:00 UTC = 05.12 09:00 по Камчатке. */
const NOW = Date.parse('2026-12-04T21:00:00Z');

/** Все пять шагов живы. */
function alive(over: Partial<LoopInput> = {}): LoopInput {
  return {
    today: '2026-12-05',
    last_snapshot: { date: '2026-12-05' },
    triage_days: { n: 0 },
    hand_days: { n: 0 },
    hand_failed: { n: 0 },
    gate: { streak: 0, read: 30 },
    edits: { claimed: 2 },
    ...over,
  };
}
const stateOf = (input: LoopInput, n: number) => judgeLoop(input).steps[n - 1].state;
const wordsOf = (input: LoopInput, n: number) => judgeLoop(input).steps[n - 1].words;

describe('пять шагов', () => {
  it('шагов пять, по порядку, с номерами с единицы', () => {
    const loop = judgeLoop(alive());
    expect(loop.steps.map((s) => s.n)).toEqual([1, 2, 3, 4, 5]);
    expect(loop.steps.map((s) => s.key)).toEqual([...LOOP_STEP_KEYS]);
    expect(loop.steps.map((s) => s.title)).toEqual(['Видит', 'Заводит дело', 'Берёт рука', 'Правка под замком', 'Приговор']);
  });

  it('все шаги живы — разрывов и непрочитанного нет, строк для сводки нет', () => {
    const loop = judgeLoop(alive());
    expect(loop.broken).toEqual([]);
    expect(loop.unknown).toEqual([]);
    expect(loopDigestLines(loop)).toEqual([]);
  });
});

describe('шаг 1 — «Видит»', () => {
  it('снимок за сегодня и за вчера — жив; позавчерашний — разрыв с числом дней', () => {
    expect(stateOf(alive({ last_snapshot: { date: '2026-12-04' } }), 1)).toBe('ok');
    const old = alive({ last_snapshot: { date: '2026-12-03' } });
    expect(SEES_BROKEN_DAYS).toBe(2);
    expect(stateOf(old, 1)).toBe('broken');
    expect(wordsOf(old, 1)).toBe('последний снимок «Пульса» — за 03.12, это 2 дн. назад');
  });

  it('снимков нет вовсе — разрыв; память не прочитана — «не прочитан» с кодом', () => {
    expect(stateOf(alive({ last_snapshot: { date: null } }), 1)).toBe('broken');
    const failed = alive({ last_snapshot: { code: '57014' } });
    expect(stateOf(failed, 1)).toBe('unknown');
    expect(wordsOf(failed, 1)).toContain('57014');
  });

  it('день не датой — «не прочитан», а не «жив»', () => {
    expect(stateOf(alive({ last_snapshot: { date: 'вчера' } }), 1)).toBe('unknown');
  });
});

describe('шаг 2 — «Заводит дело»', () => {
  it('ночь пропущена — разрыв; успех вчера — жив', () => {
    expect(stateOf(alive({ triage_days: { n: TRIAGE_BROKEN_DAYS - 1 } }), 2)).toBe('ok');
    expect(stateOf(alive({ triage_days: { n: TRIAGE_BROKEN_DAYS } }), 2)).toBe('broken');
  });

  it('успехов нет в истории — разрыв; GitHub не ответил — «не прочитан»', () => {
    expect(stateOf(alive({ triage_days: { code: 'no_success_in_history' } }), 2)).toBe('broken');
    expect(stateOf(alive({ triage_days: { code: 'github_timeout' } }), 2)).toBe('unknown');
  });
});

describe('шаг 3 — «Берёт рука»', () => {
  it('04.12: 14 дней без успеха и отказы за неделю — разрыв с обоими числами', () => {
    const input = alive({ hand_days: { n: 14 }, hand_failed: { n: 2 } });
    expect(stateOf(input, 3)).toBe('broken');
    expect(wordsOf(input, 3)).toBe('у руки нет успешного запуска 14 дн., отказов за 7 дней: 2');
  });

  it('упала и двое суток не поднялась — разрыв; двое суток без задач и без отказов — жива', () => {
    expect(stateOf(alive({ hand_days: { n: HAND_FAILING_BROKEN_DAYS }, hand_failed: { n: 1 } }), 3)).toBe('broken');
    expect(stateOf(alive({ hand_days: { n: HAND_FAILING_BROKEN_DAYS }, hand_failed: { n: 0 } }), 3)).toBe('ok');
    expect(stateOf(alive({ hand_days: { n: HAND_FAILING_BROKEN_DAYS - 1 }, hand_failed: { n: 5 } }), 3)).toBe('ok');
  });

  it('неделя без успеха — разрыв и без отказов', () => {
    expect(stateOf(alive({ hand_days: { n: HAND_IDLE_BROKEN_DAYS - 1 }, hand_failed: { n: 0 } }), 3)).toBe('ok');
    expect(stateOf(alive({ hand_days: { n: HAND_IDLE_BROKEN_DAYS }, hand_failed: { n: 0 } }), 3)).toBe('broken');
  });

  it('отказы не прочитаны: неделя без успеха — всё равно разрыв, двое суток — «не прочитан»', () => {
    const failed = { code: 'page_full' };
    expect(stateOf(alive({ hand_days: { n: 9 }, hand_failed: failed }), 3)).toBe('broken');
    const unsure = alive({ hand_days: { n: 3 }, hand_failed: failed });
    expect(stateOf(unsure, 3)).toBe('unknown');
    expect(wordsOf(unsure, 3)).toContain('page_full');
    expect(stateOf(alive({ hand_days: { n: 1 }, hand_failed: failed }), 3)).toBe('ok');
  });

  it('успехов нет в истории — разрыв; запуски не прочитаны — «не прочитан»', () => {
    expect(stateOf(alive({ hand_days: { code: 'no_success_in_history' } }), 3)).toBe('broken');
    expect(stateOf(alive({ hand_days: { code: 'github_http_403' } }), 3)).toBe('unknown');
  });

  it('последние успехи пустые — «не прочитан» словами, а не «жив» (25.12)', () => {
    const empty = alive({ hand_days: { code: 'hand_runs_empty' } });
    expect(stateOf(empty, 3)).toBe('unknown');
    expect(wordsOf(empty, 3)).toContain('агент не начинал работу');
    expect(wordsOf(empty, 3)).not.toContain('hand_runs_empty');
  });
});

describe('шаг 4 — «Правка под замком»', () => {
  it('04.12: все 30 прочитанных прогонов не запустились — разрыв, «не меньше 30»', () => {
    const input = alive({ gate: { streak: 30, read: 30 } });
    expect(stateOf(input, 4)).toBe('broken');
    expect(wordsOf(input, 4)).toBe('проверка защищённых зон не запускается: последних прогонов подряд — не меньше 30');
  });

  it('один и два незапустившихся — ещё не разрыв; три — разрыв с точным числом', () => {
    expect(stateOf(alive({ gate: { streak: GATE_BROKEN_STREAK - 1, read: 30 } }), 4)).toBe('ok');
    const three = alive({ gate: { streak: GATE_BROKEN_STREAK, read: 30 } });
    expect(stateOf(three, 4)).toBe('broken');
    expect(wordsOf(three, 4)).toContain('подряд — 3');
  });

  it('прогоны не прочитаны — «не прочитан» с кодом', () => {
    const input = alive({ gate: { code: 'no_runs' } });
    expect(stateOf(input, 4)).toBe('unknown');
    expect(wordsOf(input, 4)).toContain('no_runs');
  });
});

describe('шаг 5 — «Приговор»', () => {
  it('список правок прочитан — жив, и пустой тоже; не прочитан — «не прочитан» с кодом', () => {
    expect(stateOf(alive({ edits: { claimed: 0 } }), 5)).toBe('ok');
    const failed = alive({ edits: { code: 'github_http_403' } });
    expect(stateOf(failed, 5)).toBe('unknown');
    expect(wordsOf(failed, 5)).toContain('github_http_403');
  });
});

describe('строки для сводки', () => {
  it('один разрыв — одна строка «разорвана на шаге N» с названием шага и причиной', () => {
    const lines = loopDigestLines(judgeLoop(alive({ hand_days: { n: 14 }, hand_failed: { n: 2 } })));
    expect(lines).toEqual([
      'Петля самоулучшения разорвана на шаге 3 («Берёт рука»): у руки нет успешного запуска 14 дн., отказов за 7 дней: 2',
    ]);
  });

  it('обе поломки 04.12 разом — названы оба шага, каждый своей строкой', () => {
    const loop = judgeLoop(alive({ hand_days: { n: 14 }, hand_failed: { n: 2 }, gate: { streak: 30, read: 30 } }));
    expect(loop.broken).toEqual([3, 4]);
    expect(loopDigestLines(loop)).toEqual([
      'Петля самоулучшения разорвана на шагах 3, 4:',
      '• шаг 3 («Берёт рука»): у руки нет успешного запуска 14 дн., отказов за 7 дней: 2',
      '• шаг 4 («Правка под замком»): проверка защищённых зон не запускается: последних прогонов подряд — не меньше 30',
    ]);
  });

  it('разрывов нет, шаг не прочитан — строка называет шаг и код, а не молчит', () => {
    const lines = loopDigestLines(judgeLoop(alive({ gate: { code: 'github_timeout' } })));
    expect(lines).toEqual([
      'Петля самоулучшения: не прочитано — шаг 4 («Правка под замком»): прогоны проверки защищённых зон не прочитаны (github_timeout)',
    ]);
  });

  it('разрыв и непрочитанный шаг — обе строки', () => {
    const lines = loopDigestLines(judgeLoop(alive({ triage_days: { n: 4 }, edits: { code: 'switched_off' } })));
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^Петля самоулучшения разорвана на шаге 2 /);
    expect(lines[1]).toMatch(/^Петля: не прочитано — шаг 5 .*switched_off/);
    // «Не прочитано:» с заглавной — строка сводки о выборках базы; у петли начало своё.
    expect(lines.join('\n')).not.toContain('Не прочитано');
  });
});

describe('чтение петли', () => {
  const liveGithub = (over: Record<string, unknown> = {}) => ({
    hands: { code: 'не нужен' }, owner_github: { code: 'не нужен' },
    loop: { hand_days: { n: 0 }, hand_failed: { n: 0 }, triage_days: { n: 0 }, gate: { streak: 0, read: 30 }, ...over },
  });

  beforeEach(() => {
    poolQuery.mockReset().mockResolvedValue({ rows: [{ last_date: '2026-12-05' }], rowCount: 1 });
    github.mockReset().mockResolvedValue(liveGithub());
    edits.mockReset().mockResolvedValue({ state: 'read', measured_at: 'x', edits: [{}, {}], tally: {} });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  it('все источники живы — петля замкнута; база спрошена одним запросом о снимках «Пульса»', async () => {
    const loop = await readPulseLoop(NOW);
    expect(loop.broken).toEqual([]);
    expect(loop.unknown).toEqual([]);
    expect(poolQuery).toHaveBeenCalledTimes(1);
    expect(poolQuery).toHaveBeenCalledWith(PULSE_LAST_SNAPSHOT_SQL, [PULSE_AGENT_ID]);
    expect(github).toHaveBeenCalledWith(NOW);
    expect(loop.steps[4].words).toContain('правок с заявкой: 2');
  });

  it('числа GitHub доходят до своих шагов: рука — до третьего, проверка зон — до четвёртого', async () => {
    github.mockResolvedValue(liveGithub({ hand_days: { n: 14 }, hand_failed: { n: 2 }, gate: { streak: 30, read: 30 } }));
    expect((await readPulseLoop(NOW)).broken).toEqual([3, 4]);
    github.mockResolvedValue(liveGithub({ triage_days: { n: 5 } }));
    expect((await readPulseLoop(NOW)).broken).toEqual([2]);
  });

  it('база упала — первый шаг «не прочитан» с SQLSTATE, остальные целы', async () => {
    poolQuery.mockRejectedValue(Object.assign(new Error('canceling statement'), { code: '57014' }));
    const loop = await readPulseLoop(NOW);
    expect(loop.unknown).toEqual([1]);
    expect(loop.steps[0].words).toContain('57014');
    expect(loop.broken).toEqual([]);
  });

  it('снимков нет — разрыв на первом шаге; ответ не той формы — «не прочитан»', async () => {
    poolQuery.mockResolvedValue({ rows: [{ last_date: null }], rowCount: 1 });
    expect((await readPulseLoop(NOW)).broken).toEqual([1]);
    poolQuery.mockResolvedValue({ rows: [], rowCount: 0 });
    expect((await readPulseLoop(NOW)).unknown).toEqual([1]);
    poolQuery.mockResolvedValue({ rows: [{ last_date: 20261205 }], rowCount: 1 });
    expect((await readPulseLoop(NOW)).unknown).toEqual([1]);
  });

  it('приговор по правкам не прочитан — пятый шаг «не прочитан» с его кодом', async () => {
    edits.mockResolvedValue({ state: 'failed', code: 'github_http_403' });
    const loop = await readPulseLoop(NOW);
    expect(loop.unknown).toEqual([5]);
    expect(loop.steps[4].words).toContain('github_http_403');
  });

  it('счёт правок: приговоры у всех авторов и отдельно у руки, за окно приговора; момент замера — «сейчас»', async () => {
    const better = { outcome: 'better', reason: 'down', events: null };
    edits.mockResolvedValue({ state: 'read', measured_at: 'x', tally: {}, edits: [
      { pr: 10, by_hand: true, verdict: better },
      { pr: 11, by_hand: true, verdict: null },
      { pr: 12, by_hand: false, verdict: better },
    ] });
    const read = await readPulseLoopFull(NOW);
    expect(read.self).toEqual({
      window_days: 60, claimed: 3, judged: 2, better: 2, pending: 0,
      hand: { claimed: 2, judged: 1, better: 1, pending: 0 },
    });
    expect(read.measured_at).toBe('2026-12-04T21:00:00.000Z');
    expect(read.loop.steps).toHaveLength(5);
  });

  it('приговор по правкам не прочитан — у счёта код, а не ноль правок', async () => {
    edits.mockResolvedValue({ state: 'failed', code: 'page_full' });
    const read = await readPulseLoopFull(NOW);
    expect(read.self).toEqual({ code: 'page_full' });
    expect(read.loop.unknown).toEqual([5]);
  });

  it('сегодня — по Камчатке: в 21:00 UTC 04.12 снимок за 04.12 вчерашний, а не сегодняшний', async () => {
    poolQuery.mockResolvedValue({ rows: [{ last_date: '2026-12-03' }], rowCount: 1 });
    // По UTC прошли бы сутки (жив), по Камчатке — двое (разрыв).
    expect((await readPulseLoop(NOW)).broken).toEqual([1]);
  });
});
