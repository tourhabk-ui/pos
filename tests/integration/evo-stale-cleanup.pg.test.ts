/**
 * Скан устаревших находок Evo на настоящем PostgreSQL — только счёт.
 *
 * Настоящий SELECT кандидатов (статусы, github_issue_url, «Прод 500», порог
 * 26.07, запас 24 часа) и настоящий манифест во временном каталоге. Главное
 * утверждение каждой сцены: ни одна строка `evo_growth_issues` не меняет
 * статус, `resolved_at` и совет — ни при `dry`, ни при `on`.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createTestDatabase, dropTestDatabase } from '../helpers/pg-schema';

const decisionMock = vi.fn(async () => 'план решателя');
vi.mock('@/lib/ai/providers', () => ({ callAIDecision: (...a: unknown[]) => decisionMock(...(a as [])) }));

const PG_URL = process.env.KERNEL_PG_TEST_URL ?? '';
const withPg = PG_URL ? describe : describe.skip;
if (!PG_URL) {
  console.warn('[evo-stale-cleanup.pg] KERNEL_PG_TEST_URL не задан — интеграционные тесты пропущены (не прогнаны, а не зелёные)');
}

const TEST_DB = 'evo_stale_cleanup_test';
const CANARIES = [
  'app/api/admin/evo/issues/route.ts', 'lib/agents/evo/evolution-loop.ts', 'components/Providers.tsx',
  'hooks/use-now.ts', 'scripts/write-repo-manifest.js', 'migrations/151_evo_system.sql',
];
const PRESENT = [
  'lib/present.ts', 'lib/transfers/service.ts', 'lib/b/foo.ts', 'app/catalog/(list)/page.tsx',
  'migrations/1100_safety_profile_source.sql', 'components/RequestChat.tsx',
];
const SYMBOLS = {
  'lib/present.ts': ['presentFn'],
  'lib/transfers/service.ts': ['createTransfer', 'rowCount'],
};

interface Seed {
  key: string;
  file_path: string | null;
  title?: string;
  description?: string;
  status?: string;
  created?: string;
  github_issue_url?: string;
  category?: string;
}

const DAYS_AGO = (d: number) => new Date(Date.now() - d * 86400_000).toISOString();
const SEEDS: Seed[] = [
  { key: 'a1', file_path: 'lib/gone/unique-a.ts' },
  { key: 'a2', file_path: 'lib/gone/unique-b.ts', status: 'suggested' },
  { key: 'b', file_path: 'lib/present.ts', title: 'Гонка в `presentFn()`' },
  { key: 'c', file_path: 'lib/gone/with-issue.ts', github_issue_url: 'https://github.com/x/y/issues/1' },
  { key: 'd', file_path: 'lib/gone/fresh.ts', created: new Date(Date.now() - 2 * 3600_000).toISOString() },
  { key: 'e1', file_path: 'middleware.ts' },
  { key: 'e2', file_path: '/lib/a.ts' },
  { key: 'f', file_path: null, category: 'intel' },
  { key: 'i1', file_path: 'app/api/tours/123/route.ts', title: 'Прод 500: /api/tours/123' },
  { key: 'i1b', file_path: 'lib/gone/prod.ts', title: 'Прод 500: /api/x' },
  { key: 'i2', file_path: 'lib/new-thing.ts (новый)' },
  { key: 'k1', file_path: 'lib/transfers/service.ts', title: 'Гонка в `createBookingWithLock()`: лок снимается до записи' },
  { key: 'k2', file_path: 'lib/transfers/service.ts', title: 'Нет функции `sanitizeX()`' },
  { key: 'k3', file_path: 'lib/transfers/service.ts', title: 'Используйте `AbortSignal.timeout()`' },
  { key: 'k4', file_path: 'lib/transfers/service.ts', title: '`innerHTML` без `DOMPurify.sanitize()`' },
  { key: 'k5', file_path: 'lib/transfers/service.ts', title: 'Сравнение `result.rowCount` с нулём' },
  { key: 'k6', file_path: 'lib/transfers/service.ts', title: 'Ответ не сверяется с `res.ok`' },
  { key: 'k7', file_path: 'lib/transfers/service.ts', title: '`route.ts` отдаёт 200' },
  { key: 'k8', file_path: 'lib/transfers/service.ts', title: '`promise.catch()` глотает ошибку' },
  { key: 'k9', file_path: 'lib/transfers/service.ts', title: '`.finally()` не снимает лок' },
  { key: 'm1', file_path: 'lib/gone/before.ts', created: '2026-07-26T18:33:18+03:00' },
  { key: 'm2', file_path: 'lib/gone/threshold.ts', created: '2026-07-26T18:33:19+03:00' },
  { key: 'n1', file_path: 'lib/a/foo.ts' },
  { key: 'n2', file_path: 'app/catalog/page.tsx' },
  { key: 'n3', file_path: 'migrations/1042_safety_profile_source.sql' },
  { key: 'n4', file_path: 'components/StayChat.tsx' },
  { key: 'r', file_path: 'lib/gone/rejected.ts', status: 'rejected' },
];
/** Что должен выбрать SELECT (сцены а–н): статус, файл, issue, «Прод 500», порог, запас. */
const EXAMINED = ['a1', 'a2', 'b', 'e1', 'e2', 'i2', 'k1', 'k2', 'k3', 'k4', 'k5', 'k6', 'k7', 'k8', 'k9', 'm2', 'n1', 'n2', 'n3', 'n4'];
const STALE_FILE = ['a1', 'a2', 'm2', 'n4'];
const STALE_SYMBOL = ['k1'];

withPg('скан устаревших находок: только счёт', () => {
  let pool: import('pg').Pool;
  let root: string;
  const ids = new Map<string, string>();
  const keyOf = (id: string) => [...ids].find(([, v]) => v === id)?.[0];
  let stale: typeof import('@/lib/agents/evo/stale-findings');
  let loop: typeof import('@/lib/agents/evo/evolution-loop');

  const snapshot = async () => (await pool.query<{ id: string; status: string; resolved_at: string | null; suggestion: string | null }>(
    `SELECT id::text, status, resolved_at::text, suggestion FROM evo_growth_issues ORDER BY id`,
  )).rows;

  const seed = async (rows: Seed[]) => {
    for (const s of rows) {
      const r = await pool.query<{ id: string }>(
        `INSERT INTO evo_growth_issues (category, severity, file_path, title, description, status, created_at, github_issue_url)
         VALUES ($1, 'high', $2, $3, $4, $5, $6::timestamptz, $7)
         RETURNING id::text AS id`,
        [s.category ?? 'bug', s.file_path, s.title ?? `Находка ${s.key}`, s.description ?? null,
          s.status ?? 'open', s.created ?? DAYS_AGO(10), s.github_issue_url ?? null],
      );
      ids.set(s.key, r.rows[0]!.id);
    }
  };

  const scan = (env: Record<string, string> = {}) => stale.scanStaleFindings({ env, root });

  beforeAll(async () => {
    const { Pool } = await import('pg');
    const dbUrl = await createTestDatabase(PG_URL, TEST_DB);
    pool = new Pool({ connectionString: dbUrl, max: 2 });
    process.env.DATABASE_URL = dbUrl;
    process.env.DATABASE_SSL = 'false';
    await pool.query('TRUNCATE evo_growth_issues CASCADE');
    root = mkdtempSync(join(tmpdir(), 'evo-stale-pg-'));
    const filler = Array.from({ length: 1000 }, (_, i) => `lib/filler/f${i}.ts`);
    writeFileSync(join(root, 'repo-manifest.json'), JSON.stringify({
      generated_at: new Date().toISOString(), files: [...filler, ...CANARIES, ...PRESENT],
      commit_sha: '0123456789abc', commit_sha_reason: 'ok', walk_ok: true, walk_errors: 0,
      symbols_v: 1, symbols: SYMBOLS,
    }));
    await seed(SEEDS);
    stale = await import('@/lib/agents/evo/stale-findings');
    loop = await import('@/lib/agents/evo/evolution-loop');
  }, 120_000);

  afterAll(async () => {
    await pool?.end();
    const { pool: appPool } = await import('@/lib/db-pool');
    await appPool.end();
    if (root) rmSync(root, { recursive: true, force: true });
    if (PG_URL) await dropTestDatabase(PG_URL, TEST_DB);
  });

  it('(а–к, м, н) по умолчанию: выбор, кандидаты и ни одной записи', async () => {
    const before = await snapshot();
    const s = await scan();
    if (s.mode !== 'dry') throw new Error('ожидался dry');
    expect(s.examined).toBe(EXAMINED.length);
    expect(s.closed).toBe(0);
    expect(s.commit_sha).toBe('0123456789abc');
    expect(s.skipped_reason).toBeNull();
    const byReason = (r: string) => s.sample.filter((x) => x.reason === r).map((x) => keyOf(x.id)).sort();
    expect(byReason('stale_file')).toEqual([...STALE_FILE].sort());
    expect(byReason('stale_symbol')).toEqual(STALE_SYMBOL);
    expect(s.stale_file).toBe(STALE_FILE.length);
    expect(s.stale_symbol).toBe(STALE_SYMBOL.length);
    expect(s.sample.length).toBeLessThanOrEqual(stale.STALE_SAMPLE);
    for (const x of s.sample) {
      expect(x.category).toBe('bug');
      expect(Number.isNaN(Date.parse(x.created_at))).toBe(false);
    }
    expect(s.sample.find((x) => keyOf(x.id) === 'k1')?.cited).toEqual(['createBookingWithLock']);
    expect(await snapshot()).toEqual(before);
  });

  it('(ж) dry — то же; off — кандидаты не считались', async () => {
    const before = await snapshot();
    expect(await scan({ EVO_STALE_CLEANUP: 'dry' })).toMatchObject({ mode: 'dry', stale_file: 4, stale_symbol: 1, closed: 0 });
    expect(await scan({ EVO_STALE_CLEANUP: 'off' })).toEqual({ mode: 'off' });
    expect(await scan({ EVO_STALE_SYMBOLS: 'off' })).toMatchObject({ mode: 'dry', stale_file: 4, stale_symbol: 0 });
    expect(await snapshot()).toEqual(before);
  });

  it.each([
    [{ EVO_STALE_CLEANUP: 'on' }],
    [{ EVO_STALE_SYMBOLS: 'on' }],
    [{ EVO_STALE_CLEANUP: 'on', EVO_STALE_SYMBOLS: 'on' }],
  ])('(з) %j ничего не закрывает', async (env) => {
    const before = await snapshot();
    const s = await scan(env);
    expect(s).toMatchObject({ mode: 'dry', closed: 0, stale_file: 4, stale_symbol: 1 });
    expect(await snapshot()).toEqual(before);
  });

  it('(л) путь крона при пустой очереди open: скан есть, статусы целы', async () => {
    await pool.query(`UPDATE evo_growth_issues SET status = 'suggested' WHERE status = 'open'`);
    const before = await snapshot();
    decisionMock.mockClear();
    const r = await loop.runEvolutionLoop({ staleCleanup: true, root });
    expect(r.processed).toBe(0);
    expect(r.stale).toMatchObject({ mode: 'dry', closed: 0, stale_file: 4, stale_symbol: 1 });
    expect(decisionMock).not.toHaveBeenCalled();
    expect(await snapshot()).toEqual(before);
  });

  it('(л) путь крона с open: цикл переводит open как обычно, кандидаты не тронуты', async () => {
    await seed([{ key: 'live', file_path: 'lib/present.ts', title: 'Живая находка' }]);
    const candidates = [...STALE_FILE, ...STALE_SYMBOL].map((k) => ids.get(k)!);
    const before = (await snapshot()).filter((x) => candidates.includes(x.id));
    decisionMock.mockClear();
    const r = await loop.runEvolutionLoop({ staleCleanup: true, root });
    expect(r.processed).toBe(1);
    expect(r.stale).toMatchObject({ mode: 'dry', closed: 0 });
    expect(decisionMock).toHaveBeenCalledTimes(1);
    const live = (await pool.query<{ status: string }>(`SELECT status FROM evo_growth_issues WHERE id = $1`, [ids.get('live')])).rows[0];
    expect(live?.status).toBe('suggested');
    expect((await snapshot()).filter((x) => candidates.includes(x.id))).toEqual(before);
  });

  it('(л) без параметра (кнопка в админке) — скана нет даже при on', async () => {
    vi.stubEnv('EVO_STALE_CLEANUP', 'on');
    try {
      const before = await snapshot();
      const r = await loop.runEvolutionLoop();
      expect(r).not.toHaveProperty('stale');
      expect(await snapshot()).toEqual(before);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
