// @vitest-environment node
/**
 * Задачи в GitHub из наблюдения за сайтами партнёров (слово владельца 05.12:
 * «го» на «наблюдение само заводит одну задачу в GitHub на партнёра в сутки»).
 *
 * Связка целиком (правило 10.09): производитель — прод отдаёт `issues` в ответе
 * /api/cron/partner-site-watch (текст — tests/unit/partner-site-watch.test.ts),
 * потребитель — scripts/partner-site-watch-issues.mjs, запускает его шаг
 * workflow на том же файле ответа. Здесь — план действий скрипта, его отказы и
 * то, что workflow действительно его зовёт.
 */
import { describe, it, expect, vi } from 'vitest';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { load } from 'js-yaml';
// @ts-expect-error — скрипт на чистом JS, без объявлений типов
import { planIssueActions, markerKey, main, channelsVerdict, LABEL } from '../../scripts/partner-site-watch-issues.mjs';
import { PARTNER_SITE_LABEL, partnerIssueMarker } from '@/lib/partners/site-watch';

const issue = (key: string) => ({ key, partner: key, title: `Сайт партнёра «${key}»`, body: `${partnerIssueMarker(key)}\nтекст` });

describe('план: комментарий в открытую задачу партнёра или новая задача', () => {
  it('метка в теле находит партнёра; чужая метка, PR и задача без метки — не его', () => {
    expect(markerKey(`${partnerIssueMarker('p-1')}\nтело`)).toBe('p-1');
    expect(markerKey('без метки')).toBeNull();
    const open = [
      { number: 30, body: partnerIssueMarker('p-1') },
      { number: 20, body: partnerIssueMarker('p-1') },
      { number: 25, body: partnerIssueMarker('p-2'), pull_request: {} },
      { number: 26, body: 'обычная задача' },
    ];
    const actions = planIssueActions([issue('p-1'), issue('p-2'), issue('name:Лагуна')], open);
    // Старшая открытая задача партнёра — основная (список GitHub идёт от новых).
    expect(actions[0]).toMatchObject({ kind: 'comment', number: 20, key: 'p-1' });
    expect(actions[1]).toMatchObject({ kind: 'create', key: 'p-2', title: 'Сайт партнёра «p-2»' });
    expect(actions[2]).toMatchObject({ kind: 'create', key: 'name:Лагуна' });
  });

  it('метка скрипта — та же, что у сборки текста на проде', () => {
    expect(LABEL).toBe(PARTNER_SITE_LABEL);
  });
});

describe('отказ — не «нечего заводить»', () => {
  const write = (data: unknown): string => {
    const f = join(mkdtempSync(join(tmpdir(), 'psw-test-')), 'watch.json');
    writeFileSync(f, typeof data === 'string' ? data : JSON.stringify(data));
    return f;
  };
  it('нет поля issues (прод старее правки), битый JSON, нет репозитория — код 1; пустой список — 0', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const env = { GITHUB_REPOSITORY: 'tourhabk-ui/pos' };
    expect(main([write({ success: true, reports: [] })], env)).toBe(1);
    expect(main([write('{не json')], env)).toBe(1);
    expect(main([write({ issues: [] })], {})).toBe(1);
    expect(main([], env)).toBe(1);
    expect(main([write({ issues: [], channels: { read: 2, error: null } })], env)).toBe(0);
    err.mockRestore();
    log.mockRestore();
  });

  // #4580: каналы партнёров читаются тем же прогоном. Их отказ — не «постов нет».
  it('каналы партнёров: поля нет или в нём отказ — код 1, хотя задач по сайтам нет', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const env = { GITHUB_REPOSITORY: 'tourhabk-ui/pos' };
    expect(main([write({ issues: [] })], env)).toBe(1);
    expect(main([write({ issues: [], channels: { read: 0, error: 'SQLSTATE 42P01' } })], env)).toBe(1);
    expect(err.mock.calls.flat().join(' ')).toContain('Это не «постов нет»');
    expect(main([write({ issues: [], channels: { read: 0, error: null } })], env)).toBe(0);
    expect(channelsVerdict({ channels: { read: 3, error: null } })).toEqual({ ok: true, message: 'Каналы партнёров: прочитано 3.' });
    expect(channelsVerdict({}).ok).toBe(false);
    expect(channelsVerdict(null).ok).toBe(false);
    err.mockRestore();
    log.mockRestore();
  });
});

describe('workflow зовёт скрипт на ответе наблюдения', () => {
  const wf = load(readFileSync('.github/workflows/cron-operator-site-audit.yml', 'utf8')) as {
    permissions?: Record<string, string>;
    jobs: { audit: { steps: Array<{ id?: string; name?: string; if?: string; run?: string; uses?: string; env?: Record<string, string> }> } };
  };
  const steps = wf.jobs.audit.steps;
  const watch = steps.find((s) => s.id === 'watch');
  const issues = steps.find((s) => (s.run ?? '').includes('scripts/partner-site-watch-issues.mjs'));

  it('шаг задач идёт после наблюдения, читает его файл и не зависит от проверки безопасности', () => {
    expect(watch?.run).toContain('-o /tmp/watch.json');
    expect(issues?.run).toContain('/tmp/watch.json');
    expect(steps.indexOf(issues!)).toBeGreaterThan(steps.indexOf(watch!));
    expect(issues?.if).toContain("steps.watch.outcome == 'success'");
    expect(issues?.if).toContain('always()');
    expect(issues?.env?.GH_TOKEN).toBe('${{ github.token }}');
  });

  it('публичный лог — только сводка: ответ целиком в лог не печатается', () => {
    expect(watch?.run).not.toMatch(/cat \/tmp\/watch\.json/);
    expect(watch?.run).toMatch(/jq -c '\{pages, events/);
  });

  it('ночной разбор задач зарубежной моделью задачи наблюдения не берёт', () => {
    const triage = readFileSync('.github/workflows/issue-triage.yml', 'utf8');
    const list = triage.split('\n').find((l) => l.includes('gh issue list') && l.includes('-label:triaged'));
    expect(list).toContain(`-label:${PARTNER_SITE_LABEL}`);
  });

  it('право на задачи есть, скрипт попадает на раннер', () => {
    expect(wf.permissions).toMatchObject({ issues: 'write', contents: 'read' });
    const checkout = steps.find((s) => (s.uses ?? '').startsWith('actions/checkout@'));
    expect(checkout).toBeTruthy();
    expect(steps.indexOf(checkout!)).toBeLessThan(steps.indexOf(issues!));
  });
});
