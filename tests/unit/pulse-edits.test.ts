/**
 * Приговор по правке (план самоулучшения, этап 5): заявка из описания PR, две
 * стороны из снимков памяти «Пульса» и тот же приговор четырёх исходов.
 * Судится поведение: вызов на граничных датах и на ответе поиска GitHub.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

// Сеть и база подменены: склейку судит вызов, запросы — проверка на настоящей базе.
const gh = vi.hoisted(() => ({ reply: null as null | (() => Promise<unknown>), calls: [] as string[] }));
vi.mock('@/lib/agents/evo/github-fetch', () => ({
  githubFetch: async (url: string) => { gh.calls.push(url); return gh.reply!(); },
}));
const db = vi.hoisted(() => ({
  queries: [] as Array<{ sql: string; params?: unknown[] }>,
  released: [] as unknown[],
  rows: [] as unknown[],
  fail: null as null | { code: string },
}));
vi.mock('@/lib/db-pool', () => ({
  pool: {
    connect: async () => ({
      query: async (sql: string, params?: unknown[]) => {
        db.queries.push({ sql, params });
        if (db.fail && sql.includes('agent_run_history')) throw Object.assign(new Error('отказ'), db.fail);
        return { rows: sql.includes('agent_run_history') ? db.rows : [] };
      },
      release: (err?: unknown) => { db.released.push(err); },
    }),
  },
}));
import {
  addDays,
  judgeEdits,
  parsePulseClaim,
  snapshotDaysFor,
  type ClaimedPr,
} from '@/lib/agents/pulse/pulse-edits';
import {
  PULSE_EDIT_SNAPSHOTS_SQL,
  HAND_LOGIN,
  claimedFromList,
  editsListUrl,
  fetchPulseEdits,
  readPulseEdits,
  resetPulseEditsCache,
} from '@/lib/agents/pulse/pulse-edits-read';

const MERGED = '2026-12-04';
const snap = (date: string, signals: Record<string, { primary: number; guard: number | null } | { code: string }>) =>
  ({ v: 1, pulse_date: date, measured_at: `${date}T00:30:00.000Z`, signals });
const snaps = (...list: ReturnType<typeof snap>[]) => new Map<string, unknown>(list.map((s) => [s.pulse_date, s]));
const pr = (keys: string[], unknown: string[] = [], number = 4100, merged_date = MERGED): ClaimedPr =>
  ({ number, merged_date, keys: keys as ClaimedPr['keys'], unknown });
const one = (p: ClaimedPr, s: Map<string, unknown>, today: string) => judgeEdits([p], s, today).edits[0]!;

describe('заявка правки в описании PR', () => {
  it('строка «Пульс: ключ» читается — простая, списком, жирным, с кавычками кода', () => {
    expect(parsePulseClaim('## Что изменено\n\nПульс: kuzmich\n')).toEqual({ keys: ['kuzmich'], unknown: [] });
    expect(parsePulseClaim('- Пульс: tour_seasons, kuzmich').keys).toEqual(['tour_seasons', 'kuzmich']);
    expect(parsePulseClaim('**Пульс:** `client_errors`').keys).toEqual(['client_errors']);
    expect(parsePulseClaim('**Пульс**: seat_requests').keys).toEqual(['seat_requests']);
  });

  it('проза после двоеточия — не заявка; слово в середине строки — тоже', () => {
    expect(parsePulseClaim('Пульс: рука и ночной разбор, очередь владельца')).toEqual({ keys: [], unknown: [] });
    expect(parsePulseClaim('Пульс: kuzmich — отказы упали')).toEqual({ keys: [], unknown: [] });
    expect(parsePulseClaim('Это чинит Пульс: kuzmich')).toEqual({ keys: [], unknown: [] });
    expect(parsePulseClaim('')).toEqual({ keys: [], unknown: [] });
  });

  it('ключ, которого в «Пульсе» нет, не пропадает, а называется; унаследованное имя — не ключ', () => {
    expect(parsePulseClaim('Пульс: kuzmic, kuzmich')).toEqual({ keys: ['kuzmich'], unknown: ['kuzmic'] });
    expect(parsePulseClaim('Пульс: constructor').keys).toEqual([]);
    // Повтор ключа в двух строках — одна заявка.
    expect(parsePulseClaim('Пульс: kuzmich\nПульс: kuzmich').keys).toEqual(['kuzmich']);
  });
});

describe('две стороны правки', () => {
  const before = snap(MERGED, { tour_seasons: { primary: 16, guard: 77 }, kuzmich: { primary: 10, guard: 100 } });
  const due = addDays(MERGED, 8);

  it('перепись: число упало, пара не просела — «лучше»; стороны названы датами снимков', () => {
    const e = one(pr(['tour_seasons']), snaps(before, snap(due, { tour_seasons: { primary: 4, guard: 77 } })), due);
    expect(e.verdict).toMatchObject({ outcome: 'better', reason: 'down' });
    expect(e.before).toEqual({ date: MERGED, primary: 16, guard: 77 });
    expect(e.after).toEqual({ date: due, primary: 4, guard: 77 });
  });

  it('пара просела (туров на витрине стало меньше) — «не лучше», хотя число упало', () => {
    const e = one(pr(['tour_seasons']), snaps(before, snap(due, { tour_seasons: { primary: 4, guard: 20 } })), due);
    expect(e.verdict).toMatchObject({ outcome: 'not_better', reason: 'guard_worse' });
  });

  it('события: падение больше случая — «лучше»; в пределах случая — «судить рано»', () => {
    const big = one(pr(['kuzmich']), snaps(before, snap(due, { kuzmich: { primary: 1, guard: 100 } })), due);
    expect(big.verdict).toMatchObject({ outcome: 'better', reason: 'down_not_chance' });
    const small = one(pr(['kuzmich']), snaps(before, snap(due, { kuzmich: { primary: 8, guard: 100 } })), due);
    expect(small.verdict).toMatchObject({ outcome: 'too_early', reason: 'within_chance' });
  });

  it('день «после» ещё впереди — «судить рано» с датой замера, а не «лучше»', () => {
    const e = one(pr(['tour_seasons']), snaps(before), addDays(MERGED, 3));
    expect(e.verdict).toEqual({ outcome: 'too_early', reason: 'after_pending', events: null });
    expect(e.after_due).toBe(due);
    expect(e.words).toBe('замер после — 12.12');
    // В день «после», пока снимок не записан, и два дня запаса — всё ещё ждём.
    expect(one(pr(['tour_seasons']), snaps(before), due).verdict?.reason).toBe('after_pending');
    expect(one(pr(['tour_seasons']), snaps(before), addDays(due, 2)).verdict?.reason).toBe('after_pending');
  });

  it('снимка «после» нет и запас вышел — «не смог проверить», не «рано»', () => {
    const e = one(pr(['tour_seasons']), snaps(before), addDays(due, 3));
    expect(e.verdict).toMatchObject({ outcome: 'cannot_check', reason: 'no_snapshot' });
  });

  it('снимка «до» нет вовсе — «не смог проверить» сразу, не дожидаясь дня «после»', () => {
    const e = one(pr(['tour_seasons']), snaps(), addDays(MERGED, 1));
    expect(e.verdict).toMatchObject({ outcome: 'cannot_check', reason: 'no_snapshot' });
    expect(e.before).toBeNull();
  });

  it('нет снимка за свой день — сторона берёт ближайший в запасе: «до» — раньше, «после» — позже', () => {
    const e = one(
      pr(['tour_seasons']),
      snaps(
        snap(addDays(MERGED, -2), { tour_seasons: { primary: 16, guard: 77 } }),
        snap(addDays(due, 2), { tour_seasons: { primary: 9, guard: 80 } }),
      ),
      addDays(due, 2),
    );
    expect(e.before?.date).toBe(addDays(MERGED, -2));
    expect(e.after?.date).toBe(addDays(due, 2));
    expect(e.verdict?.outcome).toBe('better');
    // Снимок за три дня до влития — уже не «до» этой правки.
    const far = one(pr(['tour_seasons']), snaps(snap(addDays(MERGED, -3), { tour_seasons: { primary: 16, guard: 77 } })), due);
    expect(far.verdict).toMatchObject({ outcome: 'cannot_check', reason: 'no_snapshot' });
  });

  it('источник строки в день «до» не прочитался — «не смог проверить» с причиной «тогда»', () => {
    const e = one(pr(['tour_seasons']), snaps(snap(MERGED, { tour_seasons: { code: '57014' } })), addDays(MERGED, 1));
    expect(e.verdict).toMatchObject({ outcome: 'cannot_check', reason: 'then_unread' });
  });

  it('строка без приговора и ненайденный ключ: приговора нет, причина названа, в счёт не идут', () => {
    const r = judgeEdits([pr(['hands', 'tour_seasons'], ['kuzmic'])], snaps(before), addDays(MERGED, 1));
    const by = new Map(r.edits.map((e) => [e.key, e]));
    expect(by.get('hands')).toMatchObject({ known: true, verdict: null });
    expect(by.get('hands')?.words).toContain('без приговора');
    expect(by.get('kuzmic')).toMatchObject({ known: false, verdict: null });
    expect(by.get('kuzmic')?.words).toContain('не найдена');
    expect(r.tally).toEqual({ better: 0, not_better: 0, too_early: 1, cannot_check: 0 });
  });

  it('счёт по исходам и порядок: свежие влития первыми', () => {
    const r = judgeEdits(
      [
        pr(['tour_seasons'], [], 4001, MERGED),
        pr(['tour_seasons'], [], 4200, addDays(MERGED, 5)),
      ],
      snaps(before, snap(due, { tour_seasons: { primary: 4, guard: 77 } }), snap(addDays(MERGED, 5), { tour_seasons: { primary: 6, guard: 77 } })),
      due,
    );
    expect(r.edits.map((e) => e.pr)).toEqual([4200, 4001]);
    expect(r.tally).toEqual({ better: 1, not_better: 0, too_early: 1, cannot_check: 0 });
  });

  it('дни снимков для чтения: три «до» и три «после» на каждый PR', () => {
    expect(snapshotDaysFor([pr(['kuzmich'])])).toEqual([
      '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-12', '2026-12-13', '2026-12-14',
    ]);
  });
});

describe('ответ списка закрытых PR', () => {
  const SINCE = Date.parse('2026-10-13T02:00:00Z');
  const item = (number: number, merged_at: string | null, body: string | null, updated_at = '2026-12-04T00:00:00Z') =>
    ({ number, body, merged_at, updated_at });

  it('PR с заявкой остаётся, со словом в прозе и подсказкой шаблона — нет; день влития — по Камчатке', () => {
    const out = claimedFromList([
      item(4100, '2026-12-03T13:00:00Z', 'Текст\n\nПульс: kuzmich\n'),
      item(4101, '2026-12-03T10:00:00Z', 'Пульс Ведара показывает числа'),
      item(4102, '2026-12-03T10:00:00Z', '## Пульс (необязательно)\n\nПульс: <ключ>\n'),
      item(4103, '2026-12-03T10:00:00Z', null),
    ], SINCE);
    // 13:00 UTC 03.12 — это 01:00 04.12 на Камчатке.
    expect(out.claimed).toEqual([{ number: 4100, merged_date: '2026-12-04', keys: ['kuzmich'], unknown: [], by_hand: false }]);
    expect(out).toMatchObject({ beforeWindow: false, size: 4 });
  });

  it('невлитий закрытый PR и влитый раньше окна не в счёт; запись старше окна по обновлению — конец окна', () => {
    const out = claimedFromList([
      item(1, null, 'Пульс: kuzmich'),
      item(2, '2026-10-01T00:00:00Z', 'Пульс: kuzmich', '2026-12-01T00:00:00Z'),
      item(3, '2026-10-01T00:00:00Z', 'Пульс: kuzmich', '2026-10-02T00:00:00Z'),
    ], SINCE);
    expect(out.claimed).toEqual([]);
    expect(out.beforeWindow).toBe(true);
  });

  it('правку руки узнаём по логину автора PR; человек, сессия и запись без автора — не рука', () => {
    const by = (user: unknown) => claimedFromList([
      { ...item(4100, '2026-12-03T13:00:00Z', 'Пульс: kuzmich'), user },
    ], SINCE).claimed[0].by_hand;
    expect(HAND_LOGIN).toBe('claude[bot]');
    expect(by({ login: 'claude[bot]', type: 'Bot' })).toBe(true);
    expect(by({ login: 'github-actions[bot]', type: 'Bot' })).toBe(false);
    expect(by({ login: 'someone', type: 'User' })).toBe(false);
    expect(by(null)).toBe(false);
    expect(by(undefined)).toBe(false);
    expect(by('claude[bot]')).toBe(false);
  });

  it('признак «писала рука» доходит до каждой строки приговора, логин — нет', () => {
    const claimed = claimedFromList([
      { ...item(4100, '2026-12-03T13:00:00Z', 'Пульс: kuzmich, net_takogo'), user: { login: 'claude[bot]' } },
    ], SINCE).claimed;
    const { edits } = judgeEdits(claimed, new Map(), '2026-12-05');
    expect(edits.map((e) => e.by_hand)).toEqual([true, true]);
    expect(JSON.stringify(edits)).not.toContain('claude[bot]');
    // Без признака у заявки (старый вызов) — не рука, а не «неизвестно как рука».
    const plain = judgeEdits([{ number: 1, merged_date: '2026-12-04', keys: ['kuzmich'], unknown: [] } as never], new Map(), '2026-12-05');
    expect(plain.edits[0].by_hand).toBe(false);
  });

  it('битая запись — отказ с кодом, а не пропуск', () => {
    const codeOf = (fn: () => unknown) => { try { fn(); return null; } catch (e) { return (e as { code?: string }).code; } };
    expect(codeOf(() => claimedFromList({ items: [] }, SINCE))).toBe('github_bad_json');
    expect(codeOf(() => claimedFromList([{ number: 1, merged_at: null }], SINCE))).toBe('github_bad_json');
    expect(codeOf(() => claimedFromList([item(1, 'не дата', 'Пульс: kuzmich')], SINCE))).toBe('github_bad_json');
  });

  it('запрос читает закрытые PR этого репозитория от недавно обновлённых, по страницам', () => {
    const u = new URL(editsListUrl(2));
    expect(u.pathname).toBe('/repos/tourhabk-ui/pos/pulls');
    expect(u.searchParams.get('state')).toBe('closed');
    expect(u.searchParams.get('sort')).toBe('updated');
    expect(u.searchParams.get('direction')).toBe('desc');
    expect(u.searchParams.get('page')).toBe('2');
    expect(u.searchParams.get('per_page')).toBe('100');
  });
});

describe('шаблон PR', () => {
  it('подсказка о заявке есть, но сама заявкой не считается: «Пульс: <ключ>»', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const template = readFileSync(join(process.cwd(), '.github/pull_request_template.md'), 'utf-8');
    expect(template).toMatch(/^Пульс: <ключ>$/m);
    for (const key of ['kuzmich', 'client_errors', 'park_status', 'tour_seasons', 'fruitless_agents', 'requests_unanswered', 'seat_requests']) {
      expect(template).toContain(key);
    }
    expect(parsePulseClaim(template)).toEqual({ keys: [], unknown: [] });
    // Автор подставил ключ — заявка читается.
    expect(parsePulseClaim(template.replace('Пульс: <ключ>', 'Пульс: tour_seasons')).keys).toEqual(['tour_seasons']);
  });

  it('рука получает то же правило в задании', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const hand = readFileSync(join(process.cwd(), '.github/workflows/claude.yml'), 'utf-8');
    expect(hand).toContain('отдельной строкой «Пульс: <ключ>»');
    expect(hand).toContain('requests_unanswered, seat_requests');
  });
});

describe('чтение целиком: GitHub, затем память', () => {
  const NOW = Date.parse('2026-12-12T02:00:00Z'); // 12.12 14:00 по Камчатке
  const SECRET_TEXT = 'текст-описания-который-не-должен-уйти';
  const okList = (items: unknown[]) => async () =>
    ({ ok: true, status: 200, json: async () => items });
  const claimedItem = { number: 4100, body: `${SECRET_TEXT}\n\nПульс: tour_seasons\n`, merged_at: '2026-12-03T13:00:00Z', updated_at: '2026-12-03T13:00:00Z' };

  beforeEach(() => {
    gh.calls.length = 0;
    db.queries.length = 0;
    db.released.length = 0;
    db.rows = [];
    db.fail = null;
    delete process.env.VEDAR_PULSE_GITHUB;
    resetPulseEditsCache();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  it('заявка есть: один запрос списка, снимки одной транзакцией только для чтения, приговор; описание PR наружу не идёт', async () => {
    gh.reply = okList([claimedItem]);
    db.rows = [
      { pulse_date: '2026-12-04', snapshot: snap('2026-12-04', { tour_seasons: { primary: 16, guard: 77 } }) },
      { pulse_date: '2026-12-12', snapshot: snap('2026-12-12', { tour_seasons: { primary: 4, guard: 77 } }) },
    ];
    const r = await fetchPulseEdits(NOW);
    expect(r).toMatchObject({ state: 'read', tally: { better: 1 } });
    expect(JSON.stringify(r)).not.toContain(SECRET_TEXT);
    expect(gh.calls).toHaveLength(1);
    expect(new URL(gh.calls[0]!).pathname).toBe('/repos/tourhabk-ui/pos/pulls');
    expect(db.queries.map((q) => q.sql.trim().split(/\s+/).slice(0, 3).join(' '))).toEqual([
      'BEGIN READ ONLY', 'SET LOCAL statement_timeout', 'SELECT h.metadata->>\'pulse_date\' AS', 'COMMIT',
    ]);
    const read = db.queries.find((q) => q.sql === PULSE_EDIT_SNAPSHOTS_SQL)!;
    expect(read.params).toEqual(['vedar-pulse', ['2026-12-02', '2026-12-03', '2026-12-04', '2026-12-12', '2026-12-13', '2026-12-14']]);
    expect(db.released).toEqual([undefined]);
  });

  it('заявок нет — база не читается вовсе, список пуст, и это не отказ', async () => {
    gh.reply = okList([{ number: 1, body: 'Пульс Ведара — блок', merged_at: '2026-12-03T13:00:00Z', updated_at: '2026-12-03T13:00:00Z' }]);
    expect(await fetchPulseEdits(NOW)).toMatchObject({ state: 'read', edits: [] });
    expect(db.queries).toEqual([]);
  });

  it('отказы GitHub — своими кодами, база не читается', async () => {
    gh.reply = async () => ({ ok: false, status: 403, json: async () => ({}) });
    expect(await fetchPulseEdits(NOW)).toEqual({ state: 'failed', code: 'github_http_403' });
    gh.reply = async () => { throw Object.assign(new Error('t'), { name: 'TimeoutError' }); };
    expect(await fetchPulseEdits(NOW)).toEqual({ state: 'failed', code: 'github_timeout' });
    gh.reply = async () => { throw new TypeError('fetch failed'); };
    expect(await fetchPulseEdits(NOW)).toEqual({ state: 'failed', code: 'github_network' });
    gh.reply = async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError('x'); } });
    expect(await fetchPulseEdits(NOW)).toEqual({ state: 'failed', code: 'github_bad_json' });
    expect(db.queries).toEqual([]);
  });

  it('список длиннее страницы читается дальше до записи старше окна; страницы вышли раньше — отказ, а не заниженный счёт', async () => {
    const filler = (n: number, base = 9000, updated = '2026-12-03T13:00:00Z') => Array.from({ length: n }, (_, i) =>
      ({ number: base + i, body: 'Пульс: <ключ>', merged_at: updated, updated_at: updated }));
    const pages = (list: unknown[][]) => async () => {
      const page = Number(new URL(gh.calls.at(-1)!).searchParams.get('page'));
      return { ok: true, status: 200, json: async () => list[page - 1] ?? [] };
    };
    // Заявка лежит на второй странице, окно кончается там же записью старше окна.
    gh.reply = pages([filler(100), [...filler(49, 8000), claimedItem, ...filler(1, 6000, '2026-10-01T00:00:00Z')]]);
    db.rows = [];
    const two = await fetchPulseEdits(NOW);
    expect(two.state === 'read' && two.edits.map((e) => e.pr)).toEqual([4100]);
    expect(gh.calls).toHaveLength(2);

    // Неполная страница — конец списка.
    gh.calls.length = 0;
    gh.reply = pages([[...filler(10), claimedItem]]);
    const one = await fetchPulseEdits(NOW);
    expect(one.state === 'read' && one.edits.map((e) => e.pr)).toEqual([4100]);
    expect(gh.calls).toHaveLength(1);

    // Слишком много результатов поиска — отказ, а не заниженный счёт.
    resetPulseEditsCache();
    gh.calls.length = 0;
    gh.reply = async () => ({
      ok: true, status: 200,
      json: async () => new URL(gh.calls.at(-1)!).pathname === '/search/issues'
        ? { total_count: 1001, incomplete_results: false, items: [] }
        : filler(100),
    });
    expect(await fetchPulseEdits(NOW)).toEqual({ state: 'failed', code: 'page_full' });
    expect(gh.calls).toHaveLength(3);
  });

  it('история за 60 дней берётся из снимка, дальше читаются только изменения', async () => {
    const { PULSE_CLAIMS_BASELINE } = await import('@/lib/agents/pulse/pulse-edits-baseline');
    const base = Date.parse(PULSE_CLAIMS_BASELINE.as_of);
    const now = base + 2 * 3600_000;
    const iso = (ms: number) => new Date(ms).toISOString();
    const make = (number: number, at: number, body: string) =>
      ({ number, body, merged_at: iso(at), updated_at: iso(at), user: { login: HAND_LOGIN } });
    const old = Array.from({ length: 99 }, (_, i) => make(9000 + i, base - 3600_000, 'Пульс: <ключ>'));
    const added = make(7000, base + 3600_000, 'Пульс: tour_seasons');
    gh.reply = okList([added, ...old]);
    const first = await fetchPulseEdits(now);
    expect(first.state === 'read' && first.edits.map((e) => [e.pr, e.by_hand])).toEqual([
      [7000, true],
      ...PULSE_CLAIMS_BASELINE.claims.filter((c) => c.keys.includes('tour_seasons')).map((c) => [c.number, c.by_hand]),
    ]);
    expect(gh.calls).toHaveLength(1);

    // Следующее чтение: заявка на первой странице не исчезла, хотя теперь там только новые PR.
    gh.calls.length = 0;
    const newer = Array.from({ length: 100 }, (_, i) => make(10000 + i, now + 1800_000, 'подсказка'));
    newer[99] = make(10099, now + 1000, 'подсказка');
    newer[98] = make(10098, now - 120_000, 'подсказка');
    gh.reply = okList(newer);
    const second = await fetchPulseEdits(now + 3600_000);
    expect(second.state === 'read' && second.edits.some((e) => e.pr === 7000)).toBe(true);
    expect(gh.calls).toHaveLength(1);

    // Автор убрал заявку из описания — она больше не считается.
    gh.calls.length = 0;
    gh.reply = okList([{ ...added, body: 'без заявки', updated_at: iso(now + 3700_000) }, ...old]);
    const third = await fetchPulseEdits(now + 7200_000);
    expect(third.state === 'read' && third.edits.some((e) => e.pr === 7000)).toBe(false);
    expect(gh.calls).toHaveLength(1);
  });

  it('длинная история без снимка ищется поиском с отдельным лимитом', async () => {
    const filler = Array.from({ length: 100 }, (_, i) =>
      ({ number: 9000 + i, body: '', merged_at: '2026-12-03T13:00:00Z', updated_at: '2026-12-03T13:00:00Z' }));
    let search: unknown = {
      total_count: 2,
      incomplete_results: false,
      items: [
        { number: 4100, body: claimedItem.body, pull_request: { merged_at: claimedItem.merged_at }, user: { login: HAND_LOGIN } },
        { number: 4200, body: 'Пульс: <ключ>', pull_request: { merged_at: claimedItem.merged_at } },
      ],
    };
    gh.reply = async () => ({
      ok: true, status: 200,
      json: async () => new URL(gh.calls.at(-1)!).pathname === '/search/issues' ? search : filler,
    });
    const r = await fetchPulseEdits(NOW);
    expect(r.state === 'read' && r.edits.map((e) => [e.pr, e.by_hand])).toEqual([[4100, true]]);
    expect(gh.calls.map((u) => new URL(u).pathname)).toEqual([
      '/repos/tourhabk-ui/pos/pulls', '/repos/tourhabk-ui/pos/pulls', '/search/issues',
    ]);
    const q = new URL(gh.calls[2]!).searchParams.get('q');
    expect(q).toContain('repo:tourhabk-ui/pos is:pr is:merged in:body Пульс');
    expect(JSON.stringify(r)).not.toContain(SECRET_TEXT);

    resetPulseEditsCache();
    gh.calls.length = 0;
    search = { total_count: 1, incomplete_results: true, items: [] };
    expect(await fetchPulseEdits(NOW)).toEqual({ state: 'failed', code: 'search_incomplete' });
    expect(db.queries.filter((x) => x.sql.includes('agent_run_history')).length).toBe(1);
  });

  it('исчерпанный лимит останавливает новые запросы до сброса и отличается в журнале', async () => {
    const reset = Math.floor(Date.now() / 1000) + 600;
    gh.reply = async () => new Response(JSON.stringify({ message: 'API rate limit exceeded' }), {
      status: 403,
      headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) },
    });
    expect(await fetchPulseEdits(NOW)).toEqual({ state: 'failed', code: 'github_http_403' });
    expect(await fetchPulseEdits(NOW)).toEqual({ state: 'failed', code: 'github_http_403' });
    expect(gh.calls).toHaveLength(1);
    expect(console.error).toHaveBeenCalledWith(
      '[vedar-pulse] GitHub: превышен лимит запросов', 'core', 403, new Date(reset * 1000).toISOString(),
    );

    resetPulseEditsCache();
    gh.calls.length = 0;
    gh.reply = async () => new Response(JSON.stringify({ message: 'Resource not accessible by personal access token' }), {
      status: 403, headers: { 'x-ratelimit-remaining': '50' },
    });
    await fetchPulseEdits(NOW);
    await fetchPulseEdits(NOW);
    expect(gh.calls).toHaveLength(2);
  });

  it('память отказала — код SQLSTATE, откат, соединение в пул не возвращается', async () => {
    gh.reply = okList([claimedItem]);
    db.fail = { code: '57014' };
    expect(await fetchPulseEdits(NOW)).toEqual({ state: 'failed', code: '57014' });
    expect(db.queries.at(-1)?.sql).toBe('ROLLBACK');
    expect(db.released).toHaveLength(1);
    expect(db.released[0]).toBeInstanceOf(Error);
  });

  it('выключатель — ни одного запроса; кэш 30 минут держит и удачу, и отказ', async () => {
    process.env.VEDAR_PULSE_GITHUB = 'off';
    expect(await fetchPulseEdits(NOW)).toEqual({ state: 'failed', code: 'switched_off' });
    expect(gh.calls).toEqual([]);
    delete process.env.VEDAR_PULSE_GITHUB;

    gh.reply = async () => ({ ok: false, status: 502, json: async () => ({}) });
    expect(await readPulseEdits(NOW)).toEqual({ state: 'failed', code: 'github_http_502' });
    gh.reply = okList([]);
    expect(await readPulseEdits(NOW + 29 * 60_000)).toEqual({ state: 'failed', code: 'github_http_502' });
    expect(gh.calls).toHaveLength(1);
    expect(await readPulseEdits(NOW + 31 * 60_000)).toMatchObject({ state: 'read', edits: [] });
    expect(gh.calls).toHaveLength(2);
  });
});
