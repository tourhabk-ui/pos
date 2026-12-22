/**
 * Агент в GitHub Actions не держит токена с правом записи (аудит агентов
 * 02.11, разрыв №1; исправлено 22.12 по слову владельца «го»).
 *
 * ── Что здесь было неверно до 22.12 ──────────────────────────────────────
 *
 * Прежняя редакция этого сторожа требовала, чтобы экшену НЕ передавали
 * github_token, и утверждала, что учётки git в .git/config нет. На деле без
 * этого входа claude-code-action (пин 115e0b2c) выпускает себе токен
 * приложения Claude с правом записи (через id-token: write) и сам кладёт его
 * в .git/config: configureGitAuth делает origin равным
 * `https://x-access-token:<токен>@github.com/…`. persist-credentials: false и
 * SUBPROCESS_ENV_SCRUB от этого не защищают. В логах свипера 21–22.12 видно и
 * выпуск токена, и `git remote -v`, который агент исполнил. Ветка main при этом
 * не защищена. Сторож держал половину связки и зеленел.
 *
 * ── Что держит теперь ────────────────────────────────────────────────────
 *
 * Права работы, а не место токена: какой бы токен агент ни прочитал, писать он
 * им не может. Поэтому у работы с агентом:
 *  - permissions названы и только на чтение, id-token нет;
 *  - экшену отдан токен этой же работы (иначе он выпустит свой);
 *  - из секретов — одни ключи моделей;
 *  - запись — в ДРУГОЙ работе, которая ветку агента не выбирает.
 * Работы находятся по запуску агента, а не списком: новая попадает под правило
 * сама. Кому запись оставлена — названо с причиной (KNOWN_WRITE), и запись
 * самоустаревает. Что делает работа записи — судит исполнением
 * tests/unit/agent-write-jobs.test.ts.
 */
import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadWorkflow, type Workflow, type WorkflowJob, type WorkflowStep } from '../helpers/workflow-semantics';

const DIR = '.github/workflows';
const HAND = 'anthropics/claude-code-action@';
const LOOPS = ['ci-sweeper.yml', 'issue-triage.yml', 'weekly-chronicle.yml'];

/** Кому право записи рядом с агентом оставлено — и почему. */
const KNOWN_WRITE: Record<string, string> = {
  'claude.yml/claude':
    'рука сама пушит ветку и открывает PR (gh, git push) — так она устроена; разделение предлагалось в #3831, '
    + 'владелец закрыл его 01.12, отдельного слова нет',
  'security-review.yml/review':
    'pull-requests: write — для комментария с ревью; `claude -p` запускает не экшен, поэтому токен в .git/config '
    + 'никто не кладёт, а GH_TOKEN назван только в env шагов публикации',
};

interface AgentJob { where: string; file: string; wf: Workflow; jobId: string; job: WorkflowJob; steps: WorkflowStep[]; at: number }

const isAction = (s: WorkflowStep) => (s.uses ?? '').startsWith(HAND);
const isCli = (s: WorkflowStep) => /(^|[\s;|&(])claude\s+[^\n]*(?:-p|--print)\b/m.test(s.run ?? '');

function agentJobs(): AgentJob[] {
  const out: AgentJob[] = [];
  for (const file of readdirSync(DIR).filter((f) => /\.ya?ml$/.test(f)).sort()) {
    const wf = loadWorkflow(`${DIR}/${file}`);
    for (const [jobId, job] of Object.entries(wf.jobs ?? {})) {
      const steps = job.steps ?? [];
      const at = steps.findIndex((s) => isAction(s) || isCli(s));
      if (at >= 0) out.push({ where: `${file}/${jobId}`, file, wf, jobId, job, steps, at });
    }
  }
  return out;
}

/** Права работы: свои, а без них — всего workflow. Не названы нигде — null. */
const permissionsOf = (a: AgentJob): Record<string, string> | null => {
  const p = a.job.permissions ?? (a.wf as unknown as { permissions?: unknown }).permissions;
  return p !== null && typeof p === 'object' ? (p as Record<string, string>) : null;
};

const writes = (p: Record<string, string> | null) =>
  p === null ? ['права не названы — действует умолчание репозитория'] : Object.entries(p).filter(([, v]) => v !== 'read' && v !== 'none').map(([k, v]) => `${k}: ${v}`);

const jobs = agentJobs();

describe('агент без права записи', () => {
  it('сканер видит всех известных (ноль — отказ сканера, а не «нарушений нет»)', () => {
    expect(jobs.map((j) => j.where)).toEqual(expect.arrayContaining([
      'ci-sweeper.yml/sweep', 'claude.yml/claude', 'issue-triage.yml/triage',
      'reviewer-model-probe.yml/review', 'security-review.yml/review', 'weekly-chronicle.yml/chronicle',
    ]));
  });

  for (const j of jobs) {
    if (j.where in KNOWN_WRITE) {
      it(`${j.where}: исключение ещё нужно — иначе запись убрать`, () => {
        expect(writes(permissionsOf(j)), `${j.where} больше не пишет — убрать из KNOWN_WRITE`).not.toEqual([]);
      });
    } else {
      it(`${j.where}: права только на чтение, id-token нет`, () => {
        expect(writes(permissionsOf(j))).toEqual([]);
        expect(permissionsOf(j)).not.toHaveProperty('id-token');
      });
    }
  }

  it('исключения указывают на существующие работы', () => {
    expect(Object.keys(KNOWN_WRITE).filter((k) => !jobs.some((j) => j.where === k))).toEqual([]);
  });
});

for (const file of LOOPS) {
  const j = jobs.find((x) => x.file === file) as AgentJob;
  const hand = j.steps[j.at];

  describe(`${file}: работа агента`, () => {
    it('экшену отдан токен этой же работы — иначе он выпустит себе токен с правом записи', () => {
      expect(hand.with?.github_token).toBe('${{ github.token }}');
    });

    it('в env шага агента нет токена, а scrub включён', () => {
      const env = hand.env ?? {};
      for (const k of Object.keys(env)) {
        // Предел ответа модели (issue-triage, 19.11) — счётчик, а не учётка:
        // имя названо поимённо, и значение обязано быть числом.
        if (k === 'CLAUDE_CODE_MAX_OUTPUT_TOKENS') {
          expect(String(env[k])).toMatch(/^\d+$/);
          continue;
        }
        expect(k).not.toMatch(/TOKEN|SECRET/);
      }
      expect(Object.values(env).join(' ')).not.toMatch(/github\.token|secrets\./);
      expect(String(env.CLAUDE_CODE_SUBPROCESS_ENV_SCRUB)).toBe('1');
    });

    it('из секретов в работе — только ключи моделей', () => {
      const used = new Set([...JSON.stringify(j.job).matchAll(/secrets\.([A-Za-z0-9_]+)/g)].map((m) => m[1]));
      expect([...used].filter((s) => !['ANTHROPIC_API_KEY', 'OPENROUTER_API_KEY', 'XAI_API_KEY'].includes(s))).toEqual([]);
    });

    it('checkout не оставляет учётку в .git/config', () => {
      for (const s of j.steps.filter((x) => x.uses?.startsWith('actions/checkout'))) {
        expect(s.with?.['persist-credentials']).toBe(false);
      }
    });

    it('подсказка агента не велит ходить в GitHub', () => {
      const prompt = String(hand.with?.prompt ?? '');
      expect(prompt).not.toMatch(/^\s*gh (run|pr|issue) /m);
      expect(prompt).not.toMatch(/git push(?! работать не будут)/);
      expect(String(hand.with?.claude_args ?? '')).toMatch(/--allowedTools/);
    });

    it('запись — в другой работе: ждёт агента, модель не зовёт, ветку агента не выбирает', () => {
      const writers = Object.entries(j.wf.jobs).filter(([, w]) => {
        const needs = Array.isArray(w.needs) ? w.needs : w.needs ? [w.needs] : [];
        return needs.includes(j.jobId) && Object.values(w.permissions ?? {}).includes('write');
      });
      expect(writers.map(([id]) => id)).toHaveLength(1);
      const steps = writers[0][1].steps ?? [];
      expect(steps.filter((s) => isAction(s) || isCli(s))).toEqual([]);
      // Сторонних экшенов рядом с токеном записи нет — только свои у GitHub, а checkout — только свой
      // коммит workflow (без ref): ветка с чужой правкой сюда не выбирается.
      const uses = steps.flatMap((s) => (s.uses ? [s] : []));
      expect(uses.filter((s) => !/^actions\/(checkout|download-artifact|setup-node)@/.test(s.uses ?? ''))).toEqual([]);
      // setup-node ставит только сам Node: кэш пакетов положил бы рядом с токеном чужие файлы.
      for (const s of uses.filter((x) => x.uses?.startsWith('actions/setup-node@'))) expect(Object.keys(s.with ?? {})).toEqual(['node-version']);
      for (const s of uses.filter((x) => x.uses?.startsWith('actions/checkout'))) {
        expect(s.with?.ref).toBeUndefined();
        expect(s.with?.['persist-credentials']).toBe(false);
      }
    });
  });
}
