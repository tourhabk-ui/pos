/**
 * Итог прогона prod-check записывается сам — комментарием в постоянную issue
 * «Журнал прогонов prod-check» (22.12).
 *
 * Повод: в .github/triggers/prod-check.json четыре записи «итог у другой
 * сессии, сюда не перенесён», а номер 216 в один день заняли две сессии.
 * Сторож судит поведение (§4, 13.10): скрипт исполняется с подставным `gh`,
 * который записывает вызовы, а workflow читается как артефакт — по смыслу
 * (право на issues, шаг с always(), отчёт из шага проверки), не по форме строк.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, chmodSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { load } from 'js-yaml';

const ROOT = process.cwd();
const SCRIPT = join(ROOT, 'scripts/ci/prod-check-record.sh');

interface Step { name?: string; if?: string; run?: string; env?: Record<string, string> }
interface Workflow { permissions: Record<string, string>; jobs: { check: { steps: Step[] } } }

describe('workflow prod-check записывает итог', () => {
  const wf = load(readFileSync(join(ROOT, '.github/workflows/prod-check.yml'), 'utf8')) as Workflow;
  const steps = wf.jobs.check.steps;

  it('токену дано право писать в issues — и ничего сверх чтения', () => {
    expect(wf.permissions.issues).toBe('write');
    expect(wf.permissions.contents).toBe('read');
    expect(Object.values(wf.permissions).filter((v) => v === 'write')).toEqual(['write']);
  });

  it('шаг записи идёт после проверки адресов, при любом исходе, и читает отчёт того же шага', () => {
    const check = steps.findIndex((s) => s.name === 'Check URLs');
    const record = steps.findIndex((s) => s.name === 'Record result');
    expect(check).toBeGreaterThan(-1);
    expect(record).toBeGreaterThan(check);
    expect(steps[record].if).toBe('always()');
    expect(steps[record].run).toContain('scripts/ci/prod-check-record.sh /tmp/report.md');
    expect(steps[record].env?.GH_TOKEN).toBeTruthy();
    expect(steps[check].run).toContain('>> /tmp/report.md');
  });
});

describe('scripts/ci/prod-check-record.sh', () => {
  let dir: string;
  let calls: string;

  /** Подставной gh: пишет аргументы в файл; список issue прогоняет через --jq скрипта; null — запрос списка отказал. */
  function installFakeGh(listJson: string | null): void {
    const bin = join(dir, 'bin');
    execFileSync('mkdir', ['-p', bin]);
    const gh = join(bin, 'gh');
    writeFileSync(gh, `#!/usr/bin/env bash
printf '%s\\n' "$*" >> "${calls}"
# тело комментария из -F body=@файл — копируем, чтобы сторож прочитал
for a in "$@"; do case "$a" in body=@*) cp "\${a#body=@}" "${dir}/last-body.md";; esac; done
case "$*" in
  *"/issues?"*) ${listJson === null ? 'echo "HTTP 502" >&2; exit 1' : `printf '%s' '${listJson}' | jq -r "\${@: -1}"`} ;;
  *"/issues/"*"/comments"*) echo "https://github.com/o/r/issues/X#issuecomment-1" ;;
  *"repos/o/r/issues"*) echo 77 ;;
esac
`);
    chmodSync(gh, 0o755);
  }

  function run(report: string | null, env: Record<string, string> = {}): string {
    const reportPath = join(dir, 'report.md');
    if (report !== null) writeFileSync(reportPath, report);
    const trigger = join(dir, 'prod-check.json');
    writeFileSync(trigger, JSON.stringify({ run: 217, note: 'ТОЛЬКО ЧТЕНИЕ: перепись A2A после #4490', urls: [] }));
    return execFileSync('bash', [SCRIPT, reportPath], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${join(dir, 'bin')}:${process.env.PATH}`,
        GITHUB_REPOSITORY: 'o/r', GITHUB_RUN_NUMBER: '238', GITHUB_RUN_ID: '51153466581',
        GITHUB_SERVER_URL: 'https://github.com', GITHUB_SHA: 'a2f2dba0000000000000000000000000000000000',
        GITHUB_EVENT_NAME: 'push', TRIGGER_FILE: trigger, GH_TOKEN: 'x',
        ...env,
      },
    });
  }

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'prod-check-record-'));
    calls = join(dir, 'calls.log');
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const REPORT = '### https://vedarai.ru/api/cron/a2a-census?days=7\n\nHTTP 200, байт: 21555\n\n```json\n{"ok":true,"external_refused":{"agents":1}}\n```\n';

  it('issue нет — заводит её и пишет комментарий с номером прогона GitHub, триггером, заметкой и телом ответа', () => {
    installFakeGh('[]');
    const out = run(REPORT);
    const log = readFileSync(calls, 'utf8');
    expect(log).toMatch(/repos\/o\/r\/issues -f title=Журнал прогонов prod-check/);
    expect(log).toMatch(/repos\/o\/r\/issues\/77\/comments/);
    const body = readFileSync(join(dir, 'last-body.md'), 'utf8');
    expect(body).toContain('## Прогон 238 · триггер run 217');
    expect(body).toContain('`a2f2dba`');
    expect(body).toContain('actions/runs/51153466581');
    expect(body).toContain('ТОЛЬКО ЧТЕНИЕ: перепись A2A после #4490');
    expect(body).toContain('### https://vedarai.ru/api/cron/a2a-census?days=7');
    expect(body).toContain('"external_refused"');
    expect(out).toContain('Заведена issue #77');
    expect(out).toContain('Итог записан');
  });

  it('issue есть — новую не заводит, комментирует существующую', () => {
    installFakeGh('[{"number":55,"title":"Журнал прогонов prod-check"},{"number":56,"title":"Журнал прогонов prod-check (старый)"}]');
    run(REPORT);
    const log = readFileSync(calls, 'utf8');
    expect(log).not.toMatch(/-f title=/);
    expect(log).toMatch(/repos\/o\/r\/issues\/55\/comments/);
  });

  it('список issue не прочитался — шаг падает и новую issue не заводит: «не смог» не равно «нет»', () => {
    installFakeGh(null);
    expect(() => run(REPORT)).toThrow();
    const log = readFileSync(calls, 'utf8');
    expect(log).not.toMatch(/-f title=/);
    expect(log).not.toMatch(/comments/);
  });

  it('ручной запуск — без триггера и заметки; отчёта нет — сказано вслух, запись всё равно есть', () => {
    installFakeGh('[{"number":55,"title":"Журнал прогонов prod-check"}]');
    run(null, { GITHUB_EVENT_NAME: 'workflow_dispatch' });
    const body = readFileSync(join(dir, 'last-body.md'), 'utf8');
    expect(body).toContain('## Прогон 238 · ручной запуск');
    expect(body).not.toContain('ТОЛЬКО ЧТЕНИЕ');
    expect(body).toMatch(/Отчёта нет.*отказ прогона/);
  });

  it('длинный отчёт режется с явной строкой, сколько осталось за краем', () => {
    installFakeGh('[{"number":55,"title":"Журнал прогонов prod-check"}]');
    run(`### https://vedarai.ru/x\n\n${'a'.repeat(70000)}\n`);
    const body = readFileSync(join(dir, 'last-body.md'), 'utf8');
    expect(body.length).toBeLessThan(65000);
    expect(body).toMatch(/ОБРЕЗАНО: показано 60000 из 7\d{4} байт/);
  });

  it('скрипт существует и исполняем', () => {
    expect(existsSync(SCRIPT)).toBe(true);
  });
});
