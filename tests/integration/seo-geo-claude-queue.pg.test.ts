/**
 * Очередь Клода и комментарии на настоящем PostgreSQL. GitHub подменён:
 * настоящих issue тест не создаёт.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { NextRequest } from 'next/server';
import { createTestDatabase } from '../helpers/pg-schema';

const PG_URL = process.env.KERNEL_PG_TEST_URL ?? '';
const withPg = PG_URL ? describe : describe.skip;
if (!PG_URL) console.warn('[seo-geo-claude] KERNEL_PG_TEST_URL не задан — тест ПРОПУЩЕН (не прогнан, а не зелёный)');

const SECRET = 'seo-geo-claude-test-secret';
const joinParts = (...parts: string[]) => parts.join('');

interface Issue { number: number; title: string; body: string }
interface Pr { number: number; merged: boolean; base: string; head: string; body: string }
interface Comment { id: number; body: string; login: string }

withPg('очередь Клода', () => {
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
  let artifacts: unknown = { artifacts: [] as unknown[] };
  let variable: string | null = '12';
  let artifactsStatus = 200;
  let postMode: 'ok' | 'created-then-500' = 'ok';
  let githubCalls = 0;
  const originalFetch = globalThis.fetch;

  const req = (path: string, method = 'GET', body?: unknown, secret: string | null = SECRET) =>
    new NextRequest(`https://vedarai.ru/api/admin/seo-geo${path}`, {
      method,
      headers: secret ? { authorization: `Bearer ${secret}` } : {},
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  const read = async (res: Response) => ({ status: res.status, body: await res.json() as { success: boolean; error?: string; data?: Record<string, unknown> } });
  const postTask = (body: unknown, secret: string | null = SECRET) => routes.tasks.POST(req('/tasks', 'POST', body, secret));
  const patch = (id: number, body: unknown, secret: string | null = SECRET) =>
    routes.task.PATCH(req(`/tasks/${id}`, 'PATCH', body, secret), { params: Promise.resolve({ id: String(id) }) });
  const sync = (secret: string | null = SECRET) => routes.sync.POST(req('/tasks/claude-sync', 'POST', {}, secret));
  const comment = (id: number, body: unknown, method = 'POST', secret: string | null = SECRET) =>
    (method === 'GET' ? routes.comments.GET : routes.comments.POST)(
      req(`/tasks/${id}/comments`, method, method === 'POST' ? body : undefined, secret),
      { params: Promise.resolve({ id: String(id) }) },
    );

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
      githubCalls += 1;
      const path = new URL(url).pathname;
      const method = init?.method ?? 'GET';
      if (path.endsWith('/actions/artifacts')) return json(artifacts, artifactsStatus);
      if (path.endsWith('/actions/variables/HAND_DAILY_RUNS_MAX')) {
        return variable === null ? json({ message: 'not found' }, 404) : json({ value: variable });
      }
      if (path.endsWith('/actions/workflows/claude.yml/runs')) return json({ workflow_runs: [] });
      if (method === 'POST' && path === '/repos/tourhabk-ui/pos/issues') {
        const payload = JSON.parse(String(init?.body)) as { title: string; body: string };
        const issue = { number: 500 + issues.length, title: payload.title, body: payload.body };
        issues.push(issue);
        if (postMode === 'created-then-500') {
          postMode = 'ok';
          return json({ message: 'unavailable' }, 500);
        }
        return json({ number: issue.number, html_url: `https://github.com/tourhabk-ui/pos/issues/${issue.number}` }, 201);
      }
      const issueMatch = path.match(/\/issues\/(\d+)$/);
      if (issueMatch && method === 'GET') {
        const number = Number(issueMatch[1]);
        const issue = issues.find((i) => i.number === number);
        return issue ? json({ ...issue, state: 'open' }) : json({ message: 'missing' }, 404);
      }
      if (method === 'GET' && path === '/repos/tourhabk-ui/pos/issues') {
        return json(issues.map((i) => ({ ...i, html_url: `https://github.com/tourhabk-ui/pos/issues/${i.number}` })));
      }
      const listComments = path.match(/\/issues\/(\d+)\/comments$/);
      if (listComments && method === 'GET') {
        return json((comments.get(Number(listComments[1])) ?? []).map((c) => ({ id: c.id, body: c.body, user: { login: c.login } })));
      }
      if (listComments && method === 'POST') {
        const payload = JSON.parse(String(init?.body)) as { body: string };
        const list = comments.get(Number(listComments[1])) ?? [];
        const row = { id: 900 + list.length, body: payload.body, user: { login: 'vedar' } };
        list.push({ id: row.id, body: row.body, login: 'vedar' });
        comments.set(Number(listComments[1]), list);
        return json(row, 201);
      }
      const timeline = path.match(/\/issues\/(\d+)\/timeline$/);
      if (timeline) {
        const number = Number(timeline[1]);
        const linked = prs.filter((p) => p.body.includes(`#${number}`) || p.head.startsWith(`claude/issue-${number}`));
        return json(linked.map((p) => ({ event: 'cross-referenced', source: { issue: { number: p.number, pull_request: { url: 'x' } } } })));
      }
      if (path.includes('/git/matching-refs/')) return json([]);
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
    const dbUrl = await createTestDatabase(PG_URL, 'seo_geo_claude_queue_test');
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
    target_url: 'https://vedarai.ru/fish', notes: 'Переписать заголовок', owner: 'claude', ...over,
  });

  it('без секрета не пускает и не читает задачу', async () => {
    expect((await postTask(taskBody(), null)).status).toBe(401);
    expect((await patch(1, { owner: 'claude' }, null)).status).toBe(401);
    expect((await comment(1, { author: 'flo', body: 'текст' }, 'POST', null)).status).toBe(401);
    expect((await comment(1, undefined, 'GET', null)).status).toBe(401);
    expect((await sync(null)).status).toBe(401);
    expect((await sync('wrong')).status).toBe(401);
  });

  it('неизвестный исполнитель — отказ, Клод создаёт один issue и сохраняет номер', async () => {
    expect((await postTask({ ...taskBody(), owner: 'nobody' })).status).toBe(400);
    const made = await read(await postTask(taskBody()));
    expect(made.status).toBe(201);
    expect(made.body.data).toMatchObject({
      owner: 'claude', status: 'open', github_issue_number: issues[0]?.number,
    });
    expect(String(made.body.data?.github_issue_url)).toContain('/issues/');
    expect(issues).toHaveLength(1);
    expect(issues[0]?.title.startsWith('Ведар, задача №')).toBe(true);
    expect(issues[0]?.title.length).toBeLessThanOrEqual(256);
    expect(issues[0]?.body.startsWith('@claude Реализуй задачу из очереди Ведара')).toBe(true);
    expect(issues[0]?.body).toContain(`#task-${made.body.data?.id}`);
    expect(issues[0]?.body).not.toContain('scout-proposal');
    const again = await read(await patch(made.body.data!.id as number, { owner: 'claude', notes: 'ещё строка' }));
    expect(again.status).toBe(200);
    expect(issues).toHaveLength(1);
  });

  it('секрет не сохраняется и не уходит в GitHub', async () => {
    const before = issues.length;
    const secret = joinParts('ghp_', 'b'.repeat(36));
    const res = await read(await postTask(taskBody({ notes: `ключ ${secret}`, target_url: 'https://vedarai.ru/secret-page' })));
    expect(res.status).toBe(422);
    expect(res.body.error).not.toContain(secret);
    expect(issues).toHaveLength(before);
    const stored = await pool.query(`SELECT id FROM seo_geo_tasks WHERE target_url = 'https://vedarai.ru/secret-page'`);
    expect(stored.rows).toHaveLength(0);
  });

  it('повтор, параллельные запросы и переназначение не создают второй issue', async () => {
    const made = await read(await postTask(taskBody({ target_url: 'https://vedarai.ru/parallel', notes: 'параллель' })));
    const id = made.body.data!.id as number;
    const before = issues.length;
    await Promise.all([
      patch(id, { owner: 'claude' }),
      patch(id, { notes: 'правка' }),
      sync(),
    ]);
    expect(issues).toHaveLength(before);
    const away = await read(await patch(id, { owner: 'flo' }));
    expect(away.body.data).toMatchObject({ owner: 'flo', github_issue_number: made.body.data?.github_issue_number });
    const back = await read(await patch(id, { owner: 'claude' }));
    expect(back.body.data?.github_issue_number).toBe(made.body.data?.github_issue_number);
    expect(issues).toHaveLength(before);
  });

  it('сбой после создания issue не плодит второй: следующая попытка привязывает маркер', async () => {
    postMode = 'created-then-500';
    const made = await read(await postTask(taskBody({ target_url: 'https://vedarai.ru/retry', notes: 'повтор после сбоя' })));
    expect(made.status).toBe(201);
    expect(made.body.data?.status).toBe('queued_for_claude');
    expect(made.body.data?.github_issue_number ?? null).toBeNull();
    expect(issues).toHaveLength(issues.length);
    const id = made.body.data!.id as number;
    const markerCount = issues.filter((i) => String(i.body).includes(`vedar-seo-geo-task:${id}`)).length;
    expect(markerCount).toBe(1);
    const again = await read(await sync());
    expect(again.status).toBe(200);
    const row = await pool.query(`SELECT github_issue_number, status FROM seo_geo_tasks WHERE id = $1`, [id]);
    expect(row.rows[0].github_issue_number).toBeTruthy();
    expect(issues.filter((i) => String(i.body).includes(`vedar-seo-geo-task:${id}`))).toHaveLength(1);
  });

  it('12 запусков не пускают, 11 пускают; старые и чужие отметки не считаются; ошибка чтения не равна нулю', async () => {
    await pool.query(`UPDATE seo_geo_tasks SET github_issue_created_at = NOW() - interval '48 hours' WHERE github_issue_number IS NOT NULL`);
    const mark = (iso: string, name = 'claude-hand-run') => ({ name, created_at: iso, workflow_run: { id: Math.random() } });
    const recent = new Date().toISOString();
    const old = new Date(Date.now() - 48 * 3_600_000).toISOString();
    artifacts = { artifacts: [...Array.from({ length: 12 }, () => mark(recent)), mark(old), mark(recent, 'hand-usage')] };
    const full = await read(await postTask(taskBody({ target_url: 'https://vedarai.ru/cap-full', notes: 'предел' })));
    expect(full.body.data?.status).toBe('queued_for_claude');
    expect(String(full.body.data?.github_dispatch_error)).toContain('предел');
    const fullIssues = issues.length;

    artifacts = { artifacts: [...Array.from({ length: 11 }, () => mark(recent)), mark(old), mark(recent, 'hand-usage')] };
    const room = await read(await postTask(taskBody({ target_url: 'https://vedarai.ru/cap-room', notes: 'есть место' })));
    expect(room.body.data?.status).toBe('open');
    expect(issues.length).toBe(fullIssues + 1);

    artifactsStatus = 500;
    const unread = await read(await postTask(taskBody({ target_url: 'https://vedarai.ru/cap-unknown', notes: 'не прочиталось' })));
    expect(unread.body.data?.status).toBe('queued_for_claude');
    expect(String(unread.body.data?.github_dispatch_error)).toContain('прочитать');
    artifactsStatus = 200;
    artifacts = { artifacts: [] };
  });

  it('без пишущего токена задача ждёт и называет переменную, в GitHub не ходит', async () => {
    delete process.env.GITHUB_TOKEN;
    const calls = githubCalls;
    const waiting = await read(await postTask(taskBody({ target_url: 'https://vedarai.ru/no-token', notes: 'нет токена' })));
    expect(waiting.body.data?.status).toBe('queued_for_claude');
    expect(String(waiting.body.data?.github_dispatch_error)).toContain('GITHUB_ISSUES_TOKEN');
    expect(githubCalls).toBe(calls);
    process.env.GITHUB_TOKEN = 'test-write-token';
  });

  it('отложенные уходят по времени постановки, пропуск руки шлёт один комментарий в тот же issue', async () => {
    await pool.query(`UPDATE seo_geo_tasks SET github_issue_created_at = NOW() - interval '48 hours' WHERE github_issue_number IS NOT NULL`);
    variable = '1';
    artifacts = { artifacts: [] };
    const first = await read(await postTask(taskBody({ target_url: 'https://vedarai.ru/fifo-1', notes: 'первая' })));
    const second = await read(await postTask(taskBody({ target_url: 'https://vedarai.ru/fifo-2', notes: 'вторая' })));
    expect(first.body.data?.status).toBe('open');
    expect(second.body.data?.status).toBe('queued_for_claude');
    const issueNumber = first.body.data!.github_issue_number as number;
    comments.set(issueNumber, [{ id: 42, body: 'Рука не запущена: суточный предел исчерпан', login: 'github-actions[bot]' }]);
    artifacts = { artifacts: [{ name: 'claude-hand-run', created_at: new Date().toISOString(), workflow_run: { id: 1 } }] };
    await sync();
    const skipped = await pool.query(`SELECT status, github_issue_number FROM seo_geo_tasks WHERE id = $1`, [first.body.data!.id]);
    expect(skipped.rows[0]).toMatchObject({ status: 'queued_for_claude', github_issue_number: issueNumber });
    variable = '12';
    artifacts = { artifacts: [] };
    await sync();
    const nudged = comments.get(issueNumber) ?? [];
    expect(nudged.filter((c) => c.body.includes('@claude') && c.login === 'vedar')).toHaveLength(1);
    await sync();
    expect((comments.get(issueNumber) ?? []).filter((c) => c.body.includes('@claude') && c.login === 'vedar')).toHaveLength(1);
    comments.set(issueNumber, [...(comments.get(issueNumber) ?? []), { id: 43, body: 'Рука не запущена: я так думаю', login: 'tourist' }]);
    const before = (comments.get(issueNumber) ?? []).length;
    await sync();
    expect((comments.get(issueNumber) ?? []).length).toBe(before);
  });

  it('слитый связанный PR закрывает один раз; неслитый, чужой и упоминание — нет; unchecked не трогается', async () => {
    const made = await read(await postTask(taskBody({ target_url: 'https://vedarai.ru/merge', notes: 'слияние' })));
    const id = made.body.data!.id as number;
    const issue = made.body.data!.github_issue_number as number;
    prs.push({ number: 9001, merged: false, base: 'main', head: 'feature', body: `see #${issue}` });
    await sync();
    let row = await pool.query(`SELECT status, notes, closed_by_pr_url FROM seo_geo_tasks WHERE id = $1`, [id]);
    expect(row.rows[0].status).toBe('open');
    prs[0] = { number: 9001, merged: false, base: 'main', head: `claude/issue-${issue}`, body: 'без слова' };
    await sync();
    row = await pool.query(`SELECT status FROM seo_geo_tasks WHERE id = $1`, [id]);
    expect(row.rows[0].status).toBe('open');
    prs[0] = { number: 9001, merged: true, base: 'main', head: `claude/issue-${issue}-2`, body: `Closes #${issue}0` };
    await sync();
    row = await pool.query(`SELECT status, notes, closed_by_pr_url FROM seo_geo_tasks WHERE id = $1`, [id]);
    expect(row.rows[0].status).toBe('done');
    expect(row.rows[0].closed_by_pr_url).toBe('https://github.com/tourhabk-ui/pos/pull/9001');
    expect(String(row.rows[0].notes).match(/pull\/9001/g)).toHaveLength(1);
    await sync();
    row = await pool.query(`SELECT notes FROM seo_geo_tasks WHERE id = $1`, [id]);
    expect(String(row.rows[0].notes).match(/pull\/9001/g)).toHaveLength(1);

    const held = await read(await postTask(taskBody({ target_url: 'https://vedarai.ru/unchecked', notes: 'снята' })));
    const heldId = held.body.data!.id as number;
    await patch(heldId, { status: 'unchecked' });
    prs.push({ number: 9002, merged: true, base: 'main', head: 'claude/issue-1', body: `Closes #${held.body.data!.github_issue_number}` });
    await sync();
    const heldRow = await pool.query(`SELECT status FROM seo_geo_tasks WHERE id = $1`, [heldId]);
    expect(heldRow.rows[0].status).toBe('unchecked');
  });

  it('комментарии: автор, длина, вежливость, повтор, секрет, параллельные одинаковые', async () => {
    const made = await read(await postTask({ target_url: 'https://vedarai.ru/comments', notes: 'комментарии', owner: 'flo' }));
    const id = made.body.data!.id as number;
    expect((await comment(id, { author: 'nobody', body: 'текст' })).status).toBe(400);
    expect((await comment(id, { author: 'flo', body: '' })).status).toBe(400);
    expect((await comment(id, { author: 'flo', body: 'я'.repeat(2001) })).status).toBe(400);
    expect((await comment(999_999, { author: 'flo', body: 'нет задачи' })).status).toBe(404);
    expect((await comment(id, { author: 'flo', body: 'спасибо' })).status).toBe(422);
    expect((await comment(id, { author: 'flo', body: '\u{1F44D}' })).status).toBe(422);
    const useful = await read(await comment(id, { author: 'flo', body: 'Спасибо, теперь проверь /fish' }));
    expect(useful.status).toBe(201);
    const long = await read(await comment(id, { author: 'glo', body: 'я'.repeat(2000) }));
    expect(long.status).toBe(201);
    const secret = joinParts('sk-ant-api03-', 'c'.repeat(32));
    const hidden = await read(await comment(id, { author: 'eskiz', body: `ключ ${secret}` }));
    expect(hidden.status).toBe(422);
    expect(hidden.body.error).not.toContain(secret);
    const same = comment(id, { author: 'flo', body: 'повтори меня' });
    const parallel = await Promise.all([same, comment(id, { author: 'flo', body: 'повтори меня' })]);
    expect(parallel.map((r) => r.status).sort()).toEqual([201, 422]);
    const listed = await read(await comment(id, undefined, 'GET'));
    expect(listed.status).toBe(200);
    const bodies = (listed.body.data!.comments as Array<{ body: string }>).map((c) => c.body);
    expect(bodies).toContain('Спасибо, теперь проверь /fish');
    expect(bodies.join('\n')).not.toContain(secret);
  });
});
