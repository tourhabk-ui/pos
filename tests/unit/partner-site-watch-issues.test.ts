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
import { planIssueActions, markerKey, main, LABEL } from '../../scripts/partner-site-watch-issues.mjs';
import { PARTNER_SITE_LABEL, partnerIssueMarker } from '@/lib/partners/site-watch';
import { channelIssues } from '@/lib/partners/channel-watch';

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
    expect(main([write({ issues: [] })], env)).toBe(0);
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

// #4580: Telegram-каналы партнёров читает свой запрос того же прогона. Задача
// на партнёра остаётся одна — тем, что шаг каналов идёт после шага сайтов и
// находит заведённую им задачу по той же метке.
describe('каналы партнёров: свой шаг, та же задача', () => {
  const wf = load(readFileSync('.github/workflows/cron-operator-site-audit.yml', 'utf8')) as {
    jobs: { audit: { 'timeout-minutes'?: number; steps: Array<{ id?: string; name?: string; if?: string; run?: string }> } };
  };
  const steps = wf.jobs.audit.steps;
  const channels = steps.find((s) => s.id === 'channels');
  const byFile = (file: string) => steps.find((s) => (s.run ?? '').includes(`scripts/partner-site-watch-issues.mjs ${file}`));

  it('шаг каналов зовёт свой роут со своими 300 секундами; лог — только сводка', () => {
    expect(channels?.run).toContain('https://vedarai.ru/api/cron/partner-channel-watch');
    expect(channels?.run).toContain('--max-time 300');
    expect(channels?.run).toContain('-o /tmp/channels.json');
    expect(channels?.run).not.toMatch(/cat \/tmp\/channels\.json/);
    expect(channels?.run).toMatch(/jq -c '\{read, events, deferred/);
    // Отказ сверки сайтов чтение каналов не отменяет.
    expect(channels?.if).toBe('always()');
  });

  it('времени задания хватает на все запросы прогона и шаги задач после них (Bugbot #4582)', () => {
    const waits = steps.flatMap((s) => [...(s.run ?? '').matchAll(/--max-time (\d+)/g)].map((m) => Number(m[1])));
    expect(waits.length).toBeGreaterThanOrEqual(3);
    const total = waits.reduce((a, b) => a + b, 0);
    // Запас — на checkout и два шага задач в GitHub.
    expect((wf.jobs.audit['timeout-minutes'] ?? 0) * 60).toBeGreaterThanOrEqual(total + 300);
  });

  it('задачи по каналам — после задач по сайтам и только при прочитанных каналах', () => {
    const site = byFile('/tmp/watch.json');
    const chan = byFile('/tmp/channels.json');
    expect(chan?.if).toContain("steps.channels.outcome == 'success'");
    expect(steps.indexOf(chan!)).toBeGreaterThan(steps.indexOf(channels!));
    expect(steps.indexOf(chan!)).toBeGreaterThan(steps.indexOf(site!));
  });

  it('задача по каналу дописывается в открытую задачу партнёра по сайту, а не заводится второй', () => {
    const [fromChannel] = channelIssues([{
      partnerId: 'p-1', partnerName: 'Местечко', channel: 'mestechko', event: 'posts', started: false, resumed: false, failure: null,
      posts: [{ url: 'https://t.me/mestechko/1', text: 'цена 60 000 ₽', datetime: '2026-12-25T00:00:00Z', event: 'new', signals: { price: true, date: false, tours: [] } }],
    }], '2026-12-25');
    const open = [{ number: 77, body: `${partnerIssueMarker('p-1')}\nСайт партнёра «Местечко»` }];
    expect(planIssueActions([fromChannel], open)).toEqual([{ kind: 'comment', number: 77, key: 'p-1', body: fromChannel.body }]);
    expect(planIssueActions([fromChannel], [])[0]).toMatchObject({ kind: 'create', key: 'p-1' });
  });
});
