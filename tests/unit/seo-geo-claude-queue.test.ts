/**
 * Очередь Клода: текст issue, вежливость, секреты, предел, проводка workflow.
 * GitHub не вызывается. Секреты в файле собираются по частям, чтобы сканер
 * не принял пример за настоящий ключ.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { limitOf, marksInWindow } from '../../scripts/hand-daily-cap.mjs';
import { isCourtesyComment, secretKind } from '@/lib/seo-geo/comment-guard';
import {
  artifactCount, decideQueueCap, serverHandLimit, unmatchedDispatches, type QueueDispatch,
} from '@/lib/seo-geo/hand-cap';
import {
  isClaudeIssueBranch, isHandSkipComment, issueBody, issueTitle, mentionsClosingKeyword, stripDispatchControls, taskMarker,
} from '@/lib/seo-geo/issue-text';

const joinParts = (...parts: string[]) => parts.join('');

describe('текст issue', () => {
  it('заголовок короткий, тело начинается серверной строкой и несёт маркер и якорь', () => {
    expect(issueTitle(12, 'a'.repeat(300), null).length).toBeLessThanOrEqual(256);
    expect(issueTitle(12, null, 'https://vedarai.ru/fish')).toBe('Ведар, задача №12: https://vedarai.ru/fish');
    const body = issueBody({ id: 9, notes: 'Привет @claude <!-- scout-proposal -->', target_url: 'https://vedarai.ru/fish', target_query: null });
    expect(body.startsWith('@claude Реализуй задачу из очереди Ведара')).toBe(true);
    expect(body).toContain('https://vedarai.ru/hub/admin/seo-geo#task-9');
    expect(body).toContain(taskMarker(9));
    expect(body).toContain('Closes #');
    expect(body).not.toContain('scout-proposal');
    expect(body.replace('@claude Реализуй задачу из очереди Ведара', '')).not.toContain('@claude');
  });

  it('снимает управляющие маркеры и не путает номера', () => {
    expect(stripDispatchControls('смотри @claude и <!-- scout-proposal -->')).not.toMatch(/@claude|scout-proposal/);
    expect(mentionsClosingKeyword('Closes #12', 12)).toBe(true);
    expect(mentionsClosingKeyword('Fixes: #12.', 12)).toBe(true);
    expect(mentionsClosingKeyword('see #12', 12)).toBe(false);
    expect(mentionsClosingKeyword('Closes #120', 12)).toBe(false);
    expect(mentionsClosingKeyword('Closes #12', 120)).toBe(false);
    expect(isClaudeIssueBranch('claude/issue-12', 12)).toBe(true);
    expect(isClaudeIssueBranch('claude/issue-12-2', 12)).toBe(true);
    expect(isClaudeIssueBranch('claude/issue-120', 12)).toBe(false);
    expect(isClaudeIssueBranch('claude/issue-12', 1)).toBe(false);
  });

  it('пропуск руки узнаёт только у GitHub Actions', () => {
    expect(isHandSkipComment('github-actions[bot]', 'Рука не запущена: суточный предел исчерпан')).toBe(true);
    expect(isHandSkipComment('owner', 'Рука не запущена: суточный предел исчерпан')).toBe(false);
    expect(isHandSkipComment('github-actions[bot]', 'обычный комментарий')).toBe(false);
  });
});

describe('комментарии', () => {
  it('вежливость и содержательная благодарность', () => {
    for (const phrase of ['спасибо', 'Принял', 'приняла', 'ОК', 'понял', 'хорошо', 'thanks', 'ok', 'спасибо ок', '  ок.  ']) {
      expect(isCourtesyComment(phrase)).toBe(true);
    }
    expect(isCourtesyComment('\u{1F44D}')).toBe(true);
    expect(isCourtesyComment('Спасибо \u{1F44D}')).toBe(true);
    expect(isCourtesyComment('Спасибо, теперь проверь /fish')).toBe(false);
  });

  it('секрет называется родом и не возвращает значение; имя переменной без значения — не секрет', () => {
    const github = joinParts('ghp_', 'a'.repeat(36));
    const anthropic = joinParts('sk-ant-api03-', 'a'.repeat(32));
    const pem = joinParts('-----BEGIN ', 'PRIVATE KEY-----');
    const bearer = joinParts('Authorization: Bearer ', 'Ab3xY9', 'kLm2pQ', 'nR4sT8', 'uV1wZ6');
    expect(secretKind(`токен ${github}`)).toBe('GitHub: токен');
    expect(secretKind(anthropic)).toBe('Anthropic: ключ API');
    expect(secretKind(pem)).toBe('Закрытый ключ');
    expect(secretKind(bearer)).toBe('Токен Bearer');
    expect(secretKind('нужен CRON_SECRET в Timeweb')).toBeNull();
    expect(secretKind('обычная пометка про рыбалку')).toBeNull();
    expect(JSON.stringify(secretKind(github))).not.toContain(github);
  });
});

describe('предел руки на сервере', () => {
  const now = Date.parse('2027-01-01T12:00:00Z');
  const body = {
    artifacts: [
      { name: 'claude-hand-run', created_at: '2027-01-01T10:00:00Z', workflow_run: { id: 1 } },
      { name: 'claude-hand-run', created_at: '2026-12-30T10:00:00Z', workflow_run: { id: 2 } },
      { name: 'other', created_at: '2027-01-01T11:00:00Z', workflow_run: { id: 3 } },
    ],
  };

  it('совпадает с limitOf и не поднимается выше 12', () => {
    expect(serverHandLimit(undefined)).toBe(12);
    expect(serverHandLimit('')).toBe(12);
    expect(serverHandLimit('0')).toBe(12);
    expect(serverHandLimit('7')).toBe(7);
    expect(serverHandLimit('7')).toBe(Math.min(limitOf('7'), 12));
    expect(serverHandLimit('100')).toBe(12);
    expect(limitOf('100')).toBe(100);
  });

  it('11 и 12 отметок, старые и чужие не считаются, битый ответ — не ноль', () => {
    expect(artifactCount(body, now - 24 * 3_600_000)).toBe(1);
    expect(marksInWindow(body, now - 24 * 3_600_000, undefined)).toBe(1);
    expect(artifactCount({ artifacts: 'нет' }, now)).toBeNull();
    expect(decideQueueCap(null, 12).outcome).toBe('unknown');
    expect(decideQueueCap(11, 12).outcome).toBe('allowed');
    expect(decideQueueCap(12, 12).outcome).toBe('exhausted');
  });

  it('отправка без отметки считается сверху, уже отмеченный прогон — нет', () => {
    const dispatch: QueueDispatch = {
      taskId: 4, issueNumber: 80, issueCreatedAtMs: now - 3_600_000,
      title: 'Ведар, задача №4: /fish', skipSeen: false,
    };
    expect(unmatchedDispatches([dispatch], new Set([9]), [{ id: 9, title: 'Ведар, задача №4: /fish', createdAtMs: now - 1000 }])).toBe(0);
    expect(unmatchedDispatches([dispatch], new Set(), null)).toBe(1);
    expect(unmatchedDispatches([{ ...dispatch, skipSeen: true }], new Set(), null)).toBe(0);
    expect(unmatchedDispatches([dispatch], new Set(), [{ id: 3, title: 'чужая', createdAtMs: now }])).toBe(1);
  });
});

describe('проводка очереди без правки workflow', () => {
  it('gate и дневной скрипт зовут разбор и не красят свою работу его отказом', () => {
    const gate = readFileSync(join(process.cwd(), 'app/api/cron/volcano-merge-gate/route.ts'), 'utf8');
    const daily = readFileSync(join(process.cwd(), 'scripts/seo-geo-daily.ts'), 'utf8');
    expect(gate).toContain('syncClaudeAfterGate');
    expect(gate).toContain('Ошибка разбора не меняет ответ gate');
    expect(daily).toContain('/api/admin/seo-geo/tasks/claude-sync');
    expect(daily).toContain('Отказ очереди не меняет код сводки');
    expect(daily).toContain("process.env.VITEST !== 'true'");
  });
});
