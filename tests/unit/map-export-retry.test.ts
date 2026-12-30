/** Обрыв связи на одном пакете не роняет сборку карты, а настоящий отказ не прячется (30.12). */
import { describe, it, expect } from 'vitest';
import { requestExport, EXPORT_RETRY_DELAYS_MS, type ExportAnswer } from '@/lib/map/export-request';

const answer = (status: number): ExportAnswer => ({ status, body: Buffer.from('{}') });

async function run(script: Array<number | Error>) {
  const waits: number[] = [];
  const reasons: string[] = [];
  let calls = 0;
  const result = requestExport(async () => {
    const step = script[Math.min(calls, script.length - 1)]!;
    calls += 1;
    if (step instanceof Error) throw step;
    return answer(step);
  }, { sleep: async (ms) => { waits.push(ms); }, onRetry: (reason) => reasons.push(reason) });
  const outcome = await result.then((a) => a.status, (e: Error) => e.message);
  return { outcome, calls, waits, reasons };
}

describe('повтор запроса экспорта мест', () => {
  it('обрыв и 502 повторяются, причина названа', async () => {
    expect(await run([new Error('fetch failed'), 502, 200])).toEqual({
      outcome: 200, calls: 3, waits: EXPORT_RETRY_DELAYS_MS.slice(0, 2), reasons: ['fetch failed', 'HTTP 502'],
    });
  });

  it('удачный ответ и отказ 4xx — без повтора', async () => {
    expect(await run([200])).toMatchObject({ outcome: 200, calls: 1, waits: [] });
    expect(await run([401, 200])).toMatchObject({ outcome: 401, calls: 1, waits: [] });
  });

  it('связи нет совсем — отказ доходит до сборки', async () => {
    expect(await run([new Error('fetch failed')])).toMatchObject({ outcome: 'fetch failed', calls: EXPORT_RETRY_DELAYS_MS.length + 1 });
    expect(await run([503])).toMatchObject({ outcome: 503, calls: EXPORT_RETRY_DELAYS_MS.length + 1 });
  });
});
