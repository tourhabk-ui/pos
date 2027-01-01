/**
 * Текст issue для очереди SEO/GEO. Чистые функции: без сети и без базы.
 * Серверная строка с упоминанием руки остаётся; из текста человека лишние
 * упоминания и маркер предложения разведки снимаются, чтобы не менять
 * условие workflow.
 */

export const SERVER_ISSUE_LINE = '@claude Реализуй задачу из очереди Ведара';
export const ISSUE_TITLE_MAX = 256;
export const ADMIN_TASK_URL = (id: number) => `https://vedarai.ru/hub/admin/seo-geo#task-${id}`;

export const taskMarker = (id: number) => `<!-- vedar-seo-geo-task:${id} -->`;
export const nudgeMarker = (taskId: number, skipCommentId: number) =>
  `<!-- vedar-seo-geo-nudge:${taskId}:${skipCommentId} -->`;

const CONTROL_RE = [
  /@claude\b/gi,
  /<!--\s*scout-proposal\s*-->/gi,
  /<!--\s*vedar-seo-geo-task:\d+\s*-->/gi,
  /<!--\s*vedar-seo-geo-nudge:\d+:\d+\s*-->/gi,
];

/** Снимает управляющие маркеры из текста человека. Серверную строку сюда не передают. */
export function stripDispatchControls(text: string): string {
  let out = text;
  for (const re of CONTROL_RE) out = out.replace(re, ' ');
  return out.replace(/[ \t]{2,}/g, ' ').replace(/[ \t]+\n/g, '\n').trim();
}

export function issueTitle(id: number, query: string | null, url: string | null): string {
  const subject = (query || url || 'без цели').replace(/\s+/g, ' ').trim() || 'без цели';
  const prefix = `Ведар, задача №${id}: `;
  const room = ISSUE_TITLE_MAX - prefix.length;
  const cut = subject.length <= room ? subject : `${subject.slice(0, Math.max(0, room - 1)).trimEnd()}…`;
  return (prefix + cut).slice(0, ISSUE_TITLE_MAX);
}

export function issueBody(task: {
  id: number;
  notes: string | null;
  target_url: string | null;
  target_query: string | null;
}): string {
  const notes = task.notes ? stripDispatchControls(task.notes) : '';
  const lines = [
    SERVER_ISSUE_LINE,
    '',
    notes,
    '',
    task.target_url ? `Страница: ${stripDispatchControls(task.target_url)}` : '',
    task.target_query ? `Запрос: ${stripDispatchControls(task.target_query)}` : '',
    `Задача в админке: ${ADMIN_TASK_URL(task.id)}`,
    '',
    'В PR укажи Closes #<номер этой задачи GitHub>.',
    '',
    taskMarker(task.id),
  ];
  return lines.filter((line, i, all) => line !== '' || all[i - 1] !== '').join('\n');
}

export function nudgeBody(taskId: number, skipCommentId: number): string {
  return [
    '@claude Лимит освободился — возьми, пожалуйста, эту задачу по описанию выше.',
    '',
    nudgeMarker(taskId, skipCommentId),
  ].join('\n');
}

/** Closes/Fixes/Resolves и точный номер. #12 не равно #120. Простого упоминания мало. */
export function mentionsClosingKeyword(body: string, issueNumber: number): boolean {
  if (!Number.isInteger(issueNumber) || issueNumber < 1) return false;
  const re = new RegExp(
    `(?:^|[^A-Za-z])(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\\s*:?\\s*#${issueNumber}(?!\\d)`,
    'i',
  );
  return re.test(body);
}

/** Ветка claude/issue-<номер> и суффиксы (-2, /extra). claude/issue-120 не подходит к 12. */
export function isClaudeIssueBranch(ref: string, issueNumber: number): boolean {
  if (!Number.isInteger(issueNumber) || issueNumber < 1) return false;
  return new RegExp(`^claude/issue-${issueNumber}(?:$|[-/])`).test(ref);
}

export function prUrl(number: number): string {
  return `https://github.com/tourhabk-ui/pos/pull/${number}`;
}

export function githubIssueUrl(number: number): string {
  return `https://github.com/tourhabk-ui/pos/issues/${number}`;
}

export const CLOSED_NOTE = (url: string) => `Закрыто слитым PR: ${url}`;

/** Комментарий пропуска руки пишет только GitHub Actions, не человек. */
export function isHandSkipComment(authorLogin: string, body: string): boolean {
  return authorLogin === 'github-actions[bot]' && body.includes('Рука не запущена');
}
