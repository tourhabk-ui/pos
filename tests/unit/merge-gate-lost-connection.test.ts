/**
 * Будильник merge-gate и перезапуск прода при выкате.
 *
 * 31.12 запрос дважды за час попал на перезапуск сайта и покрасил проверку PR,
 * к которому сбой отношения не имел. Повторяется только вызов, который до прода
 * не дошёл; принятый без ответа и любой ответ не повторяются.
 *
 * Сторож исполняет сам шаг workflow в bash с подменёнными curl и sleep.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { load } from 'js-yaml';

const FILE = join(process.cwd(), '.github/workflows/volcano-merge-gate.yml');
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

interface GateJob { 'timeout-minutes': number; steps: Array<{ run: string }> }
const job = (load(readFileSync(FILE, 'utf-8')) as { jobs: { gate: GateJob } }).jobs.gate;

const OK = '{"success":true,"status":"completed","run_logged":true}';

/** Ответы curl по порядку: 'down' — не подключились, 'hung' — приняли и молчат, иначе HTTP-код и тело. */
function runStep(answers: Array<'down' | 'hung' | [string, string]>) {
  const dir = mkdtempSync(join(tmpdir(), 'gate-'));
  dirs.push(dir);
  answers.forEach((a, i) => writeFileSync(join(dir, `answer-${i + 1}`), typeof a === 'string' ? a : `${a[0]}\n${a[1]}`));
  writeFileSync(join(dir, 'curl'), `#!/bin/bash
echo call >> "${dir}/calls"
N=$(wc -l < "${dir}/calls" | tr -d ' ')
A="${dir}/answer-$N"
if [ "$(head -1 "$A")" = "down" ]; then printf '000 0.000000'; exit 28; fi
if [ "$(head -1 "$A")" = "hung" ]; then printf '000 0.041200'; exit 28; fi
while [ $# -gt 0 ]; do if [ "$1" = "-o" ]; then OUT="$2"; fi; shift; done
tail -n +2 "$A" > "$OUT"
printf '%s 0.041200' "$(head -1 "$A")"
`);
  writeFileSync(join(dir, 'sleep'), '#!/bin/bash\nexit 0\n');
  for (const f of ['curl', 'sleep']) chmodSync(join(dir, f), 0o755);
  const res = spawnSync('bash', ['-e', '-c', job.steps[0].run.replaceAll('/tmp/gate_resp.json', join(dir, 'resp.json'))], {
    encoding: 'utf-8',
    timeout: 20_000,
    env: { NODE_ENV: 'test', PATH: `${dir}:${process.env.PATH ?? ''}`, CRON_SECRET: 'test', PR_NUMBER: '1', GITHUB_EVENT_NAME: 'pull_request' },
  });
  const log = join(dir, 'calls');
  return { code: res.status, out: res.stdout, calls: existsSync(log) ? readFileSync(log, 'utf-8').trim().split('\n').length : 0 };
}

describe('merge-gate: повторяется только вызов, не дошедший до прода', () => {
  it('ответил с первого раза — вызов один', () => {
    expect(runStep([['200', OK]])).toMatchObject({ code: 0, calls: 1 });
  });

  it('прод перезапускался и поднялся — зелёный, и пропуск назван', () => {
    const r = runStep(['down', 'down', ['200', OK]]);
    expect(r).toMatchObject({ code: 0, calls: 3 });
    expect(r.out).toContain('К проду не подключиться (попытка 2 из 4, curl 28)');
  });

  it('не поднялся за четыре попытки — красный, пятой нет', () => {
    const r = runStep(['down', 'down', 'down', 'down', ['200', OK]]);
    expect(r).toMatchObject({ code: 1, calls: 4 });
    expect(r.out).toContain('к проду не подключиться, 4 попытки');
  });

  it('принял запрос и молчит — красный без повтора: оценка может ещё идти', () => {
    const r = runStep(['hung', ['200', OK]]);
    expect(r).toMatchObject({ code: 1, calls: 1 });
    expect(r.out).toContain('прод принял запрос и не ответил');
  });

  it('«не дошёл» судится по готовности соединения вместе с TLS: до неё запрос не отправлен', () => {
    // Настоящий curl при обрыве на TLS даёт time_connect > 0 и time_pretransfer = 0.
    expect(job.steps[0].run).toContain('-w "%{http_code} %{time_pretransfer}"');
  });

  it('плохой ответ прода не повторяется и остаётся красным', () => {
    expect(runStep([['500', '{}'], ['200', OK]])).toMatchObject({ code: 1, calls: 1 });
    expect(runStep([['200', '{"success":false,"status":"partial"}'], ['200', OK]])).toMatchObject({ code: 1, calls: 1 });
  });

  it('три неудачных подключения и полный вызов укладываются в предел задачи', () => {
    const run = job.steps[0].run;
    const num = (re: RegExp) => Number(run.match(re)?.[1]);
    const worst = 3 * (num(/--connect-timeout (\d+)/) + num(/sleep (\d+)/)) + num(/--max-time (\d+)/);
    expect(worst).toBeLessThan(job['timeout-minutes'] * 60);
  });
});
