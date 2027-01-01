/**
 * Исполнитель Duet на настоящем PostgreSQL. GitHub подменён: настоящих issue
 * тест не создаёт. Проверяет: issue с меткой duet и без упоминания руки,
 * метка создаётся, если её нет, предел руки Duet не читает, комментарии issue
 * возвращаются в задачу один раз и обновляются правкой, слитый PR закрывает.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { NextRequest } from 'next/server';
import { createTestDatabase } from '../helpers/pg-schema';

const PG_URL = process.env.KERNEL_PG_TEST_URL ?? '';
const withPg = PG_URL ? describe : describe.skip;
if (!PG_URL) console.warn('[seo-geo-duet] KERNEL_PG_TEST_URL не задан — тест ПРОПУЩЕН (не прогнан, а не зелёный)');

const SECRET = 'seo-geo-duet-test-secret';
const joinParts = (...parts: string[]) => parts.join('');

interface Issue { number: number; title: string; body: string; labels: string[] }
interface Pr { number: number; merged: boolean; base: string; head: string; body: string }
interface Comment { id: number; body: string; login: string; created_at: string }

withPg('исполнитель Duet', () => {
  let pool: Pool;
  let routes: {
    tasks: typeof import('@/app/api/admin/seo-geo/tasks/route');
    task: typeof import('@/app/api/admin/seo-geo/tasks/[id]/route');
    comments: typeof import('@/app/api/admin/seo-geo/tasks/[id]/comments/route');
    sync: typeof import('@/app/api/admin/seo-geo/tasks/claude-sync/route');
  };
  const issues: Issue[] = [];
  const prs: Pr[] = [];
  const comments = new Map<number, Comment[]>();
  let labelExists = false;
  let labelPosts = 0;
  let actionsCalls = 0;
  let commentPosts = 0;
  const originalFetch = globalThis.fetch;

  const req = (path: string, method = 'GET', body?: unknown, secret: string | null = SECRET) =>
    new NextRequest(`https://vedarai.ru/api/admin/seo-geo${path}`, {
      method,
      headers: secret ? { authorization: `Bearer ${secret}` } : {},
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  const read = async (res: Response) => ({ status: res.status, body: await res.json() as { success: boolean; error?: string; data?: Record<string, unknown> } });
  const postTask = (body: unknown) => routes.tasks.POST(req('/tasks', 'POST', body));
  const patch = (id: number, body: unknown) =>
    routes.task.PATCH(req(`/tasks/${id}`, 'PATCH', body), { params: Promise.resolve({ id: String(id) }) });
  const sync = async () => read(await routes.sync.POST(req('/tasks/claude-sync', 'POST', {})));
  const listTaskComments = async (id: number) => {
    const res = await read(await routes.comments.GET(req(`/tasks/${id}/comments`), { params: Promise.resolve({ id: String(id) }) }));
    return (res.body.data?.comments ?? []) as Array<{ author: string; body: string; github_login: string | null; created_at: string }>;
  };

  function json(data: unknown, status = 200) {
    return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
  }

  beforeAll(async () => {
    process.env.GITHUB_TOKEN = 'test-write-token';
    delete process.env.GITHUB_ISSUES_TOKEN;
    delete process.env.GITHUB_API_TOKEN;
    delete process.env.GITHUB_PROXY_BASE;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (!url.includes('api.github.com') && !url.includes('/gh-api/')) return originalFetch(input, init);
      const path = new URL(url).pathname;
      const method = init?.method ?? 'GET';
      if (path.includes('/actions/')) {
        actionsCalls += 1;
        return json({ artifacts: [], workflow_runs: [] });
      }
      if (path === '/repos/tourhabk-ui/pos/labels/duet') {
        return labelExists ? json({ name: 'duet' }) : json({ message: 'Not Found' }, 404);
      }
      if (path === '/repos/tourhabk-ui/pos/labels' && method === 'POST') {
        labelPosts += 1;
        labelExists = true;
        return json({ name: 'duet' }, 201);
      }
      if (method === 'POST' && path === '/repos/tourhabk-ui/pos/issues') {
        const payload = JSON.parse(String(init?.body)) as { title: string; body: string; labels?: string[] };
        const issue = { number: 700 + issues.length, title: payload.title, body: payload.body, labels: payload.labels ?? [] };
        issues.push(issue);
        return json({ number: issue.number, html_url: `https://github.com/tourhabk-ui/pos/issues/${issue.number}` }, 201);
      }
      if (method === 'GET' && path === '/repos/tourhabk-ui/pos/issues') {
        return json(issues.map((i) => ({ ...i, html_url: `https://github.com/tourhabk-ui/pos/issues/${i.number}` })));
      }
      const listComments = path.match(/\/issues\/(\d+)\/comments$/);
      if (listComments && method === 'GET') {
        return json((comments.get(Number(listComments[1])) ?? []).map((c) => ({
          id: c.id, body: c.body, created_at: c.created_at, user: { login: c.login },
        })));
      }
      if (listComments && method === 'POST') {
        commentPosts += 1;
        return json({ id: 1 }, 201);
      }
      const timeline = path.match(/\/issues\/(\d+)\/timeline$/);
      if (timeline) {
        const number = Number(timeline[1]);
        const linked = prs.filter((p) => p.body.includes(`#${number}`));
        return json(linked.map((p) => ({ event: 'cross-referenced', source: { issue: { number: p.number, pull_request: { url: 'x' } } } })));
      }
      const refs = path.match(/\/git\/matching-refs\/heads\/(.+)$/);
      if (refs) {
        const prefix = decodeURIComponent(refs[1]);
        return json(prs.filter((p) => p.head.startsWith(prefix)).map((p) => ({ ref: `refs/heads/${p.head}` })));
      }
      if (method === 'GET' && path === '/repos/tourhabk-ui/pos/pulls') {
        const head = new URL(url).searchParams.get('head')?.split(':')[1] ?? '';
        return json(prs.filter((p) => p.head === head).map((p) => ({ number: p.number })));
      }
      const pull = path.match(/\/pulls\/(\d+)$/);
      if (pull) {
        const row = prs.find((p) => p.number === Number(pull[1]));
        return row
          ? json({ number: row.number, merged: row.merged, base: { ref: row.base }, head: { ref: row.head }, body: row.body })
          : json({ message: 'missing' }, 404);
      }
      return json({ message: 'unmocked' }, 404);
    }) as typeof fetch;

    const { Pool: PgPool } = await import('pg');
    const dbUrl = await createTestDatabase(PG_URL, 'seo_geo_duet_queue_test');
    pool = new PgPool({ connectionString: dbUrl, max: 4 });
    process.env.DATABASE_URL = dbUrl;
    process.env.DATABASE_SSL = 'false';
    process.env.CRON_SECRET = SECRET;
    routes = {
      tasks: await import('@/app/api/admin/seo-geo/tasks/route'),
      task: await import('@/app/api/admin/seo-geo/tasks/[id]/route'),
      comments: await import('@/app/api/admin/seo-geo/tasks/[id]/comments/route'),
      sync: await import('@/app/api/admin/seo-geo/tasks/claude-sync/route'),
    };
  }, 300_000);

  afterAll(async () => {
    globalThis.fetch = originalFetch;
    const { pool: appPool } = await import('@/lib/db-pool');
    await Promise.resolve(appPool.end()).catch(() => undefined);
    await pool?.end().catch(() => undefined);
  });

  const taskBody = (over: Record<string, unknown> = {}) => ({
    target_url: 'https://vedarai.ru/fish', notes: 'Переписать заголовок, @claude не зови', owner: 'duet', ...over,
  });

  it('Duet создаёт один issue с меткой duet, без упоминания руки; метку создаёт, если её нет; предел руки не читает', async () => {
    const made = await read(await postTask(taskBody()));
    expect(made.status).toBe(201);
    expect(made.body.data).toMatchObject({ owner: 'duet', status: 'open', github_issue_number: 700 });
    expect(labelPosts).toBe(1);
    expect(actionsCalls).toBe(0);
    expect(issues).toHaveLength(1);
    const issue = issues[0]!;
    expect(issue.labels).toEqual(['duet']);
    expect(`${issue.title}\n${issue.body}`).not.toMatch(/@claude/i);
    expect(issue.body).toContain('<!-- vedar-duet -->');
    expect(issue.body).toContain(`vedar-seo-geo-task:${made.body.data?.id}`);
    expect(issue.body).toContain('Closes #');

    const again = await read(await patch(made.body.data!.id as number, { owner: 'duet', notes: 'ещё строка' }));
    expect(again.status).toBe(200);
    await sync();
    expect(issues).toHaveLength(1);
    expect(labelPosts).toBe(1);
  });

  it('назначение на Duet существующей задачи создаёт issue; метку второй раз не создаёт', async () => {
    const made = await read(await postTask(taskBody({ owner: 'flo', target_url: 'https://vedarai.ru/reassign' })));
    expect(made.body.data?.github_issue_number ?? null).toBeNull();
    const moved = await read(await patch(made.body.data!.id as number, { owner: 'duet' }));
    expect(moved.body.data).toMatchObject({ owner: 'duet', status: 'open' });
    expect(moved.body.data?.github_issue_number).toBe(issues[issues.length - 1]?.number);
    expect(issues[issues.length - 1]?.labels).toEqual(['duet']);
    expect(labelPosts).toBe(1);
    expect(actionsCalls).toBe(0);
  });

  it('без пишущего токена задача Duet остаётся open, называет переменную и в GitHub не ходит', async () => {
    delete process.env.GITHUB_TOKEN;
    const before = issues.length;
    const waiting = await read(await postTask(taskBody({ target_url: 'https://vedarai.ru/no-token' })));
    expect(waiting.body.data?.status).toBe('open');
    expect(waiting.body.data?.github_issue_number ?? null).toBeNull();
    expect(String(waiting.body.data?.github_dispatch_error)).toContain('GITHUB_ISSUES_TOKEN');
    expect(issues).toHaveLength(before);
    process.env.GITHUB_TOKEN = 'test-write-token';
    await sync();
    const row = await pool.query(`SELECT github_issue_number, github_dispatch_error FROM seo_geo_tasks WHERE id = $1`, [waiting.body.data!.id]);
    expect(row.rows[0].github_issue_number).toBe(issues[issues.length - 1]?.number);
    expect(row.rows[0].github_dispatch_error).toBeNull();
  });

  it('смена исполнителя до отправки отменяет её: issue не создаётся', async () => {
    delete process.env.GITHUB_TOKEN;
    const made = await read(await postTask(taskBody({ target_url: 'https://vedarai.ru/cancel' })));
    const away = await read(await patch(made.body.data!.id as number, { owner: 'glo' }));
    expect(away.body.data).toMatchObject({ owner: 'glo', github_dispatch_error: null });
    process.env.GITHUB_TOKEN = 'test-write-token';
    const before = issues.length;
    await sync();
    expect(issues).toHaveLength(before);
  });

  it('комментарии issue возвращаются в задачу один раз, правка меняет текст; секрет и вежливость не переносятся; в GitHub не пишет', async () => {
    const made = await read(await postTask(taskBody({ target_url: 'https://vedarai.ru/comments' })));
    const id = made.body.data!.id as number;
    const issue = made.body.data!.github_issue_number as number;
    const secret = joinParts('ghp_', 'z'.repeat(36));
    comments.set(issue, [
      { id: 5001, body: 'Сделано: заголовок переписан, PR #1 открыт', login: 'duet-bot', created_at: '2027-01-02T01:00:00Z' },
      { id: 5002, body: 'спасибо', login: 'flo', created_at: '2027-01-02T01:05:00Z' },
      { id: 5003, body: `ключ ${secret}`, login: 'someone', created_at: '2027-01-02T01:06:00Z' },
      { id: 5004, body: 'я'.repeat(2500), login: 'flo', created_at: '2027-01-02T01:07:00Z' },
    ]);
    const first = await sync();
    expect(first.body.data?.comments).toBe(2);
    let rows = await listTaskComments(id);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ author: 'duet', github_login: 'duet-bot', body: 'Сделано: заголовок переписан, PR #1 открыт' });
    expect(rows[0]?.created_at.startsWith('2027-01-02')).toBe(true);
    expect(rows[1]?.body.length).toBe(2000);
    expect(rows.map((r) => r.body).join('\n')).not.toContain(secret);

    const second = await sync();
    expect(second.body.data?.comments).toBe(0);
    expect(await listTaskComments(id)).toHaveLength(2);

    comments.get(issue)![0] = { ...comments.get(issue)![0]!, body: 'Сделано: заголовок и описание переписаны' };
    const edited = await sync();
    expect(edited.body.data?.comments).toBe(1);
    rows = await listTaskComments(id);
    expect(rows).toHaveLength(2);
    expect(rows[0]?.body).toBe('Сделано: заголовок и описание переписаны');
    expect(commentPosts).toBe(0);
  });

  it('комментарий issue чужого исполнителя в задачу не переносится', async () => {
    const made = await read(await postTask(taskBody({ target_url: 'https://vedarai.ru/foreign' })));
    const id = made.body.data!.id as number;
    const issue = made.body.data!.github_issue_number as number;
    await patch(id, { owner: 'flo' });
    comments.set(issue, [{ id: 6001, body: 'Комментарий после передачи Фло', login: 'x', created_at: '2027-01-02T02:00:00Z' }]);
    await sync();
    expect(await listTaskComments(id)).toHaveLength(0);
  });

  it('слитый PR из ветки duet/issue-N или с Closes закрывает задачу; неслитый — нет', async () => {
    const made = await read(await postTask(taskBody({ target_url: 'https://vedarai.ru/merge' })));
    const id = made.body.data!.id as number;
    const issue = made.body.data!.github_issue_number as number;
    prs.push({ number: 9101, merged: false, base: 'main', head: `duet/issue-${issue}`, body: 'без слова' });
    await sync();
    let row = await pool.query(`SELECT status FROM seo_geo_tasks WHERE id = $1`, [id]);
    expect(row.rows[0].status).toBe('open');
    prs[prs.length - 1] = { number: 9101, merged: true, base: 'main', head: `duet/issue-${issue}`, body: 'без слова' };
    await sync();
    row = await pool.query(`SELECT status, closed_by_pr_url FROM seo_geo_tasks WHERE id = $1`, [id]);
    expect(row.rows[0]).toMatchObject({ status: 'done', closed_by_pr_url: 'https://github.com/tourhabk-ui/pos/pull/9101' });
    expect(actionsCalls).toBe(0);
  });
});
