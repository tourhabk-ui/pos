/**
 * Учёт пути до заявки (#3951) — вызовом, без базы:
 *  - шаг «заявка записана»: source = «вид:дверь», метка «свой» у самой заявки,
 *    в событии нет имени, телефона и id строки заявки;
 *  - шаги черновика агента: инструмент и протокол, без токена;
 *  - вид лида по его роду; счёт суток по видам с отделёнными своими;
 *  - уборка черновиков пишет «истёк» только неотправленным, отказ базы — null;
 *  - открытие черновика отмечается один раз и страницу не роняет;
 *  - уборка сроков хранения зовёт уборку черновиков до своей пачки.
 * SQL на настоящем PostgreSQL — tests/integration/funnel-requests.pg.test.ts.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('@/lib/db-pool', () => ({ pool: { query: (...a: unknown[]) => h.query(...a) } }));

import { recordFunnelEvent, RECORD_FUNNEL_SQL } from '@/lib/funnel/record';
import { requestSource, FUNNEL_SOURCE_MAX, FUNNEL_REQUEST_KINDS, FUNNEL_REQUEST_KIND_RU } from '@/lib/funnel/steps';
import { leadRequestKind } from '@/lib/leads/create';
import { requestsDay } from '@/lib/analytics/day-summary';
import { sweepPendingRequests, markPendingOpened, SWEEP_PENDING_SQL } from '@/lib/mcp/pending-request';
import { runRetentionPurge, PURGE_STEPS } from '@/lib/legal/retention-purge';

const db = { query: vi.fn() };
beforeEach(() => {
  db.query.mockReset(); db.query.mockResolvedValue({ rows: [], rowCount: 1 });
  h.query.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

const steps = (calls: unknown[][]) => calls.filter((c) => c[0] === RECORD_FUNNEL_SQL).map((c) => c[1] as unknown[]);

describe('шаг «заявка записана»', () => {
  it('source — вид и дверь; без заголовков хэш NULL; свой — по метке заявки', async () => {
    expect(await recordFunnelEvent({ step: 'request_submitted', kind: 'stay', door: 'mcp', entityId: 'acc-1', isSelf: true }, db)).toBe('ok');
    expect(db.query.mock.calls[0]![1]).toEqual(['request_submitted', 'acc-1', null, true, null, 'stay:mcp']);
    await recordFunnelEvent({ step: 'request_submitted', kind: 'lead', door: '', entityId: null }, db);
    expect(db.query.mock.calls[1]![1]).toEqual(['request_submitted', null, null, false, null, 'lead:other']);
  });

  it('source не длиннее колонки', () => {
    expect(requestSource('rental', 'x'.repeat(80)).length).toBe(FUNNEL_SOURCE_MAX);
  });

  it('у каждого вида есть слова', () => {
    for (const k of FUNNEL_REQUEST_KINDS) expect(FUNNEL_REQUEST_KIND_RU[k].length).toBeGreaterThan(1);
  });
});

describe('шаги черновика агента', () => {
  it('инструмент в entity_id, протокол в source, без токена и ПД', async () => {
    await recordFunnelEvent({ step: 'agent_draft_opened', tool: 'create_stay_request', via: 'a2a' }, db);
    expect(db.query.mock.calls[0]![1]).toEqual(['agent_draft_opened', 'create_stay_request', null, false, null, 'a2a']);
  });
});

describe('вид лида по роду', () => {
  it.each([
    [{ kind: 'car_rental' }, 'rental'],
    [{ kind: 'charter' }, 'charter'],
    [{ kind: 'trip_manager', tour_id: 5 }, 'trip'],
    [{ source: 'mcp', tool: 'create_booking_request', tour_id: 36 }, 'tour'],
    [{ form: 'tour-date-question', tour_id: '36' }, 'tour'],
    [{ source: 'mcp', tour_id: '' }, 'lead'],
    [{}, 'lead'],
    [undefined, 'lead'],
  ] as const)('%j → %s', (data, kind) => {
    expect(leadRequestKind(data as Record<string, unknown> | undefined)).toBe(kind);
  });
});

describe('счёт суток', () => {
  it('свои отдельно, виды и агенты — без своих, вчера не смешано', () => {
    const rows = [
      { d: 'today' as const, kind: 'tour', door: 'website', is_self: false, n: 2 },
      { d: 'today' as const, kind: 'tour', door: 'agent', is_self: false, n: 1 },
      { d: 'today' as const, kind: 'stay', door: 'mcp', is_self: false, n: 1 },
      { d: 'today' as const, kind: 'lead', door: 'a2a', is_self: true, n: 5 },
      { d: 'yesterday' as const, kind: 'seat', door: 'planner', is_self: false, n: 3 },
    ];
    expect(requestsDay(rows, 'today', '2026-12-01')).toEqual({
      total: 4, own: 5, by_kind: { tour: 3, stay: 1 }, by_agents: 2, since: '2026-12-01',
    });
    expect(requestsDay(rows, 'yesterday', null)).toEqual({ total: 3, own: 0, by_kind: { seat: 3 }, by_agents: 0, since: null });
  });
});

describe('уборка черновиков', () => {
  it('«истёк» — только неотправленный; отправленный и изменение заявки — без шага', async () => {
    const q = vi.fn(async (sql: string) => (sql === SWEEP_PENDING_SQL
      ? { rows: [
          { tool: 'create_lead', via: 'mcp', is_self: false, expired: true },
          { tool: 'create_trip_request', via: 'a2a', is_self: true, expired: true },
          { tool: 'create_lead', via: 'mcp', is_self: false, expired: false },
          { tool: 'change_request', via: 'mcp', is_self: false, expired: true },
        ] }
      : { rows: [] }));
    expect(await sweepPendingRequests(q)).toBe(4);
    expect(steps(q.mock.calls as unknown[][])).toEqual([
      ['agent_draft_expired', 'create_lead', null, false, null, 'mcp'],
      ['agent_draft_expired', 'create_trip_request', null, true, null, 'a2a'],
    ]);
  });

  it('база не ответила — null, не ноль', async () => {
    const q = vi.fn(async () => { throw Object.assign(new Error('down'), { code: '57P01' }); });
    expect(await sweepPendingRequests(q)).toBeNull();
  });
});

describe('открытие черновика', () => {
  it('первое открытие — шаг; повторное (строка не вернулась) — без шага; сбой не бросает', async () => {
    h.query.mockResolvedValueOnce({ rows: [{ tool: 'create_lead', via: 'mcp', is_self: false }] });
    h.query.mockResolvedValueOnce({ rows: [], rowCount: 1 });
    await markPendingOpened('a'.repeat(32));
    expect(String(h.query.mock.calls[0]![0])).toMatch(/opened_at IS NULL AND sent_at IS NULL AND expires_at > NOW\(\)/);
    expect(steps(h.query.mock.calls)).toEqual([['agent_draft_opened', 'create_lead', null, false, null, 'mcp']]);
    expect(JSON.stringify(h.query.mock.calls[0]![1])).not.toContain('a'.repeat(32));
    h.query.mockReset();
    h.query.mockResolvedValueOnce({ rows: [] });
    await markPendingOpened('a'.repeat(32));
    expect(steps(h.query.mock.calls)).toEqual([]);
    h.query.mockRejectedValueOnce(new Error('down'));
    await expect(markPendingOpened('a'.repeat(32))).resolves.toBeUndefined();
  });
});

describe('уборка сроков хранения и черновики', () => {
  it('шаг черновиков сначала зовёт свою уборку: «истёк» записан до удаления, строки в счёте', async () => {
    const step = PURGE_STEPS.find((s) => s.table === 'mcp_pending_requests')!;
    expect(step.sweep).toBeTypeOf('function');
    const q = vi.fn(async (sql: string) => {
      if (sql === SWEEP_PENDING_SQL) return { rows: [{ tool: 'create_lead', via: 'mcp', is_self: false, expired: true }] };
      if (sql.startsWith('INSERT')) return { rows: [], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    });
    const run = await runRetentionPurge(q, { apply: true, steps: [step] });
    expect(run.rows[0]).toMatchObject({ table: 'mcp_pending_requests', state: 'ok', rows: 1 });
    const order = (q.mock.calls as unknown as Array<[string]>).map(([sql]) => sql);
    expect(order[0]).toBe(SWEEP_PENDING_SQL);
    expect(order[1]).toBe(RECORD_FUNNEL_SQL);
  });

  it('сухой прогон черновики не трогает', async () => {
    const step = PURGE_STEPS.find((s) => s.table === 'mcp_pending_requests')!;
    const q = vi.fn(async () => ({ rows: [{ n: 0 }] }));
    await runRetentionPurge(q, { apply: false, steps: [step] });
    for (const [sql] of q.mock.calls as unknown as Array<[string]>) expect(sql).toMatch(/^SELECT COUNT/);
  });
});

describe('реестр писателей заявок (#3951)', () => {
  // Полнота реестра — перебором исходников (как sql-param-cast-shape): строку
  // заявки пишут только эти файлы, и каждый пишет шаг «заявка записана». Что
  // шаг действительно пишется, судят вызовом tests/integration/funnel-requests.pg
  // (лиды, жильё) и tests/unit/seat-requests (запрос мест). Новый писатель
  // строки заявки без строки здесь — красный: сначала шаг воронки, потом сюда.
  const WRITERS: Record<string, string> = {
    'lib/leads/create.ts': 'лиды всех родов: подбор, тур, прокат, машина, часть поездки',
    'lib/stay/stay-request-service.ts': 'заявка на жильё без номеров',
    'lib/seat-requests/service.ts': 'запрос мест у оператора',
  };

  it('строку заявки пишут только писатели из реестра', async () => {
    const { readdirSync, readFileSync, statSync } = await import('node:fs');
    const { join, relative } = await import('node:path');
    const root = process.cwd();
    const found: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        if (name === 'node_modules' || name.startsWith('.')) continue;
        const p = join(dir, name);
        if (statSync(p).isDirectory()) { walk(p); continue; }
        if (!/\.(ts|tsx)$/.test(name)) continue;
        if (/INSERT INTO (leads|stay_requests|tour_seat_requests)\b/.test(readFileSync(p, 'utf8'))) found.push(relative(root, p));
      }
    };
    walk(join(root, 'lib'));
    walk(join(root, 'app'));
    expect(found.length, 'писатели не найдены — сторож ослеп').toBeGreaterThan(0);
    expect(found.sort()).toEqual(Object.keys(WRITERS).sort());
  });
});
