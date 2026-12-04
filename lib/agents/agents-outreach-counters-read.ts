/**
 * Чтение счётчиков из БД. Отдельный модуль, чтобы клиент панели
 * мог импортировать форматтеры из agents-outreach-counters.ts
 * без попадания db-pool в бандл («Can't resolve 'dns'»).
 *
 * Ревью свежим взглядом #3970:
 *  - один клиент пула, транзакция READ ONLY и SET LOCAL statement_timeout —
 *    потолок только у этих запросов, пул и SOS не затронуты (db-pool.ts);
 *  - каждый источник — свой запрос под своей точкой сохранения: нет таблицы
 *    (42P01) или таймаут (57014) — «нет данных» только у этого агента;
 *  - результат кэшируется на сервере на 5 минут; «обновить» с fresh=1
 *    читает заново не чаще раза в 30 секунд.
 */
import type { PoolClient } from 'pg';
import { pool } from '@/lib/db-pool';
import {
  COUNTERS_STATEMENT_TIMEOUT_MS,
  DELIVERY_SOURCES,
  RUNS_SQL,
  joinCounters,
  parseDeliveryRow,
  parseRunRows,
  type AgentCounterRow,
  type DeliveryMetric,
  type RawRunRow,
  type RunMetricRow,
} from '@/lib/agents/agents-outreach-counters';

export const COUNTERS_CACHE_TTL_MS = 5 * 60_000;
export const COUNTERS_FRESH_MIN_MS = 30_000;

export interface SourceFailure {
  /** 'runs' или ключ реестра. */
  source: string;
  /** SQLSTATE; текст ошибки наружу не отдаём. */
  code: string;
}

export interface CountersReadResult {
  items: AgentCounterRow[];
  runs_available: boolean;
  unavailable: SourceFailure[];
  measured_at: string;
}

const SAVEPOINT = 'agents_counters_source';

const codeOf = (err: unknown): string =>
  typeof err === 'object' && err !== null && 'code' in err && typeof (err as { code: unknown }).code === 'string'
    ? (err as { code: string }).code
    : 'нет SQLSTATE';

/**
 * Запрос под точкой сохранения: отказ одного источника не обрывает
 * транзакцию. Если не откатилась и сама точка — соединение мёртвое,
 * пробрасываем (роут отдаст 500, панель покажет ошибку).
 */
async function isolated<T>(client: PoolClient, sql: string): Promise<{ rows: T[] } | { code: string }> {
  await client.query(`SAVEPOINT ${SAVEPOINT}`);
  try {
    const r = await client.query(sql);
    await client.query(`RELEASE SAVEPOINT ${SAVEPOINT}`);
    return { rows: r.rows as T[] };
  } catch (err) {
    await client.query(`ROLLBACK TO SAVEPOINT ${SAVEPOINT}`);
    return { code: codeOf(err) };
  }
}

export async function readAgentsOutreachCounters(): Promise<CountersReadResult> {
  const client = await pool.connect();
  let fatal: Error | undefined;
  try {
    await client.query('BEGIN READ ONLY');
    await client.query(`SET LOCAL statement_timeout = ${COUNTERS_STATEMENT_TIMEOUT_MS}`);

    const unavailable: SourceFailure[] = [];
    let runs: Map<string, RunMetricRow> | null = null;
    const r = await isolated<RawRunRow>(client, RUNS_SQL);
    if ('rows' in r) runs = parseRunRows(r.rows);
    else unavailable.push({ source: 'runs', code: r.code });

    const delivered = new Map<string, DeliveryMetric>();
    const failed = new Map<string, string>();
    for (const [key, spec] of Object.entries(DELIVERY_SOURCES)) {
      const d = await isolated<{ d7: number | string | null; d30: number | string | null }>(client, spec.sql);
      if ('rows' in d) delivered.set(key, parseDeliveryRow(d.rows[0]));
      else {
        failed.set(key, d.code);
        unavailable.push({ source: key, code: d.code });
      }
    }
    await client.query('COMMIT');

    if (unavailable.length > 0) {
      console.error('[agents-counters] источники не прочитаны', unavailable.map((u) => `${u.source}:${u.code}`).join(', '));
    }
    return {
      items: joinCounters(runs, delivered, failed),
      runs_available: runs !== null,
      unavailable,
      measured_at: new Date().toISOString(),
    };
  } catch (err) {
    fatal = err instanceof Error ? err : new Error(String(err));
    try {
      await client.query('ROLLBACK');
    } catch (rbErr) {
      console.error('[agents-counters] ROLLBACK не прошёл', codeOf(rbErr));
    }
    throw err;
  } finally {
    // Сломанное соединение не возвращаем в общий пул.
    client.release(fatal);
  }
}

let cache: { at: number; value: CountersReadResult } | null = null;
let inflight: Promise<CountersReadResult> | null = null;

/** Сброс кэша — только для тестов. */
export function resetAgentsCountersCache(): void {
  cache = null;
  inflight = null;
}

/**
 * Кэш на 5 минут: панель открыта в нескольких вкладках — БД читается один раз.
 * fresh — ручное «обновить»: заново, но не чаще COUNTERS_FRESH_MIN_MS.
 */
export async function readAgentsOutreachCountersCached(
  opts: { fresh?: boolean; now?: number } = {},
): Promise<{ value: CountersReadResult; cached: boolean }> {
  const now = opts.now ?? Date.now();
  if (cache) {
    const age = now - cache.at;
    const ttl = opts.fresh ? COUNTERS_FRESH_MIN_MS : COUNTERS_CACHE_TTL_MS;
    if (age >= 0 && age < ttl) return { value: cache.value, cached: true };
  }
  if (!inflight) {
    inflight = readAgentsOutreachCounters()
      .then((value) => {
        cache = { at: now, value };
        return value;
      })
      .finally(() => { inflight = null; });
  }
  return { value: await inflight, cached: false };
}
