/**
 * Очередь Клода: один issue на задачу, суточный предел, закрытие слитым PR.
 *
 * Сначала задача и намерение сохраняются в базе, потом запрос в GitHub.
 * Отправку держит один сессионный замок на одном соединении: пул в тестах
 * маленький, второе соединение под замок не берём.
 * POST в GitHub не повторяется. Таймаут и 5xx — «не знаю, создалось ли»:
 * следующая попытка ищет маркер и не создаёт второй issue, если проверить не вышло.
 *
 * К GitHub идём через lib/agents/evo/github-fetch.ts: если задан GITHUB_PROXY_BASE,
 * запрос идёт на релей /gh-api (он передаёт метод как есть, включая POST).
 * Без релея — прямой api.github.com, как у локальной разработки.
 */
import type { PoolClient } from 'pg';
import { pool } from '@/lib/db-pool';
import { githubFetch } from '@/lib/agents/evo/github-fetch';
import { logSwallowedFailure } from '@/lib/observability/swallowed';
import { redactPII } from '@/lib/security/pii-redact';
import { secretKind } from './comment-guard';
import {
  artifactCount, artifactRunIds, decideQueueCap, HAND_WINDOW_MS, serverHandLimit,
  unmatchedDispatches, type HandRun, type QueueDispatch,
} from './hand-cap';
import {
  CLOSED_NOTE, githubIssueUrl, isClaudeIssueBranch, isHandSkipComment, issueBody, issueTitle,
  mentionsClosingKeyword, nudgeBody, nudgeMarker, prUrl, stripDispatchControls, taskMarker,
} from './issue-text';

const REPO = 'tourhabk-ui/pos';
const API = 'https://api.github.com';
const LOCK_KEY = 'seo_geo_claude_dispatch';
const TIMEOUT_MS = 12_000;
const MISSING_WRITE = 'Нет пишущего токена GitHub: задайте GITHUB_TOKEN или GITHUB_ISSUES_TOKEN в окружении Timeweb.';

export interface SyncReport {
  busy: boolean;
  github_called: boolean;
  sent: number;
  nudged: number;
  closed: number;
  waiting: number;
  errors: number;
}

interface Row {
  id: number;
  owner: string;
  status: string;
  target_url: string | null;
  target_query: string | null;
  notes: string | null;
  github_issue_number: number | null;
  github_attempt_at: string | null;
  github_issue_created_at: string | null;
  github_skip_comment_id: string | null;
  github_nudged_skip_id: string | null;
  dispatch_generation: number;
  created_at: string;
}

type GhFail = { ok: false; kind: 'timeout' | 'network' | 'http'; status?: number };
type GhOk = { ok: true; data: unknown };

function writeAuth(): { token: string; source: 'GITHUB_TOKEN' | 'GITHUB_ISSUES_TOKEN' } | null {
  const primary = process.env.GITHUB_TOKEN?.trim();
  if (primary) return { token: primary, source: 'GITHUB_TOKEN' };
  const fallback = process.env.GITHUB_ISSUES_TOKEN?.trim();
  if (fallback) return { token: fallback, source: 'GITHUB_ISSUES_TOKEN' };
  return null;
}

function readToken(): string | null {
  return writeAuth()?.token ?? process.env.GITHUB_API_TOKEN?.trim() ?? null;
}

async function gh(path: string, token: string, init: RequestInit = {}): Promise<GhOk | GhFail> {
  try {
    const headers = new Headers(init.headers);
    headers.set('Accept', headers.get('Accept') ?? 'application/vnd.github+json');
    headers.set('X-GitHub-Api-Version', '2022-11-28');
    headers.set('Authorization', `Bearer ${token}`);
    if (init.body) headers.set('Content-Type', 'application/json');
    const res = await githubFetch(`${API}${path}`, {
      ...init,
      headers,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const text = await res.text();
    let data: unknown = null;
    if (text) {
      try { data = JSON.parse(text) as unknown; } catch { data = null; }
    }
    if (!res.ok) return { ok: false, kind: 'http', status: res.status };
    return { ok: true, data };
  } catch (err) {
    const name = err instanceof Error ? err.name : '';
    logSwallowedFailure('seo-geo', 'запрос к GitHub', err);
    return { ok: false, kind: name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'network' };
  }
}

function httpReason(status: number | undefined): string {
  if (status === 401 || status === 403) {
    return 'Недостаточно прав у GITHUB_TOKEN или GITHUB_ISSUES_TOKEN: нужны запись issues и чтение Actions.';
  }
  return `GitHub не принял задачу (HTTP ${status ?? 'без кода'}). Повтор — следующим разбором очереди.`;
}

async function withLock<T>(fn: (client: PoolClient) => Promise<T>): Promise<T | { busy: true }> {
  const client = await pool.connect();
  let locked = false;
  try {
    const got = await client.query<{ locked: boolean }>(
      `SELECT pg_try_advisory_lock(hashtext($1::text)) AS locked`,
      [LOCK_KEY],
    );
    if (!got.rows[0]?.locked) return { busy: true };
    locked = true;
    return await fn(client);
  } finally {
    if (!locked) {
      client.release();
    } else {
      try {
        await client.query(`SELECT pg_advisory_unlock(hashtext($1::text))`, [LOCK_KEY]);
        client.release();
      } catch (err) {
        logSwallowedFailure('seo-geo', 'снятие замка очереди Клода', err);
        client.release(err instanceof Error ? err : new Error('advisory unlock failed'));
      }
    }
  }
}

async function loadQueue(client: PoolClient): Promise<Row[]> {
  const { rows } = await client.query<Row>(
    `SELECT id, owner, status, target_url, target_query, notes,
            github_issue_number, github_attempt_at::text, github_issue_created_at::text,
            github_skip_comment_id::text, github_nudged_skip_id::text, dispatch_generation, created_at::text
       FROM seo_geo_tasks
      WHERE status IN ('open', 'queued_for_claude')
        AND (owner = 'claude' OR github_issue_number IS NOT NULL)
      ORDER BY created_at, id`,
  );
  return rows;
}

async function setWaiting(client: PoolClient, id: number, reason: string): Promise<void> {
  await client.query(
    `UPDATE seo_geo_tasks
        SET status = 'queued_for_claude', github_dispatch_error = $2, updated_at = NOW()
      WHERE id = $1 AND status IN ('open', 'queued_for_claude') AND github_issue_number IS NULL`,
    [id, reason.slice(0, 500)],
  );
}

async function bindIssue(client: PoolClient, id: number, number: number, url: string): Promise<boolean> {
  const { rowCount } = await client.query(
    `UPDATE seo_geo_tasks
        SET github_issue_number = $2, github_issue_url = $3,
            github_issue_created_at = COALESCE(github_issue_created_at, NOW()),
            github_dispatch_error = NULL,
            status = CASE WHEN owner = 'claude' AND status = 'queued_for_claude' THEN 'open' ELSE status END,
            updated_at = NOW()
      WHERE id = $1 AND github_issue_number IS NULL`,
    [id, number, url],
  );
  return (rowCount ?? 0) > 0;
}

export async function syncClaudeQueue(): Promise<SyncReport> {
  const locked = await withLock((client) => runQueue(client));
  if ('busy' in locked) return { busy: true, github_called: false, sent: 0, nudged: 0, closed: 0, waiting: 0, errors: 0 };
  return locked;
}

async function runQueue(client: PoolClient): Promise<SyncReport> {
  const report: SyncReport = { busy: false, github_called: false, sent: 0, nudged: 0, closed: 0, waiting: 0, errors: 0 };
  const tasks = await loadQueue(client);
  if (tasks.length === 0) return report;

  const token = readToken();
  const writer = writeAuth();
  const withIssue = tasks.filter((t) => t.github_issue_number !== null);
  const toSend = tasks.filter((t) => t.owner === 'claude' && t.status === 'queued_for_claude' && t.github_issue_number === null);

  if (!token) {
    for (const task of toSend) {
      await setWaiting(client, task.id, MISSING_WRITE);
      report.waiting += 1;
    }
    report.errors += withIssue.length;
    return report;
  }

  if (withIssue.length > 0) {
    report.github_called = true;
    for (const task of withIssue) {
      try {
        const closed = await closeIfMerged(client, task, token);
        if (closed) { report.closed += 1; continue; }
        await noteSkip(client, task, token);
      } catch (err) {
        logSwallowedFailure('seo-geo', `сверка issue ${task.github_issue_number}`, err);
        report.errors += 1;
      }
    }
  }

  const again = await loadQueue(client);
  const pending = again.filter((t) => t.owner === 'claude' && t.status === 'queued_for_claude' && t.github_issue_number === null);
  const nudgeable = again.filter((t) => t.owner === 'claude' && t.github_issue_number !== null && t.github_skip_comment_id
    && t.github_skip_comment_id !== t.github_nudged_skip_id && t.status === 'queued_for_claude');

  if (pending.length === 0 && nudgeable.length === 0) return report;
  if (!writer) {
    for (const task of pending) {
      await setWaiting(client, task.id, MISSING_WRITE);
      report.waiting += 1;
    }
    return report;
  }

  report.github_called = true;
  for (const task of pending) {
    const cap = await readCap(client, token);
    if (cap.outcome !== 'allowed') {
      await setWaiting(client, task.id, cap.reason);
      report.waiting += 1;
      continue;
    }
    const sent = await sendOne(client, task, writer.token);
    if (sent === 'sent') report.sent += 1;
    else if (sent === 'waiting') report.waiting += 1;
    else report.errors += 1;
  }

  const capAfter = await readCap(client, token);
  for (const task of nudgeable) {
    if (capAfter.outcome !== 'allowed') {
      await client.query(
        `UPDATE seo_geo_tasks SET github_dispatch_error = $2, status = 'queued_for_claude', updated_at = NOW()
          WHERE id = $1 AND status IN ('open', 'queued_for_claude')`,
        [task.id, capAfter.reason],
      );
      report.waiting += 1;
      continue;
    }
    const nudged = await nudgeOne(client, task, writer.token);
    if (nudged === 'nudged') report.nudged += 1;
    else if (nudged === 'waiting') report.waiting += 1;
    else report.errors += 1;
  }
  return report;
}

async function readCap(client: PoolClient, token: string) {
  const artifacts = await gh(`/repos/${REPO}/actions/artifacts?name=claude-hand-run&per_page=100`, token);
  if (!artifacts.ok) return decideQueueCap(null, serverHandLimit(null));
  const since = Date.now() - HAND_WINDOW_MS;
  const marks = artifactCount(artifacts.data, since);
  const ids = artifactRunIds(artifacts.data, since);
  if (marks === null || ids === null) return decideQueueCap(null, serverHandLimit(null));

  const variable = await gh(`/repos/${REPO}/actions/variables/HAND_DAILY_RUNS_MAX`, token);
  const raw = variable.ok && variable.data && typeof variable.data === 'object'
    ? (variable.data as { value?: unknown }).value
    : null;
  const limit = serverHandLimit(typeof raw === 'string' ? raw : null);

  const { rows } = await client.query<{
    id: number; github_issue_number: number; github_issue_created_at: string;
    target_query: string | null; target_url: string | null; github_skip_comment_id: string | null;
  }>(
    `SELECT id, github_issue_number, github_issue_created_at::text, target_query, target_url, github_skip_comment_id::text
       FROM seo_geo_tasks
      WHERE github_issue_number IS NOT NULL
        AND github_issue_created_at > NOW() - interval '24 hours'`,
  );
  const runs = await listRuns(token, since);
  const dispatches: QueueDispatch[] = rows.map((r) => ({
    taskId: r.id,
    issueNumber: r.github_issue_number,
    issueCreatedAtMs: Date.parse(r.github_issue_created_at),
    title: issueTitle(r.id, r.target_query, r.target_url),
    skipSeen: r.github_skip_comment_id !== null,
  }));
  const extra = unmatchedDispatches(dispatches, ids, runs);
  return decideQueueCap(marks + extra, limit);
}

async function listRuns(token: string, sinceMs: number): Promise<HandRun[] | null> {
  const since = new Date(sinceMs).toISOString();
  const res = await gh(
    `/repos/${REPO}/actions/workflows/claude.yml/runs?per_page=100&created=>=${encodeURIComponent(since)}`,
    token,
  );
  if (!res.ok) return null;
  const list = (res.data as { workflow_runs?: unknown })?.workflow_runs;
  if (!Array.isArray(list)) return null;
  const runs: HandRun[] = [];
  for (const item of list) {
    if (typeof item !== 'object' || item === null) return null;
    const row = item as { id?: unknown; display_title?: unknown; created_at?: unknown };
    const id = Number(row.id);
    const at = typeof row.created_at === 'string' ? Date.parse(row.created_at) : NaN;
    if (!Number.isInteger(id) || !Number.isFinite(at)) return null;
    runs.push({ id, title: typeof row.display_title === 'string' ? row.display_title : '', createdAtMs: at });
  }
  return runs;
}

function publishable(task: Row): string | null {
  const text = [task.notes, task.target_url, task.target_query].filter(Boolean).join('\n');
  return secretKind(redactPII(stripDispatchControls(text)));
}

async function sendOne(client: PoolClient, task: Row, token: string): Promise<'sent' | 'waiting' | 'error'> {
  const fresh = await client.query<Row>(
    `SELECT id, owner, status, target_url, target_query, notes, github_issue_number, github_attempt_at::text,
            github_issue_created_at::text, github_skip_comment_id::text, github_nudged_skip_id::text,
            dispatch_generation, created_at::text
       FROM seo_geo_tasks WHERE id = $1`,
    [task.id],
  );
  const row = fresh.rows[0];
  if (!row || row.owner !== 'claude' || row.status === 'done' || row.status === 'unchecked') return 'waiting';
  if (row.github_issue_number) return 'sent';
  const kind = publishable(row);
  if (kind) {
    await setWaiting(client, row.id, `В тексте задачи есть секрет (${kind}). Задача не отправлена.`);
    return 'waiting';
  }
  if (row.github_attempt_at) {
    const found = await findMarker(row.id, row.github_attempt_at, token);
    if (found === 'incomplete') {
      await setWaiting(client, row.id, 'Не удалось проверить, создана ли задача на GitHub. Новая не создана.');
      return 'error';
    }
    if (found) {
      await bindIssue(client, row.id, found.number, found.url);
      return 'sent';
    }
  }
  await client.query(
    `UPDATE seo_geo_tasks SET github_attempt_at = NOW(), updated_at = NOW() WHERE id = $1 AND github_issue_number IS NULL`,
    [row.id],
  );
  const still = await client.query<{ owner: string; status: string; dispatch_generation: number }>(
    `SELECT owner, status, dispatch_generation FROM seo_geo_tasks WHERE id = $1`,
    [row.id],
  );
  const now = still.rows[0];
  if (!now || now.owner !== 'claude' || now.status === 'done' || now.status === 'unchecked' || now.dispatch_generation !== row.dispatch_generation) {
    return 'waiting';
  }
  const body = issueBody({
    id: row.id,
    notes: row.notes ? redactPII(stripDispatchControls(row.notes)) : null,
    target_url: row.target_url,
    target_query: row.target_query ? redactPII(stripDispatchControls(row.target_query)) : null,
  });
  const title = issueTitle(row.id, row.target_query ? redactPII(row.target_query) : null, row.target_url);
  const created = await gh(`/repos/${REPO}/issues`, token, {
    method: 'POST',
    body: JSON.stringify({ title, body }),
  });
  if (!created.ok) {
    const reason = created.kind === 'http'
      ? httpReason(created.status)
      : 'Не удалось проверить, создана ли задача на GitHub. Новая не создана.';
    await setWaiting(client, row.id, reason);
    return created.kind === 'http' && created.status && created.status < 500 ? 'waiting' : 'error';
  }
  const data = created.data as { number?: unknown; html_url?: unknown };
  const number = Number(data?.number);
  if (!Number.isInteger(number) || number < 1) {
    await setWaiting(client, row.id, 'Не удалось проверить, создана ли задача на GitHub. Новая не создана.');
    return 'error';
  }
  const url = typeof data.html_url === 'string' && data.html_url.startsWith(`https://github.com/${REPO}/issues/`)
    ? data.html_url
    : githubIssueUrl(number);
  try {
    const bound = await bindIssue(client, row.id, number, url);
    if (!bound) {
      await setWaiting(client, row.id, 'Номер issue не сохранился. Новая задача на GitHub не создаётся, пока не привязан этот.');
      return 'error';
    }
  } catch (err) {
    const code = (err as { code?: string }).code;
    logSwallowedFailure('seo-geo', 'сохранение номера issue', err);
    if (code !== '23505') throw err;
    await setWaiting(client, row.id, 'Номер issue уже занят другой задачей. Новая не создана.');
    return 'error';
  }
  return 'sent';
}

async function findMarker(taskId: number, attemptAt: string, token: string): Promise<{ number: number; url: string } | null | 'incomplete'> {
  const since = new Date(Date.parse(attemptAt) - 15 * 60_000).toISOString();
  for (let page = 1; page <= 5; page += 1) {
    const res = await gh(
      `/repos/${REPO}/issues?state=all&sort=created&direction=desc&since=${encodeURIComponent(since)}&per_page=100&page=${page}`,
      token,
    );
    if (!res.ok || !Array.isArray(res.data)) return 'incomplete';
    const items = res.data as Array<{ number?: unknown; html_url?: unknown; body?: unknown; pull_request?: unknown }>;
    for (const item of items) {
      if (item.pull_request) continue;
      if (typeof item.body === 'string' && item.body.includes(taskMarker(taskId)) && Number.isInteger(Number(item.number))) {
        const number = Number(item.number);
        const url = typeof item.html_url === 'string' ? item.html_url : githubIssueUrl(number);
        return { number, url };
      }
    }
    if (items.length < 100) return null;
  }
  return 'incomplete';
}

async function noteSkip(client: PoolClient, task: Row, token: string): Promise<void> {
  if (!task.github_issue_number) return;
  const comments = await listComments(task.github_issue_number, token);
  if (comments === 'incomplete') return;
  const skip = [...comments].reverse().find((c) => isHandSkipComment(c.login, c.body));
  if (!skip) return;
  await client.query(
    `UPDATE seo_geo_tasks
        SET status = 'queued_for_claude', github_skip_comment_id = $2,
            github_dispatch_error = 'Рука не взяла задачу: суточный предел. Комментарий будет отправлен, когда место освободится.',
            updated_at = NOW()
      WHERE id = $1 AND status IN ('open', 'queued_for_claude') AND github_issue_number IS NOT NULL`,
    [task.id, skip.id],
  );
}

async function nudgeOne(client: PoolClient, task: Row, token: string): Promise<'nudged' | 'waiting' | 'error'> {
  const issue = task.github_issue_number;
  const skipId = Number(task.github_skip_comment_id);
  if (!issue || !Number.isInteger(skipId)) return 'waiting';
  const comments = await listComments(issue, token);
  if (comments === 'incomplete') return 'error';
  const marker = nudgeMarker(task.id, skipId);
  if (comments.some((c) => c.body.includes(marker))) {
    await markNudged(client, task.id, skipId);
    return 'nudged';
  }
  const posted = await gh(`/repos/${REPO}/issues/${issue}/comments`, token, {
    method: 'POST',
    body: JSON.stringify({ body: nudgeBody(task.id, skipId) }),
  });
  if (!posted.ok) return posted.kind === 'http' && posted.status && posted.status < 500 ? 'waiting' : 'error';
  await markNudged(client, task.id, skipId);
  return 'nudged';
}

async function markNudged(client: PoolClient, id: number, skipId: number): Promise<void> {
  await client.query(
    `UPDATE seo_geo_tasks
        SET github_nudged_skip_id = $2, status = 'open', github_dispatch_error = NULL, updated_at = NOW()
      WHERE id = $1 AND status = 'queued_for_claude' AND github_issue_number IS NOT NULL`,
    [id, skipId],
  );
}

interface GhComment { id: number; login: string; body: string }

async function listComments(issue: number, token: string): Promise<GhComment[] | 'incomplete'> {
  const out: GhComment[] = [];
  for (let page = 1; page <= 4; page += 1) {
    const res = await gh(`/repos/${REPO}/issues/${issue}/comments?per_page=100&page=${page}`, token);
    if (!res.ok || !Array.isArray(res.data)) return 'incomplete';
    const items = res.data as Array<{ id?: unknown; body?: unknown; user?: { login?: unknown } }>;
    for (const item of items) {
      const id = Number(item.id);
      if (!Number.isInteger(id) || typeof item.body !== 'string') return 'incomplete';
      out.push({ id, login: typeof item.user?.login === 'string' ? item.user.login : '', body: item.body });
    }
    if (items.length < 100) return out;
  }
  return 'incomplete';
}

async function closeIfMerged(client: PoolClient, task: Row, token: string): Promise<boolean> {
  const issue = task.github_issue_number;
  if (!issue || task.status === 'unchecked' || task.status === 'done') return false;
  const prs = await linkedPulls(issue, token);
  if (prs === 'incomplete') return false;
  for (const pr of prs) {
    if (!pr.merged || pr.base !== 'main') continue;
    if (!mentionsClosingKeyword(pr.body, issue) && !isClaudeIssueBranch(pr.head, issue)) continue;
    const url = prUrl(pr.number);
    const line = CLOSED_NOTE(url);
    const { rowCount } = await client.query(
      `UPDATE seo_geo_tasks
          SET status = 'done', closed_by_pr_url = $2,
              notes = CASE
                WHEN notes IS NULL OR btrim(notes) = '' THEN $3
                WHEN position($2 in notes) > 0 THEN notes
                ELSE notes || E'\\n' || $3
              END,
              updated_at = NOW()
        WHERE id = $1 AND status IN ('open', 'queued_for_claude') AND github_issue_number = $4
          AND closed_by_pr_url IS NULL`,
      [task.id, url, line, issue],
    );
    return (rowCount ?? 0) > 0;
  }
  return false;
}

interface LinkedPr { number: number; merged: boolean; base: string; head: string; body: string }

async function linkedPulls(issue: number, token: string): Promise<LinkedPr[] | 'incomplete'> {
  const numbers = new Set<number>();
  for (let page = 1; page <= 4; page += 1) {
    const res = await gh(`/repos/${REPO}/issues/${issue}/timeline?per_page=100&page=${page}`, token, {
      headers: { Accept: 'application/vnd.github.mockingbird-preview+json' },
    });
    if (!res.ok || !Array.isArray(res.data)) return 'incomplete';
    const items = res.data as Array<{ event?: unknown; source?: { issue?: { number?: unknown; pull_request?: unknown } } }>;
    for (const item of items) {
      const source = item.source?.issue;
      if (source?.pull_request && Number.isInteger(Number(source.number))) numbers.add(Number(source.number));
    }
    if (items.length < 100) break;
    if (page === 4) return 'incomplete';
  }
  const refs = await gh(`/repos/${REPO}/git/matching-refs/heads/claude/issue-${issue}`, token);
  if (refs.ok && Array.isArray(refs.data)) {
    for (const ref of refs.data as Array<{ ref?: unknown }>) {
      const name = typeof ref.ref === 'string' ? ref.ref.replace(/^refs\/heads\//, '') : '';
      if (!isClaudeIssueBranch(name, issue)) continue;
      const pulls = await gh(`/repos/${REPO}/pulls?head=${encodeURIComponent(`${REPO.split('/')[0]}:${name}`)}&state=all&per_page=20`, token);
      if (!pulls.ok || !Array.isArray(pulls.data)) return 'incomplete';
      for (const pull of pulls.data as Array<{ number?: unknown }>) {
        if (Number.isInteger(Number(pull.number))) numbers.add(Number(pull.number));
      }
    }
  } else if (!refs.ok && refs.status !== 404 && refs.status !== 409) {
    return 'incomplete';
  }
  const out: LinkedPr[] = [];
  for (const number of numbers) {
    const pr = await gh(`/repos/${REPO}/pulls/${number}`, token);
    if (!pr.ok || typeof pr.data !== 'object' || pr.data === null) return 'incomplete';
    const row = pr.data as { merged?: unknown; base?: { ref?: unknown }; head?: { ref?: unknown }; body?: unknown; number?: unknown };
    out.push({
      number,
      merged: row.merged === true,
      base: typeof row.base?.ref === 'string' ? row.base.ref : '',
      head: typeof row.head?.ref === 'string' ? row.head.ref : '',
      body: typeof row.body === 'string' ? row.body : '',
    });
  }
  return out;
}
