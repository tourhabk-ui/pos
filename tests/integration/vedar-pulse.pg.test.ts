/**
 * «Пульс Ведара» на настоящем PostgreSQL (этап 2.1, память и приговор).
 *
 * Судится то, что решает база, а мок ответил бы на любой SQL:
 *  - семь запросов блока и запрос памяти выполняются на настоящей схеме: ни
 *    одной таблицы или колонки мимо (42P01, 42703), ни одного вывода типов
 *    (42P08, 42883); пустые таблицы — честные нули или «без входа»;
 *  - память читает строки, записанные настоящим `logAgentRun`: две за одну
 *    дату — ранняя; `failed` и чужой агент не читаются; даты нет — снимка нет;
 *    пустой журнал — одна строка из NULL; jsonb проходит круг без порчи;
 *  - писатель: первый прогон за сутки пишет, второй — `already_today`; через
 *    семь дней блок видит этот снимок в колонке «7 дней назад».
 *
 * Своя база `vedar_pulse_test`. Запуск ТРЕБУЕТ базы:
 * KERNEL_PG_TEST_URL=postgresql://user:pass@host/db. Без неё файл честно
 * пропускается — «не прогнано», а не «прошло».
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { createTestDatabase, dropTestDatabase } from '../helpers/pg-schema';

const PG_URL = process.env.KERNEL_PG_TEST_URL ?? '';
const withPg = PG_URL ? describe : describe.skip;
if (!PG_URL) {
  console.warn('[vedar-pulse.pg] KERNEL_PG_TEST_URL не задан — интеграционные тесты пропущены (не прогнаны, а не зелёные)');
}

const TEST_DB = 'vedar_pulse_test';
const DAY = 86_400_000;
/** 29.11 13:00 UTC — 30.11 01:00 по Камчатке (по UTC ещё 29.11); «тогда» — 23.11. */
const NOW = Date.parse('2026-11-29T13:00:00Z');

withPg('Пульс Ведара: память и чтение на настоящей схеме', () => {
  let pool: import('pg').Pool;
  let logAgentRun: typeof import('@/lib/agents/run-logger').logAgentRun;
  let pulseRead: typeof import('@/lib/agents/pulse/pulse-read');
  let memoryMod: typeof import('@/lib/agents/pulse/pulse-memory');
  let writer: typeof import('@/lib/agents/pulse/pulse-write');

  const snap = (date: string, kuzmich: number) => ({
    v: 1, pulse_date: date, measured_at: `${date}T00:30:00.000Z`,
    signals: { kuzmich: { primary: kuzmich, guard: 40 }, fruitless_agents: { code: '57014' } },
  });
  const run = (status: 'success' | 'failed', at: string, metadata: Record<string, unknown> | undefined, agent = 'vedar-pulse') =>
    logAgentRun({ agent_id: agent, status, started_at: new Date(at), duration_ms: 1000, items_processed: 1, metadata });
  const memoryFor = async (date: string) => {
    const r = await pool.query(memoryMod.PULSE_MEMORY_SQL, ['vedar-pulse', date]);
    return r.rows;
  };

  beforeAll(async () => {
    const { Pool } = await import('pg');
    const dbUrl = await createTestDatabase(PG_URL, TEST_DB);
    pool = new Pool({ connectionString: dbUrl, max: 2 });
    process.env.DATABASE_URL = dbUrl;
    process.env.DATABASE_SSL = 'false';
    // Две строки этапа 2.3 читаются из GitHub — проверка на базе в сеть не ходит.
    process.env.VEDAR_PULSE_GITHUB = 'off';
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    ({ logAgentRun } = await import('@/lib/agents/run-logger'));
    pulseRead = await import('@/lib/agents/pulse/pulse-read');
    memoryMod = await import('@/lib/agents/pulse/pulse-memory');
    writer = await import('@/lib/agents/pulse/pulse-write');
  });

  afterAll(async () => {
    const { pool: appPool } = await import('@/lib/db-pool');
    await appPool.end().catch(() => undefined);
    await pool?.end();
    await dropTestDatabase(PG_URL, TEST_DB);
  });

  it('пустой журнал — одна строка из NULL; восемь запросов на настоящей схеме без отказов схемы', async () => {
    await pool.query("DELETE FROM agent_run_history WHERE agent_id = 'vedar-pulse'");
    expect(await memoryFor('2026-11-23')).toEqual([{ first_date: null, last_at: null, past: null }]);

    const r = await pulseRead.readVedarPulse(NOW);
    const codes = r.unavailable.filter((u) => u.source !== 'hands' && u.source !== 'owner_github').map((u) => u.code);
    for (const bad of ['42P01', '42703', '42883', '42P08', 'compute_error']) expect(codes, bad).not.toContain(bad);
    expect(codes.every((c) => c === 'no_rows'), codes.join(',')).toBe(true);
    expect(r.unavailable.filter((u) => u.code === 'switched_off').map((u) => u.source).sort()).toEqual(['hands', 'owner_github']);
    expect(r.signals).toHaveLength(10);
    // Правки туров на проверке на пустой базе — честный 0, а не «нет данных».
    expect(r.signals.find((s) => s.key === 'owner_tour_edits')?.value?.primary).toBe(0);
    expect(r.memory).toEqual({ state: 'read', past_date: '2026-11-23', first_date: null, last_snapshot_at: null });
    // Ноль событий у Кузьмича — число 0, а не «нет данных»; приговор — «рано».
    const kuz = r.signals.find((s) => s.key === 'kuzmich')!;
    expect(kuz.value?.primary).toBe(0);
    expect(kuz.past?.verdict).toMatchObject({ outcome: 'too_early', reason: 'memory_young' });
  });

  it('две записи за одну дату — ранняя; failed и чужой агент не читаются; jsonb без порчи', async () => {
    await pool.query("DELETE FROM agent_run_history WHERE agent_id IN ('vedar-pulse', 'not-pulse')");
    expect(await run('success', '2026-11-22T13:10:00Z', snap('2026-11-23', 20))).toBe(true);
    expect(await run('success', '2026-11-22T14:10:00Z', snap('2026-11-23', 99))).toBe(true);
    // Отказ и чужой агент кончились раньше обеих записей успеха: сними фильтр по
    // статусу или агенту — и ранним взялся бы их снимок (55 или 77).
    expect(await run('failed', '2026-11-22T12:00:00Z', snap('2026-11-23', 55))).toBe(true);
    expect(await run('success', '2026-11-22T11:00:00Z', snap('2026-11-23', 77), 'not-pulse')).toBe(true);
    expect(await run('success', '2026-11-20T13:00:00Z', snap('2026-11-21', 5))).toBe(true);
    // Строка без даты снимка — не память.
    expect(await run('success', '2026-11-19T13:00:00Z', { note: 'без даты' })).toBe(true);

    const rows = await memoryFor('2026-11-23');
    expect(rows).toHaveLength(1);
    const mem = memoryMod.memoryReadOf(rows);
    expect(mem).toMatchObject({ state: 'read', first_date: '2026-11-21' });
    expect(mem.state === 'read' && mem.last_at).toBe('2026-11-22T14:10:01.000Z');
    expect(mem.state === 'read' && mem.past).toEqual(snap('2026-11-23', 20));
    expect(memoryMod.parseSnapshot(mem.state === 'read' ? mem.past : null)).toEqual(snap('2026-11-23', 20));

    // Даты нет — снимка нет, а память есть.
    const none = memoryMod.memoryReadOf(await memoryFor('2026-11-22'));
    expect(none).toMatchObject({ state: 'read', first_date: '2026-11-21', past: null });
    expect(memoryMod.pastSideOf('kuzmich', none, '2026-11-22').side).toMatchObject({ kind: 'absent', why: 'no_snapshot' });
  });

  it('писатель: первый прогон за сутки пишет, второй — already_today; через неделю блок видит снимок', async () => {
    await pool.query("DELETE FROM agent_run_history WHERE agent_id = 'vedar-pulse'");
    const seen = await pulseRead.readVedarPulse(NOW);
    const first = await writer.rememberPulseIfDue(NOW);
    expect(first).toMatchObject({ state: 'written', pulse_date: '2026-11-30' });
    expect(await writer.rememberPulseIfDue(NOW + 3_600_000)).toEqual({ state: 'already_today', pulse_date: '2026-11-30' });
    const { rows } = await pool.query(
      "SELECT status, items_created, metadata->>'pulse_date' AS d FROM agent_run_history WHERE agent_id = 'vedar-pulse'");
    expect(rows).toEqual([{ status: 'success', items_created: 1, d: '2026-11-30' }]);

    const later = await pulseRead.readVedarPulse(NOW + 7 * DAY);
    expect(later.memory).toMatchObject({ state: 'read', past_date: '2026-11-30', first_date: '2026-11-30' });
    const kuz = later.signals.find((s) => s.key === 'kuzmich')!;
    expect(kuz.past).toMatchObject({ date: '2026-11-30', value: { primary: 0, guard: 0 } });
    // На пустой базе исходов нет ни тогда, ни сейчас: «не смог проверить», а не «лучше».
    expect(kuz.past?.verdict).toMatchObject({ outcome: 'cannot_check', reason: 'zero_input' });
    // Каждая строка через неделю видит ровно то, что блок показал в день записи:
    // число и пару — или код, с которым источник тогда не прочитался.
    const codeThen = new Map(seen.unavailable.map((u) => [u.source, u.code]));
    for (const s of seen.signals) {
      const past = later.signals.find((x) => x.key === s.key)!.past;
      if (s.value) expect(past?.value, s.key).toEqual({ primary: s.value.primary, guard: s.value.guard ?? null });
      else expect(past, s.key).toMatchObject({ value: null, missing: 'not_read', code: codeThen.get(s.key) });
    }
    expect(seen.unavailable.length).toBeGreaterThan(0);
  });
});
