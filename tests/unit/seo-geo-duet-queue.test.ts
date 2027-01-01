// @vitest-environment node
/**
 * Исполнитель Duet в очереди SEO/GEO: текст issue без упоминания руки, метка,
 * ветка duet/issue-N и проводка workflow. Рука (claude.yml) не берёт задачу
 * Duet на открытии и назначении, ночной разбор issue её не размечает.
 * GitHub не вызывается.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadWorkflow, evalIf, evalTemplate } from '../helpers/workflow-semantics';
import {
  DUET_LABEL, DUET_MARKER, duetIssueBody, isClaudeIssueBranch, isDuetIssueBranch, issueBody, stripDispatchControls, taskMarker,
} from '@/lib/seo-geo/issue-text';
import { GITHUB_OWNERS, isGithubOwner, OWNER_LABEL, TASK_OWNERS } from '@/lib/seo-geo/words';

const WF = loadWorkflow('.github/workflows/claude.yml');
const RUN_ID = 990002;
type Event = Record<string, unknown>;
const ctx = (eventName: string, event: Event) => ({ github: { event_name: eventName, event, run_id: RUN_ID } });
const starts = (eventName: string, event: Event) => evalIf(WF.jobs.claude.if, ctx(eventName, event));
const group = (eventName: string, event: Event) => String(evalTemplate(WF.concurrency?.group ?? '', ctx(eventName, event)));

const duetBody = duetIssueBody({
  id: 31,
  notes: 'Переписать заголовок. @claude, сделай ты <!-- scout-proposal -->',
  target_url: 'https://vedarai.ru/fish?x=@claude',
  target_query: 'рыбалка @Claude камчатка',
});
const owner = (over: Event = {}) => ({ number: 5200, title: 'Ведар, задача №31: рыбалка', body: duetBody, author_association: 'OWNER', labels: [{ name: DUET_LABEL }], ...over });

describe('исполнитель Duet в словаре', () => {
  it('есть в списке исполнителей и уходит в GitHub, как Клод', () => {
    expect(TASK_OWNERS).toContain('duet');
    expect(OWNER_LABEL.duet).toBe('Duet');
    expect(GITHUB_OWNERS).toEqual(['claude', 'duet']);
    expect(isGithubOwner('duet')).toBe(true);
    expect(isGithubOwner('claude')).toBe(true);
    expect(isGithubOwner('flo')).toBe(false);
  });
});

describe('текст issue для Duet', () => {
  it('нет ни одного упоминания руки, есть маркер Duet, маркер задачи, якорь и Closes', () => {
    expect(duetBody).not.toMatch(/@claude/i);
    expect(duetBody).toContain(DUET_MARKER);
    expect(duetBody).toContain(taskMarker(31));
    expect(duetBody).toContain('https://vedarai.ru/hub/admin/seo-geo#task-31');
    expect(duetBody).toContain('Closes #');
    expect(duetBody).not.toContain('scout-proposal');
    expect(DUET_LABEL).toBe('duet');
  });

  it('маркер Duet из текста человека снимается: задачу Клода им не выключить', () => {
    expect(stripDispatchControls(`текст ${DUET_MARKER} ещё`)).toBe('текст ещё');
    expect(issueBody({ id: 1, notes: `пометка ${DUET_MARKER}`, target_url: null, target_query: null })).not.toContain(DUET_MARKER);
  });

  it('ветка duet/issue-N узнаётся точно и не путается с веткой Клода', () => {
    expect(isDuetIssueBranch('duet/issue-12', 12)).toBe(true);
    expect(isDuetIssueBranch('duet/issue-12-2', 12)).toBe(true);
    expect(isDuetIssueBranch('duet/issue-120', 12)).toBe(false);
    expect(isDuetIssueBranch('claude/issue-12', 12)).toBe(false);
    expect(isClaudeIssueBranch('duet/issue-12', 12)).toBe(false);
  });
});

describe('рука не берёт задачу Duet', () => {
  it('открытие и назначение владельцем, метка duet — рука не стартует и ничего не отменяет', () => {
    for (const payload of [
      { action: 'opened', issue: owner() },
      { action: 'assigned', issue: owner() },
      { action: 'labeled', issue: owner(), label: { name: DUET_LABEL } },
    ]) {
      expect(starts('issues', payload)).toBe(false);
      expect(group('issues', payload)).toBe(`claude-idle-${RUN_ID}`);
    }
  });

  it('обычная задача владельца по-прежнему запускает руку', () => {
    const plain = owner({ body: 'Обычная задача', labels: [] });
    expect(starts('issues', { action: 'opened', issue: plain })).toBe(true);
    expect(group('issues', { action: 'opened', issue: plain })).toBe('claude-5200');
  });

  it('человек может позвать руку в задачу Duet комментарием с «@claude»', () => {
    expect(starts('issue_comment', { action: 'created', issue: owner(), comment: { body: '@claude возьми' } })).toBe(true);
    expect(starts('issue_comment', { action: 'created', issue: owner(), comment: { body: 'Сделано: PR открыт' } })).toBe(false);
  });

  it('ночной разбор issue пропускает метку duet', () => {
    const triage = readFileSync(join(process.cwd(), '.github/workflows/issue-triage.yml'), 'utf8');
    expect(triage).toMatch(/gh issue list --state open --search '[^']*-label:duet[^']*'/);
  });
});
