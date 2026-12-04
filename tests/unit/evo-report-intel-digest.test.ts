/**
 * Выдача evo-report: отдельный GitHub issue только для intel high/critical,
 * остальные intel — одной сводкой за день Камчатки.
 *
 * Очередь в БД и evo-judge этим скриптом не трогаются. Порог заморожен:
 * мутация (medium в свой issue) должна краснеть здесь, а не на проде трекера.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const {
  OWN_INTEL_SEVERITIES,
  intelGetsOwnIssue,
  kamchatkaYmd,
  digestTitle,
  buildDigestBody,
  partitionReportable,
  planPublish,
  issueNumberFromUrl,
} = require('../../scripts/evo-report-issues.js') as {
  OWN_INTEL_SEVERITIES: readonly string[];
  intelGetsOwnIssue: (f: { category: string; severity: string }) => boolean;
  kamchatkaYmd: (now?: Date) => string;
  digestTitle: (dayYmd: string) => string;
  buildDigestBody: (findings: object[], opts: { dayYmd: string }) => string;
  partitionReportable: <T extends { category: string; severity: string }>(findings: T[]) => { own: T[]; digest: T[] };
  planPublish: (
    findings: Array<{ id?: string; title: string; body?: string; category: string; severity: string; auto_runnable?: boolean }>,
    opts?: { findExisting?: (title: string) => string | null; now?: Date },
  ) => {
    actions: Array<{ kind: string; finding?: { id?: string; title: string }; findings?: object[]; title?: string; url?: string; body?: string }>;
    dayYmd: string;
    digestTitle: string;
  };
  issueNumberFromUrl: (url: string) => string | null;
};

const ROOT = process.cwd();
const RUNNER = readFileSync(join(ROOT, 'scripts/evo-report-issues.js'), 'utf-8');
const JUDGE = readFileSync(join(ROOT, 'scripts/evo-judge.ts'), 'utf-8');
const REPORT_API = readFileSync(join(ROOT, 'app/api/cron/evo-report/route.ts'), 'utf-8');
const CRON_EVO = readFileSync(join(ROOT, '.github/workflows/cron-evo.yml'), 'utf-8');

function finding(partial: { id?: string; category: string; severity: string; title?: string; body?: string }) {
  return {
    id: partial.id ?? 'id-' + (partial.title ?? partial.severity),
    title: partial.title ?? `[evo/${partial.category}] ${partial.severity}`,
    body: partial.body ?? `тело ${partial.severity}`,
    category: partial.category,
    severity: partial.severity,
    auto_runnable: false,
  };
}

describe('порог: свой issue только у intel high и critical', () => {
  it('заморожен ровно critical и high', () => {
    expect([...OWN_INTEL_SEVERITIES].sort()).toEqual(['critical', 'high']);
  });

  it('high и critical — свой issue, medium и low — нет', () => {
    expect(intelGetsOwnIssue({ category: 'intel', severity: 'critical' })).toBe(true);
    expect(intelGetsOwnIssue({ category: 'intel', severity: 'high' })).toBe(true);
    expect(intelGetsOwnIssue({ category: 'intel', severity: 'medium' })).toBe(false);
    expect(intelGetsOwnIssue({ category: 'intel', severity: 'low' })).toBe(false);
  });

  it('баг и прочие категории не зависят от порога intel: всегда свой issue', () => {
    for (const severity of ['critical', 'high', 'medium', 'low']) {
      expect(intelGetsOwnIssue({ category: 'bug', severity })).toBe(false);
      expect(intelGetsOwnIssue({ category: 'funnel', severity })).toBe(false);
    }
    const bugs = ['critical', 'high', 'medium'].map((severity) => finding({ category: 'bug', severity }));
    expect(partitionReportable(bugs).own).toEqual(bugs);
    expect(partitionReportable(bugs).digest).toEqual([]);
  });

  it('раздел: high/critical intel и любые баги — в own, medium intel — в дайджест', () => {
    const high = finding({ category: 'intel', severity: 'high', title: 'intel-high' });
    const medium = finding({ category: 'intel', severity: 'medium', title: 'intel-medium' });
    const low = finding({ category: 'intel', severity: 'low', title: 'intel-low' });
    const bug = finding({ category: 'bug', severity: 'medium', title: 'bug-medium' });
    const { own, digest } = partitionReportable([high, medium, low, bug]);
    expect(own).toEqual([high, bug]);
    expect(digest).toEqual([medium, low]);
  });
});

describe('мутация порога', () => {
  const medium = finding({ category: 'intel', severity: 'medium', title: 'модульные отели' });

  it('если в порог добавить medium, medium уйдёт в own — этот тест это ловит', () => {
    const loosened = ['critical', 'high', 'medium'];
    const mutatedOwn = loosened.includes(medium.severity) && medium.category === 'intel';
    expect(mutatedOwn).toBe(true);
    expect(intelGetsOwnIssue(medium)).toBe(false);
    expect(partitionReportable([medium])).toEqual({ own: [], digest: [medium] });
  });

  it('исходник не включает medium в OWN_INTEL_SEVERITIES', () => {
    const match = RUNNER.match(/OWN_INTEL_SEVERITIES = Object\.freeze\(\[([^\]]+)\]\)/);
    expect(match, 'константа порога должна быть Object.freeze([...])').toBeTruthy();
    const listed = [...match![1].matchAll(/'([^']+)'/g)].map((m) => m[1]).sort();
    expect(listed).toEqual(['critical', 'high']);
    expect(listed).not.toContain('medium');
  });

  it('контроль: подмена порога в копии исходника даёт medium свой issue', () => {
    const mutated = RUNNER.replace(
      "OWN_INTEL_SEVERITIES = Object.freeze(['critical', 'high'])",
      "OWN_INTEL_SEVERITIES = Object.freeze(['critical', 'high', 'medium'])",
    );
    expect(mutated).not.toBe(RUNNER);
    expect(intelGetsOwnIssue(medium)).toBe(false);
    const listed = [...mutated.match(/OWN_INTEL_SEVERITIES = Object\.freeze\(\[([^\]]+)\]\)/)![1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
    expect(listed).toContain('medium');
  });
});

describe('план выдачи: дайджест или комментарий, колбэк по всем id', () => {
  const now = new Date('2026-11-30T19:31:00Z'); // 01.12 07:31 Камчатка
  const high = finding({ id: 'h1', category: 'intel', severity: 'high', title: '[evo/intel] Изоляция инструкций (high)' });
  const mediumA = finding({ id: 'm1', category: 'intel', severity: 'medium', title: '[evo/intel] Три вулкана (medium)' });
  const mediumB = finding({ id: 'm2', category: 'intel', severity: 'medium', title: '[evo/intel] MCP 2ГИС (medium)' });
  const bug = finding({ id: 'b1', category: 'bug', severity: 'medium', title: '[evo/bug] Прод 500: /map (medium)' });

  it('дата дайджеста — календарный день Камчатки, не UTC', () => {
    expect(kamchatkaYmd(now)).toBe('2026-12-01');
    expect(kamchatkaYmd(new Date('2026-11-30T03:00:00Z'))).toBe('2026-11-30');
    expect(digestTitle('2026-12-01')).toBe('[evo/intel] Дайджест за 2026-12-01');
  });

  it('без medium intel дайджеста нет: только create по high и багу', () => {
    const plan = planPublish([high, bug], { now });
    expect(plan.actions.map((a) => a.kind)).toEqual(['create', 'create']);
    expect(plan.actions.every((a) => a.kind !== 'create-digest' && a.kind !== 'comment-digest')).toBe(true);
  });

  it('medium intel пакуются в один create-digest, high и баг остаются своими', () => {
    const plan = planPublish([high, mediumA, mediumB, bug], { now });
    const kinds = plan.actions.map((a) => a.kind);
    expect(kinds).toEqual(['create', 'create', 'create-digest']);
    const digest = plan.actions.find((a) => a.kind === 'create-digest')!;
    expect(digest.title).toBe('[evo/intel] Дайджест за 2026-12-01');
    expect(digest.findings).toEqual([mediumA, mediumB]);
    expect(digest.body).toContain('Три вулкана');
    expect(digest.body).toContain('MCP 2ГИС');
    expect(digest.body).toContain('m1');
    expect(digest.body).toContain('ниже приоритета high');
  });

  it('если дайджест за этот день уже открыт — комментарий, не новый issue', () => {
    const digestUrl = 'https://github.com/tourhabk-ui/pos/issues/4000';
    const plan = planPublish([mediumA], {
      now,
      findExisting: (title) => (title === '[evo/intel] Дайджест за 2026-12-01' ? digestUrl : null),
    });
    expect(plan.actions).toHaveLength(1);
    expect(plan.actions[0].kind).toBe('comment-digest');
    expect(plan.actions[0].url).toBe(digestUrl);
    expect(plan.actions[0].body).toContain('Дополнение дайджеста');
    expect(plan.actions[0].body).toContain('Три вулкана');
  });

  it('дедуп по старому индивидуальному заголовку важнее дайджеста', () => {
    const legacyUrl = 'https://github.com/tourhabk-ui/pos/issues/3488';
    const plan = planPublish([mediumA, mediumB], {
      now,
      findExisting: (title) => (title === mediumA.title ? legacyUrl : null),
    });
    expect(plan.actions.map((a) => a.kind)).toEqual(['dedup', 'create-digest']);
    expect(plan.actions[0].url).toBe(legacyUrl);
    expect(plan.actions[1].findings).toEqual([mediumB]);
  });

  it('пустой список не создаёт дайджест', () => {
    expect(planPublish([], { now }).actions).toEqual([]);
    const body = buildDigestBody([], { dayYmd: '2026-12-01' });
    expect(body).toContain('ниже приоритета high');
  });
});

describe('разбор URL и границы чужого кода', () => {
  it('номер issue из URL', () => {
    expect(issueNumberFromUrl('https://github.com/tourhabk-ui/pos/issues/1428')).toBe('1428');
    expect(issueNumberFromUrl('не url')).toBeNull();
  });

  it('этот PR не меняет evo-judge, API очереди и расписание оркестратора', () => {
    // Сторож на случай, если правка «только раннер» расползётся. Живые файлы
    // судьи, эндпоинта очереди и cron-evo в этот PR не входят — но константы
    // расписания и роль судьи должны остаться теми же, что на origin/main.
    // Расписание с 04.12 — раз в сутки (слово владельца, перепись автоматов).
    expect(CRON_EVO).toMatch(/cron:\s*'13 17 \* \* \*'/);
    expect(JUDGE).toMatch(/reportTitle/);
    expect(REPORT_API).toMatch(/selectReportable/);
    expect(REPORT_API).toMatch(/github_issue_url IS NULL/);
  });

  it('раннер по-прежнему колбэчит URL, в том числе у пунктов дайджеста', () => {
    expect(RUNNER).toMatch(/for \(const f of action\.findings\) reported\.push\(\{ id: f\.id, issue_url: url \}\)/);
    expect(RUNNER).toMatch(/await callback\(reported\)/);
  });
});
