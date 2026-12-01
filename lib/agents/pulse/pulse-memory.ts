/**
 * Память «Пульса» (этап 2.1): форма суточного снимка, запросы к журналу и
 * сторона «тогда» для приговора. Чистый модуль, без пула: SQL — строками,
 * исполняют их `pulse-read.ts` (читатель) и `pulse-write.ts` (писатель).
 * Клиент панели его не импортирует.
 *
 * Где лежит память. Миграции нет: снимок — одна строка `agent_run_history`
 * за камчатские сутки, `agent_id = 'vedar-pulse'`, `status = 'success'`,
 * в `metadata` — только числа и коды отказов:
 *   { v: 1, pulse_date, measured_at, signals: { [ключ]: {primary, guard} | {code} } }
 * Подписей, частей, ключей агентов и текстов в снимке нет.
 *
 * Сравнение — живое число против снимка за день «сегодня минус 7» по
 * Камчатке. На экране судится ровно то, что видно в колонках «Число» и
 * «7 дней назад». Окна скользят от момента замера: снимок пишется в первый
 * час суток, а блок открывают в любое время, поэтому окна событий могут
 * делить несколько часов. Общие события делают тест осторожнее, а не смелее:
 * ложного «лучше» они не дают. Правило `windows_overlap` приговора здесь не
 * срабатывает (разрыв по датам — ровно 7 суток); оно для этапа 5.
 *
 * Две записи за одну дату (стык окон двух планировщиков) безвредны: читатель
 * берёт раннюю.
 * Сторож: tests/unit/vedar-pulse.test.ts, tests/integration/vedar-pulse.pg.test.ts.
 */
import { kamchatkaToday } from '@/lib/seat-requests/core';
import { judgeChange, type AbsentWhy, type VerdictSide } from '@/lib/agents/pulse/verdict';
import {
  PULSE_JUDGE,
  type PulseFailure,
  type PulseKey,
  type PulseMemoryInfo,
  type PulsePast,
  type PulseSignal,
} from '@/lib/agents/pulse/pulse';

/** agent_id строк памяти в журнале прогонов. */
export const PULSE_AGENT_ID = 'vedar-pulse';

/** Версия формы снимка: другая — снимок не читается («не смог проверить»). */
export const SNAPSHOT_VERSION = 1;

/** На сколько суток назад смотрит колонка. */
export const PAST_DAYS = 7;

/**
 * Память одним запросом: самая ранняя дата, время последнего снимка и снимок
 * за нужный день (ранний из двух, если их два). Без строк — одна строка из
 * NULL. $1 — agent_id, $2 — день «тогда».
 */
export const PULSE_MEMORY_SQL = `
SELECT MIN(h.metadata->>'pulse_date') AS first_date,
       MAX(h.ended_at)                AS last_at,
       (ARRAY_AGG(h.metadata ORDER BY h.ended_at ASC)
          FILTER (WHERE h.metadata->>'pulse_date' = $2))[1] AS past
  FROM agent_run_history h
 WHERE h.agent_id = $1 AND h.status = 'success' AND h.metadata ? 'pulse_date'`;

/** Снимок за сегодня уже есть? $1 — agent_id, $2 — сегодня по Камчатке. */
export const PULSE_TODAY_SQL = `
SELECT 1 AS hit
  FROM agent_run_history
 WHERE agent_id = $1 AND status = 'success' AND metadata->>'pulse_date' = $2
 LIMIT 1`;

export type SnapshotEntry = { primary: number; guard: number | null } | { code: string };

export interface PulseSnapshot {
  v: typeof SNAPSHOT_VERSION;
  pulse_date: string;
  measured_at: string;
  signals: Partial<Record<PulseKey, SnapshotEntry>>;
}

/** Что прочитано из памяти. */
export type PulseMemoryRead =
  | { state: 'read'; first_date: string | null; last_at: string | null; past: unknown }
  | { state: 'failed'; code: string };

/** День «тогда»: сегодня по Камчатке минус семь суток. */
export function pastDateOf(nowMs: number): string {
  return kamchatkaToday(nowMs - PAST_DAYS * 86_400_000);
}

/**
 * Снимок из прочитанного «Пульса»: у строки с числом — главное число и пара,
 * у непрочитанной — код отказа. Ничего, кроме чисел и кодов.
 */
export function snapshotOf(
  read: { signals: readonly PulseSignal[]; unavailable: readonly PulseFailure[]; measured_at: string },
  pulseDate: string,
): PulseSnapshot {
  const codeOf = new Map(read.unavailable.map((u) => [u.source, u.code]));
  const signals: Partial<Record<PulseKey, SnapshotEntry>> = {};
  for (const s of read.signals) {
    signals[s.key] = s.value
      ? { primary: s.value.primary, guard: s.value.guard ?? null }
      : { code: codeOf.get(s.key) ?? 'compute_error' };
  }
  return { v: SNAPSHOT_VERSION, pulse_date: pulseDate, measured_at: read.measured_at, signals };
}

const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

/**
 * Снимок из журнала — проверками типов. Другая версия, число строкой,
 * отрицательное или дробное — null: такой снимок не читается, и это не ноль.
 */
export function parseSnapshot(raw: unknown): PulseSnapshot | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const o = raw as Record<string, unknown>;
  if (o.v !== SNAPSHOT_VERSION || !isDate(o.pulse_date) || typeof o.measured_at !== 'string') return null;
  if (typeof o.signals !== 'object' || o.signals === null) return null;
  const signals: Partial<Record<PulseKey, SnapshotEntry>> = {};
  for (const [key, entry] of Object.entries(o.signals as Record<string, unknown>)) {
    // Ключ, которого больше нет, не мешает остальным. Только свои ключи
    // словаря: `in` пропустил бы и `__proto__`, `toString` и прочее унаследованное.
    if (!Object.prototype.hasOwnProperty.call(PULSE_JUDGE, key)) continue;
    if (typeof entry !== 'object' || entry === null) return null;
    const e = entry as Record<string, unknown>;
    if ('code' in e) {
      if (typeof e.code !== 'string') return null;
      signals[key as PulseKey] = { code: e.code };
      continue;
    }
    if (!isCount(e.primary) || !(e.guard === null || isCount(e.guard))) return null;
    signals[key as PulseKey] = { primary: e.primary, guard: e.guard };
  }
  return { v: SNAPSHOT_VERSION, pulse_date: o.pulse_date, measured_at: o.measured_at, signals };
}

/** Время из драйвера (Date у timestamptz) или строкой → ISO; не время — исключение. */
function isoOf(raw: unknown): string | null {
  if (raw === null) return null;
  const ms = raw instanceof Date ? raw.getTime() : typeof raw === 'string' ? Date.parse(raw) : NaN;
  if (!Number.isFinite(ms)) throw new Error('last_at не время');
  return new Date(ms).toISOString();
}

/** Строка памяти из базы → прочитанное. Не та форма — исключение (у читателя — compute_error). */
export function memoryReadOf(rows: readonly unknown[]): PulseMemoryRead {
  const row = rows[0];
  if (rows.length !== 1 || typeof row !== 'object' || row === null) {
    throw new Error(`память вернула ${rows.length} строк вместо одной`);
  }
  const r = row as Record<string, unknown>;
  const first = r.first_date ?? null;
  if (first !== null && !isDate(first)) throw new Error('first_date не дата');
  return { state: 'read', first_date: first, last_at: isoOf(r.last_at ?? null), past: r.past ?? null };
}

/** Сторона «тогда» строки `key`. */
export function pastSideOf(
  key: PulseKey,
  memory: PulseMemoryRead,
  pastDate: string,
): { side: VerdictSide; value: { primary: number; guard: number | null } | null } {
  const absent = (why: AbsentWhy, code: string | null = null) =>
    ({ side: { kind: 'absent', date: pastDate, why, code } as VerdictSide, value: null });
  if (memory.state === 'failed') return absent('memory_unread', memory.code);
  if (memory.first_date === null || memory.first_date > pastDate) return absent('memory_young');
  if (memory.past === null || memory.past === undefined) return absent('no_snapshot');
  const snap = parseSnapshot(memory.past);
  if (!snap) return absent('not_read', 'compute_error');
  const entry = snap.signals[key];
  if (!entry) return absent('row_new');
  if ('code' in entry) return absent('not_read', entry.code);
  return {
    side: { kind: 'measured', date: pastDate, k: entry.primary, n: entry.guard },
    value: { primary: entry.primary, guard: entry.guard },
  };
}

/** Сведения о памяти для подписи под таблицей. */
export function memoryInfoOf(memory: PulseMemoryRead, pastDate: string): PulseMemoryInfo {
  if (memory.state === 'failed') return { state: 'failed', past_date: pastDate, code: memory.code };
  return { state: 'read', past_date: pastDate, first_date: memory.first_date, last_snapshot_at: memory.last_at };
}

/**
 * Колонка «7 дней назад» и приговор каждой строке. Сторона «сейчас» — живое
 * число и пара или `not_read` с кодом отказа источника (`no_rows` — перепись
 * без входа).
 */
export function withPast(
  signals: readonly PulseSignal[],
  memory: PulseMemoryRead,
  nowMs: number,
  unavailable: readonly PulseFailure[] = [],
): PulseSignal[] {
  const today = kamchatkaToday(nowMs);
  const pastDate = pastDateOf(nowMs);
  const codeNow = new Map(unavailable.map((u) => [u.source, u.code]));
  return signals.map((s) => {
    const then = pastSideOf(s.key, memory, pastDate);
    const spec = PULSE_JUDGE[s.key];
    let verdict: PulsePast['verdict'] = null;
    if (spec.judged) {
      const now: VerdictSide = s.value
        ? { kind: 'measured', date: today, k: s.value.primary, n: s.value.guard ?? null }
        : { kind: 'absent', date: today, why: 'not_read', code: codeNow.get(s.key) ?? null };
      verdict = judgeChange(then.side, now, spec.rule);
    }
    const past: PulsePast = {
      date: pastDate,
      value: then.value,
      missing: then.side.kind === 'absent' ? then.side.why : null,
      code: then.side.kind === 'absent' ? then.side.code : null,
      verdict,
    };
    return { ...s, past };
  });
}
