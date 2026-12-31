/**
 * Будильник merge-gate и перезапуск прода при выкате.
 *
 * 31.12 запрос дважды за час попал на перезапуск сайта, остался без ответа и
 * покрасил проверку PR, к которому сбой отношения не имел. Обрыв связи
 * повторяется один раз; ответ прода, даже плохой, не повторяется.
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

/** Ответы curl по порядку: 'lost' — обрыв (код 28), иначе HTTP-код и тело. */
function runStep(answers: Array<'lost' | [string, string]>) {
  const dir = mkdtempSync(join(tmpdir(), 'gate-'));
  dirs.push(dir);
  answers.forEach((a, i) => writeFileSync(join(dir, `answer-${i + 1}`), a === 'lost' ? 'lost' : `${a[0]}\n${a[1]}`));
  writeFileSync(join(dir, 'curl'), `#!/bin/bash
echo call >> "${dir}/calls"
N=$(wc -l < "${dir}/calls" | tr -d ' ')
A="${dir}/answer-$N"
if [ "$(head -1 "$A")" = "lost" ]; then printf 000; exit 28; fi
while [ $# -gt 0 ]; do if [ "$1" = "-o" ]; then OUT="$2"; fi; shift; done
tail -n +2 "$A" > "$OUT"
printf '%s' "$(head -1 "$A")"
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

describe('merge-gate: обрыв связи повторяется один раз', () => {
  it('ответил с первого раза — вызов один', () => {
    expect(runStep([['200', OK]])).toMatchObject({ code: 0, calls: 1 });
  });

  it('обрыв, затем ответ — зелёный, и обрыв назван', () => {
    const r = runStep(['lost', ['200', OK]]);
    expect(r).toMatchObject({ code: 0, calls: 2 });
    expect(r.out).toContain('Прод не ответил (попытка 1 из 2)');
  });

  it('два обрыва подряд — красный, третьей попытки нет', () => {
    const r = runStep(['lost', 'lost', ['200', OK]]);
    expect(r).toMatchObject({ code: 1, calls: 2 });
    expect(r.out).toContain('прод не ответил дважды');
  });

  it('плохой ответ прода не повторяется и остаётся красным', () => {
    expect(runStep([['500', '{}'], ['200', OK]])).toMatchObject({ code: 1, calls: 1 });
    expect(runStep([['200', '{"success":false,"status":"partial"}'], ['200', OK]])).toMatchObject({ code: 1, calls: 1 });
  });

  it('две попытки с паузой укладываются в предел задачи', () => {
    const run = job.steps[0].run;
    const max = Number(run.match(/--max-time (\d+)/)?.[1]);
    const pause = Number(run.match(/sleep (\d+)/)?.[1]);
    expect(2 * max + pause).toBeLessThan(job['timeout-minutes'] * 60);
  });
});
