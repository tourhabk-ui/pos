// @vitest-environment node
/**
 * Память «Пульса» (этап 2.1): роут `/api/cron/vedar-pulse-snapshot`, писатель
 * `rememberPulseIfDue` и четвёртый шаг суточного cron-client-errors.yml.
 *
 * Держится: секрет; выключатель не читает и не пишет; сухой прогон без аренды и
 * записи; занятое окно не читает; снимок за сегодня уже есть — ни чтения, ни
 * записи; обычный прогон — ровно одна строка журнала с числами и кодами;
 * ни одного числа — `failed` и 502; отказ журнала — 502. Шаг workflow
 * исполняется настоящим bash с подложным curl.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { load } from 'js-yaml';

const poolQuery = vi.fn();
vi.mock('@/lib/db-pool', () => ({ pool: { query: (...a: unknown[]) => poolQuery(...a) } }));

const claim = vi.fn();
vi.mock('@/lib/agents/cron-lease', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/agents/cron-lease')>()),
  claimCronWindow: (...a: unknown[]) => claim(...a),
}));

const read = vi.fn();
vi.mock('@/lib/agents/pulse/pulse-read', () => ({ readVedarPulse: (...a: unknown[]) => read(...a) }));

const logRun = vi.fn();
vi.mock('@/lib/agents/run-logger', () => ({ logAgentRun: (...a: unknown[]) => logRun(...a) }));

import { NextRequest } from 'next/server';
import { PULSE_SOURCES, type PulseFailure, type PulseSignal } from '@/lib/agents/pulse/pulse';
import { PULSE_TODAY_SQL, parseSnapshot } from '@/lib/agents/pulse/pulse-memory';
import { rememberPulseIfDue } from '@/lib/agents/pulse/pulse-write';
import { GET } from '@/app/api/cron/vedar-pulse-snapshot/route';

/** 29.11 13:00 UTC — 30.11 01:00 по Камчатке: камчатская дата и UTC расходятся. */
const NOW = Date.parse('2026-11-29T13:00:00Z');

const signal = (key: PulseSignal['key'], primary: number | null, guard?: number | null): PulseSignal => {
  const spec = PULSE_SOURCES.find((s) => s.key === key)!;
  return {
    key, label: spec.label, window: spec.window, source_table: spec.source_table, writer_agent: spec.writer_agent,
    value: primary === null ? null : { primary, parts: [{ label: 'часть', value: 1 }], ...(guard !== undefined ? { guard } : {}) },
  };
};

function readResult(over: { nulls?: PulseSignal['key'][]; codes?: Record<string, string> } = {}) {
  const nulls = new Set(over.nulls ?? []);
  const signals = PULSE_SOURCES.map((s) => signal(s.key, nulls.has(s.key) ? null : 5, s.key === 'traffic' || s.key === 'partner_sites' ? undefined : 40));
  const unavailable: PulseFailure[] = [...nulls].map((k) => ({ source: k, code: over.codes?.[k] ?? '57014' }));
  return {
    signals, unavailable, measured_at: new Date(NOW).toISOString(),
    memory: { state: 'read', past_date: '2026-11-23', first_date: null, last_snapshot_at: null },
  };
}

const req = (qs = '', secret: string | null = 'cron-secret') =>
  new NextRequest(`http://x/api/cron/vedar-pulse-snapshot${qs}`, {
    headers: secret ? { authorization: `Bearer ${secret}` } : {},
  });

beforeEach(() => {
  vi.stubEnv('CRON_SECRET', 'cron-secret');
  vi.stubEnv('VEDAR_PULSE_MEMORY', '');
  poolQuery.mockReset().mockResolvedValue({ rows: [] });
  claim.mockReset().mockResolvedValue('claimed');
  read.mockReset().mockResolvedValue(readResult());
  logRun.mockReset().mockResolvedValue(true);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => { vi.unstubAllEnvs(); });

describe('роут', () => {
  it('без секрета — 401, ни аренды, ни чтения', async () => {
    const res = await GET(req('', null));
    expect(res.status).toBe(401);
    expect(claim).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
    expect(poolQuery).not.toHaveBeenCalled();
  });

  it('выключатель VEDAR_PULSE_MEMORY=off — 200 switched_off; ни аренды, ни чтения, ни записи', async () => {
    vi.stubEnv('VEDAR_PULSE_MEMORY', 'off');
    const res = await GET(req());
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ success: true, skipped: 'switched_off' });
    expect(claim).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
    expect(poolQuery).not.toHaveBeenCalled();
    expect(logRun).not.toHaveBeenCalled();
  });

  it('?dry=1 — числа без аренды и без записи', async () => {
    read.mockResolvedValue(readResult({ nulls: ['traffic'] }));
    const res = await GET(req('?dry=1'));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      success: true, dry: true, values: PULSE_SOURCES.length - 1, unread: [{ source: 'traffic', code: '57014' }],
    });
    expect(claim).not.toHaveBeenCalled();
    expect(logRun).not.toHaveBeenCalled();
  });

  it('окно занято другим планировщиком — lease_held, «Пульс» не читается', async () => {
    claim.mockResolvedValue('held');
    const res = await GET(req());
    expect(await res.json()).toMatchObject({ success: true, skipped: 'lease_held', agent_id: 'vedar-pulse' });
    expect(claim).toHaveBeenCalledWith('vedar-pulse', 60, 'external');
    expect(read).not.toHaveBeenCalled();
    expect(logRun).not.toHaveBeenCalled();
  });

  it('аренда не проверилась (отказ БД) — работает: «не знаю» не равно «занято»', async () => {
    claim.mockResolvedValue('unknown');
    const res = await GET(req());
    expect(res.status).toBe(200);
    expect(logRun).toHaveBeenCalledTimes(1);
  });

  it('снимок не записан — 502 и код, без текста ошибки', async () => {
    logRun.mockResolvedValue(false);
    const res = await GET(req());
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ success: false, state: 'not_written', code: 'log_failed' });
  });
});

describe('писатель', () => {
  it('снимок за сегодня уже есть — ни чтения, ни записи', async () => {
    poolQuery.mockResolvedValue({ rows: [{ hit: 1 }] });
    expect(await rememberPulseIfDue(NOW)).toEqual({ state: 'already_today', pulse_date: '2026-11-30' });
    expect(poolQuery).toHaveBeenCalledWith(PULSE_TODAY_SQL, ['vedar-pulse', '2026-11-30']);
    expect(read).not.toHaveBeenCalled();
    expect(logRun).not.toHaveBeenCalled();
  });

  it('обычный прогон — одна строка журнала: success, числа и коды, отказ «без входа» не ошибка', async () => {
    read.mockResolvedValue(readResult({ nulls: ['traffic', 'park_status'], codes: { traffic: '57014', park_status: 'no_rows' } }));
    const r = await rememberPulseIfDue(NOW);
    expect(r).toEqual({ state: 'written', pulse_date: '2026-11-30', values: PULSE_SOURCES.length - 2, unread: 1 });
    expect(read).toHaveBeenCalledWith(NOW);
    expect(logRun).toHaveBeenCalledTimes(1);
    const arg = logRun.mock.calls[0][0] as {
      agent_id: string; status: string; items_processed: number; items_created: number; errors_count: number;
      metadata: Record<string, unknown>;
    };
    expect(arg).toMatchObject({
      agent_id: 'vedar-pulse', status: 'success', items_processed: PULSE_SOURCES.length - 2, items_created: 1, errors_count: 1,
    });
    // Длительность — по настоящим часам: от подставленного «сейчас» (дни назад)
    // она вышла бы за INT колонки duration_ms, и запись отказала бы (22003).
    expect((arg as unknown as { duration_ms: number }).duration_ms).toBeLessThan(60_000);
    // Снимок читается обратно и несёт ровно числа и коды.
    const snap = parseSnapshot(arg.metadata);
    expect(snap?.pulse_date).toBe('2026-11-30');
    expect(snap?.signals.traffic).toEqual({ code: '57014' });
    expect(snap?.signals.park_status).toEqual({ code: 'no_rows' });
    expect(snap?.signals.kuzmich).toEqual({ primary: 5, guard: 40 });
    expect(snap?.signals.partner_sites).toEqual({ primary: 5, guard: null });
    const leaves: Array<[string, unknown]> = [];
    const walk = (v: unknown, path: string) => {
      if (v && typeof v === 'object') { for (const [k, x] of Object.entries(v)) walk(x, `${path}.${k}`); return; }
      leaves.push([path, v]);
    };
    walk(arg.metadata, 'm');
    const strings = leaves.filter(([, v]) => typeof v === 'string').map(([p]) => p.replace(/\.signals\.[a-z_]+\./, '.signals.*.'));
    expect([...new Set(strings)].sort()).toEqual(['m.measured_at', 'm.pulse_date', 'm.signals.*.code']);
    for (const [p, v] of leaves) {
      expect(v === null || typeof v === 'number' || typeof v === 'string', p).toBe(true);
    }
    expect(JSON.stringify(arg.metadata)).not.toContain('часть');
  });

  it('ни одного числа — failed с кодом, снимка нет', async () => {
    read.mockResolvedValue(readResult({ nulls: PULSE_SOURCES.map((s) => s.key) }));
    expect(await rememberPulseIfDue(NOW)).toEqual({ state: 'not_written', pulse_date: '2026-11-30', code: 'no_values' });
    expect(logRun).toHaveBeenCalledTimes(1);
    expect(logRun.mock.calls[0][0]).toMatchObject({ agent_id: 'vedar-pulse', status: 'failed', items_processed: 0 });
    expect(JSON.stringify(logRun.mock.calls[0][0])).not.toContain('pulse_date');
    const res = await GET(req());
    expect(res.status).toBe(502);
  });

  it('чтение «Пульса» упало — failed с SQLSTATE; проверка «за сегодня» упала — ничего не читали', async () => {
    read.mockRejectedValue(Object.assign(new Error('pg: подробность'), { code: '08006' }));
    expect(await rememberPulseIfDue(NOW)).toEqual({ state: 'not_written', pulse_date: '2026-11-30', code: '08006' });
    expect(logRun.mock.calls[0][0]).toMatchObject({ status: 'failed', error_msg: '08006' });

    logRun.mockClear();
    read.mockClear();
    poolQuery.mockRejectedValue(Object.assign(new Error('pg'), { code: '57P01' }));
    expect(await rememberPulseIfDue(NOW)).toEqual({ state: 'not_written', pulse_date: '2026-11-30', code: '57P01' });
    expect(read).not.toHaveBeenCalled();
  });
});

describe('шаг workflow «Пульс Ведара — память чисел за сутки»', () => {
  type Step = { name?: string; run?: string; if?: string };
  const wf = load(readFileSync('.github/workflows/cron-client-errors.yml', 'utf8')) as { jobs: Record<string, { steps: Step[] }> };
  const step = Object.values(wf.jobs).flatMap((j) => j.steps).find((s) => String(s.run ?? '').includes('/api/cron/vedar-pulse-snapshot'));

  function runStep(body: unknown, code = '200') {
    const dir = mkdtempSync(join(tmpdir(), 'vedar-pulse-step-'));
    try {
      const out = join(dir, 'pulse.json');
      const args = join(dir, 'curl-args');
      writeFileSync(join(dir, 'curl'), `#!/bin/sh
echo "$@" > "${args}"
while [ $# -gt 0 ]; do if [ "$1" = "-o" ]; then shift; printf '%s' "$FAKE_BODY" > "$1"; fi; shift; done
printf '%s' "$FAKE_CODE"
`);
      chmodSync(join(dir, 'curl'), 0o755);
      const script = String(step?.run ?? 'exit 99').split('/tmp/pulse.json').join(out);
      const r = spawnSync('bash', ['-c', script], {
        env: { PATH: `${dir}:${process.env.PATH ?? ''}`, CRON_SECRET: 'test', FAKE_BODY: JSON.stringify(body), FAKE_CODE: code },
        encoding: 'utf8',
      });
      return { status: r.status, out: `${r.stdout}${r.stderr}`, url: readFileSync(args, 'utf8') };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it('шаг есть, идёт и после отказа прежних шагов, зовёт роут без dry', () => {
    expect(step, 'шаг памяти «Пульса»').toBeDefined();
    expect(step?.if).toBe('${{ !cancelled() }}');
    const r = runStep({ success: true, state: 'already_today', pulse_date: '2026-11-30' });
    expect(r.url).toContain('https://vedarai.ru/api/cron/vedar-pulse-snapshot');
    expect(r.url).not.toContain('dry');
    expect(r.status).toBe(0);
  });

  it('502 — красный: «не запомнили», а не «чисел нет»', () => {
    const r = runStep({ success: false, state: 'not_written', code: 'log_failed' }, '502');
    expect(r.status).toBe(1);
    expect(r.out).toContain('не запомнили');
    expect(r.out).toContain('log_failed');
  });

  it('written — зелёный с предупреждением: нога супервизора молчит', () => {
    const r = runStep({ success: true, state: 'written', pulse_date: '2026-11-30', values: 7, unread: 0 });
    expect(r.status).toBe(0);
    expect(r.out).toContain('::warning::');
  });

  it('already_today, lease_held, switched_off — зелёный без предупреждения', () => {
    for (const body of [
      { success: true, state: 'already_today' },
      { success: true, skipped: 'lease_held' },
      { success: true, skipped: 'switched_off' },
    ]) {
      const r = runStep(body);
      expect(r.status, JSON.stringify(body)).toBe(0);
      expect(r.out).not.toContain('::warning::');
    }
  });

  it('200 без известного состояния — красный: молчание не выдаётся за успех', () => {
    expect(runStep({ success: true }).status).toBe(1);
  });
});
