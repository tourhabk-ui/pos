/**
 * Писатель памяти «Пульса» (этап 2.1): раз в камчатские сутки — одна строка
 * журнала прогонов с числами строк. Модель не зовётся, на сайте ничего не
 * меняется, никому ничего не отправляется.
 *
 * В память ложится ровно то, что показывает блок: чтение без кэша тем же
 * `readVedarPulse`. Статус `success` и при части отказавших источников:
 * отказ записан кодом в самом снимке, а `partial` трижды подряд дал бы
 * ложную тревогу «агент идёт, но не доводит дело». Не прочиталось ни одно
 * число — `failed` с кодом, снимка нет (§4.0: ноль результатов — отказ).
 *
 * Зовёт роут `/api/cron/vedar-pulse-snapshot` (две ноги: супервизор и
 * суточный workflow, аренда окна в роуте).
 */
import { pool } from '@/lib/db-pool';
import { logAgentRun } from '@/lib/agents/run-logger';
import { kamchatkaToday } from '@/lib/seat-requests/core';
import { readVedarPulse } from '@/lib/agents/pulse/pulse-read';
import { PULSE_AGENT_ID, PULSE_TODAY_SQL, snapshotOf } from '@/lib/agents/pulse/pulse-memory';

export type RememberOutcome =
  /** Снимок за сегодня записан этим прогоном. */
  | { state: 'written'; pulse_date: string; values: number; unread: number }
  /** Снимок за сегодня уже был — ничего не читали и не писали. */
  | { state: 'already_today'; pulse_date: string }
  /** Не записан: чтение не прошло, чисел нет или журнал отказал. */
  | { state: 'not_written'; pulse_date: string; code: string };

const codeOf = (err: unknown): string =>
  typeof err === 'object' && err !== null && 'code' in err && typeof (err as { code: unknown }).code === 'string'
    ? (err as { code: string }).code
    : 'нет SQLSTATE';

/** Записать снимок, если за сегодня его ещё нет. */
export async function rememberPulseIfDue(nowMs: number = Date.now()): Promise<RememberOutcome> {
  const pulse_date = kamchatkaToday(nowMs);
  const started = new Date(nowMs);
  // Длительность — по настоящим часам, а не от `nowMs`: подставленное «сейчас»
  // (проверка на настоящей базе) дало бы длительность в недели, а колонка
  // duration_ms — INT (до 24,8 суток) и отказала бы записью (22003).
  const clockStart = Date.now();
  const elapsed = () => Date.now() - clockStart;

  try {
    const hit = await pool.query(PULSE_TODAY_SQL, [PULSE_AGENT_ID, pulse_date]);
    if (hit.rows.length > 0) return { state: 'already_today', pulse_date };
  } catch (err) {
    const code = codeOf(err);
    console.error('[vedar-pulse] проверка «за сегодня уже есть» не прошла', code);
    return { state: 'not_written', pulse_date, code };
  }

  const failed = async (code: string, skip_reason: string): Promise<RememberOutcome> => {
    await logAgentRun({
      agent_id: 'vedar-pulse',
      status: 'failed',
      started_at: started,
      duration_ms: elapsed(),
      items_processed: 0,
      error_msg: code,
      metadata: { skip_reason },
    });
    return { state: 'not_written', pulse_date, code };
  };

  let read: Awaited<ReturnType<typeof readVedarPulse>>;
  try {
    read = await readVedarPulse(nowMs);
  } catch (err) {
    const code = codeOf(err);
    console.error('[vedar-pulse] пульс для памяти не прочитан', code);
    return failed(code, 'pulse_unread');
  }

  const values = read.signals.filter((s) => s.value !== null).length;
  if (values === 0) return failed('no_values', 'no_values');

  // «Перепись без входа» — честное «судить не о чем», а не отказ источника.
  const unread = read.unavailable.filter((u) => u.code !== 'no_rows').length;
  const logged = await logAgentRun({
    agent_id: 'vedar-pulse',
    status: 'success',
    started_at: started,
    duration_ms: elapsed(),
    items_processed: values,
    items_created: 1,
    errors_count: unread,
    metadata: { ...snapshotOf(read, pulse_date) },
  });
  if (!logged) return { state: 'not_written', pulse_date, code: 'log_failed' };
  return { state: 'written', pulse_date, values, unread };
}
