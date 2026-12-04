/**
 * Чтение «Пульса Ведара» из БД. Отдельный модуль, чтобы клиент панели
 * импортировал типы и форматтеры из pulse.ts без попадания db-pool в бандл
 * («Can't resolve 'dns'»).
 *
 * По образцу счётчиков агентов (#3970):
 *  - один клиент пула, транзакция READ ONLY и SET LOCAL statement_timeout —
 *    потолок только у этих запросов, пул и SOS не затронуты;
 *  - каждый источник — свой запрос под своей точкой сохранения: нет таблицы
 *    (42P01) или таймаут (57014) — «нет данных» только у этой строки;
 *  - ошибка разбора строк источника — `compute_error` только у него, не 500;
 *  - результат кэшируется на сервере на 10 минут; «обновить» с fresh=1
 *    читает заново не чаще раза в минуту.
 *
 * Две строки этапа 2.3 читаются из GitHub (`pulse-github.ts`): запрос
 * стартует до соединения с базой и ждётся после COMMIT и возврата клиента —
 * сеть не держит соединение пула. Отказ GitHub — «нет данных» у своей строки.
 *
 * Последний запрос — память (этап 2.1, `pulse-memory.ts`): снимок за день
 * «сегодня минус 7» из журнала прогонов, под той же точкой сохранения. Отказ
 * памяти — подпись «Память не прочитана (код)» под таблицей и «не смог
 * проверить» в колонке; числа строк те же, 500 нет.
 *
 * Перепись сезонов туров читает названия туров и компаний с витрины. В сигнал
 * идут только два числа: строки переписи живут в одной функции и в кэш не
 * попадают.
 */
import type { PoolClient } from 'pg';
import { pool } from '@/lib/db-pool';
import { TOUR_SEASON_CENSUS_SQL, buildSeasonCensus, type SeasonCensusRow } from '@/lib/tours/season-census';
import { kamchatkaToday } from '@/lib/seat-requests/core';
import {
  PULSE_PARSERS,
  PULSE_SOURCES,
  PULSE_STATEMENT_TIMEOUT_MS,
  seasonValue,
  signalOf,
  sortPulseSignals,
  withTrafficGuard,
  type PulseFailure,
  type PulseKey,
  type PulseMemoryInfo,
  type PulseSignal,
  type PulseSourceSpec,
  type PulseValue,
} from '@/lib/agents/pulse/pulse';
import { readPulseGitHub } from '@/lib/agents/pulse/pulse-github';
import {
  PULSE_AGENT_ID,
  PULSE_MEMORY_SQL,
  memoryInfoOf,
  memoryReadOf,
  pastDateOf,
  withPast,
  type PulseMemoryRead,
} from '@/lib/agents/pulse/pulse-memory';

export const PULSE_CACHE_TTL_MS = 10 * 60_000;
export const PULSE_FRESH_MIN_MS = 60_000;

export interface PulseReadResult {
  /** Семь строк, уже в порядке показа, с колонкой «7 дней назад». */
  signals: PulseSignal[];
  unavailable: PulseFailure[];
  measured_at: string;
  /** Память: прочитана (с какого дня, последний снимок) или код отказа. */
  memory: PulseMemoryInfo;
}

const SAVEPOINT = 'vedar_pulse_source';

const codeOf = (err: unknown): string =>
  typeof err === 'object' && err !== null && 'code' in err && typeof (err as { code: unknown }).code === 'string'
    ? (err as { code: string }).code
    : 'нет SQLSTATE';

/**
 * Запрос под точкой сохранения: отказ одного источника не обрывает
 * транзакцию. Если не откатилась и сама точка — соединение мёртвое,
 * пробрасываем (роут отдаст 500, панель покажет «Пульс недоступен»).
 * Не экспортируется: текст запроса — только из PULSE_SOURCES и переписи.
 */
async function isolated(client: PoolClient, sql: string, params: unknown[]): Promise<{ rows: unknown[] } | { code: string }> {
  await client.query(`SAVEPOINT ${SAVEPOINT}`);
  try {
    const r = await client.query(sql, params);
    await client.query(`RELEASE SAVEPOINT ${SAVEPOINT}`);
    return { rows: r.rows as unknown[] };
  } catch (err) {
    await client.query(`ROLLBACK TO SAVEPOINT ${SAVEPOINT}`);
    return { code: codeOf(err) };
  }
}

/** Значение источника, `no_rows` (перепись без входа) или код отказа. */
type SourceOutcome = { value: PulseValue } | { code: string };

/**
 * Перепись сезонов: запрос в той же транзакции и под тем же таймаутом, разбор
 * чистой функцией переписи. Наружу — только два числа.
 */
async function readSeasons(client: PoolClient, nowMs: number): Promise<SourceOutcome> {
  const r = await isolated(client, TOUR_SEASON_CENSUS_SQL, []);
  if ('code' in r) return { code: r.code };
  let value: PulseValue | null;
  try {
    const census = buildSeasonCensus(r.rows as SeasonCensusRow[], kamchatkaToday(nowMs));
    value = seasonValue({ tours_total: census.tours_total, accepts_any_date_total: census.accepts_any_date_total });
  } catch (err) {
    console.error('[vedar-pulse] перепись сезонов не разобрана', err instanceof Error ? err.name : 'ошибка');
    return { code: 'compute_error' };
  }
  return value === null ? { code: 'no_rows' } : { value };
}

/** Память под своей точкой сохранения: отказ — код, остальные строки целы. */
async function readMemory(client: PoolClient, pastDate: string): Promise<PulseMemoryRead> {
  const r = await isolated(client, PULSE_MEMORY_SQL, [PULSE_AGENT_ID, pastDate]);
  if ('code' in r) return { state: 'failed', code: r.code };
  try {
    return memoryReadOf(r.rows);
  } catch (err) {
    console.error('[vedar-pulse] память не разобрана', err instanceof Error ? err.name : 'ошибка');
    return { state: 'failed', code: 'compute_error' };
  }
}

async function readSource(client: PoolClient, spec: PulseSourceSpec, nowMs: number): Promise<SourceOutcome> {
  if (spec.kind === 'season') return readSeasons(client, nowMs);
  if (spec.kind === 'github') return { code: 'compute_error' }; // строки GitHub читаются вне транзакции
  const parse = PULSE_PARSERS[spec.key as keyof typeof PULSE_PARSERS];
  if (!spec.sql || !parse) return { code: 'compute_error' };
  const r = await isolated(client, spec.sql, spec.params());
  if ('code' in r) return { code: r.code };
  let value: PulseValue | null;
  try {
    value = parse(r.rows, nowMs);
  } catch (err) {
    console.error('[vedar-pulse] строки источника не разобраны', spec.key, err instanceof Error ? err.name : 'ошибка');
    return { code: 'compute_error' };
  }
  return value === null ? { code: 'no_rows' } : { value };
}

export async function readVedarPulse(nowMs: number = Date.now()): Promise<PulseReadResult> {
  // GitHub — до соединения с базой: сеть идёт параллельно и не держит клиента пула.
  // readPulseGitHub не бросает: отказ — код у своей строки.
  const github = readPulseGitHub(nowMs);
  const pastDate = pastDateOf(nowMs);
  const { outcomes, memory } = await readDatabase(nowMs, pastDate);
  const gh = await github;

  const unavailable: PulseFailure[] = [];
  const signals: PulseSignal[] = [];
  for (const spec of PULSE_SOURCES) {
    const outcome = spec.kind === 'github' ? gh[spec.key as 'hands' | 'owner_github'] : outcomes.get(spec.key);
    if (outcome && 'value' in outcome) {
      signals.push(signalOf(spec, outcome.value));
    } else {
      signals.push(signalOf(spec, null));
      unavailable.push({ source: spec.key, code: outcome?.code ?? 'compute_error' });
    }
  }
  if (unavailable.length > 0) {
    console.error('[vedar-pulse] источники не прочитаны', unavailable.map((u) => `${u.source}:${u.code}`).join(', '));
  }
  if (memory.state === 'failed') console.error('[vedar-pulse] память не прочитана', memory.code);
  const judged = withPast(withTrafficGuard(signals), memory, nowMs, unavailable);
  return {
    signals: sortPulseSignals(judged),
    unavailable,
    measured_at: new Date(nowMs).toISOString(),
    memory: memoryInfoOf(memory, pastDate),
  };
}

/** Источники из базы и память — одной транзакцией READ ONLY. */
async function readDatabase(
  nowMs: number,
  pastDate: string,
): Promise<{ outcomes: Map<PulseKey, SourceOutcome>; memory: PulseMemoryRead }> {
  const client = await pool.connect();
  let fatal: Error | undefined;
  try {
    await client.query('BEGIN READ ONLY');
    await client.query(`SET LOCAL statement_timeout = ${PULSE_STATEMENT_TIMEOUT_MS}`);

    const outcomes = new Map<PulseKey, SourceOutcome>();
    for (const spec of PULSE_SOURCES) {
      if (spec.kind === 'github') continue;
      outcomes.set(spec.key, await readSource(client, spec, nowMs));
    }
    const memory = await readMemory(client, pastDate);
    await client.query('COMMIT');
    return { outcomes, memory };
  } catch (err) {
    fatal = err instanceof Error ? err : new Error(String(err));
    try {
      await client.query('ROLLBACK');
    } catch (rbErr) {
      console.error('[vedar-pulse] ROLLBACK не прошёл', codeOf(rbErr));
    }
    throw err;
  } finally {
    // Сломанное соединение не возвращаем в общий пул.
    client.release(fatal);
  }
}

let cache: { at: number; value: PulseReadResult } | null = null;
let inflight: Promise<PulseReadResult> | null = null;

/** Сброс кэша — только для тестов. */
export function resetVedarPulseCache(): void {
  cache = null;
  inflight = null;
}

/**
 * Кэш на 10 минут: панель открыта в нескольких вкладках — БД читается один раз.
 * fresh — ручное «обновить»: заново, но не чаще PULSE_FRESH_MIN_MS.
 */
export async function readVedarPulseCached(
  opts: { fresh?: boolean; now?: number } = {},
): Promise<{ value: PulseReadResult; cached: boolean }> {
  const now = opts.now ?? Date.now();
  if (cache) {
    const age = now - cache.at;
    const ttl = opts.fresh ? PULSE_FRESH_MIN_MS : PULSE_CACHE_TTL_MS;
    if (age >= 0 && age < ttl) return { value: cache.value, cached: true };
  }
  if (!inflight) {
    inflight = readVedarPulse(now)
      .then((value) => {
        cache = { at: now, value };
        return value;
      })
      .finally(() => { inflight = null; });
  }
  return { value: await inflight, cached: false };
}
