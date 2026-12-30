/**
 * Запрос экспорта мест с повтором при обрыве связи (30.12).
 *
 * Дважды за день сборка карты для работы без интернета падала с «fetch failed»
 * на одном пакете из 124: прод в эту минуту сменял сборку. Повторяется только то,
 * что проходит само, — обрыв связи и ответ 5xx. Отказ 4xx возвращается сразу:
 * неверный ключ или адрес повтором не лечится. Последний отказ не глушится.
 */

/** Паузы между попытками: вместе 50 секунд — смена сборки на проде короче. */
export const EXPORT_RETRY_DELAYS_MS: readonly number[] = [5_000, 15_000, 30_000];

export interface ExportAnswer {
  status: number;
  body: Buffer;
}

interface RetryOptions {
  sleep?: (ms: number) => Promise<void>;
  onRetry?: (reason: string, delayMs: number) => void;
}

export async function requestExport(
  ask: () => Promise<ExportAnswer>,
  { sleep = (ms) => new Promise((done) => { setTimeout(done, ms); }), onRetry }: RetryOptions = {},
): Promise<ExportAnswer> {
  for (const delay of EXPORT_RETRY_DELAYS_MS) {
    let reason: string;
    try {
      const answer = await ask();
      if (answer.status < 500) return answer;
      reason = `HTTP ${answer.status}`;
    } catch (err) {
      reason = err instanceof Error ? err.message : String(err);
    }
    onRetry?.(reason, delay);
    await sleep(delay);
  }
  return ask();
}
