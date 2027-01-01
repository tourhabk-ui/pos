/**
 * GET  /api/admin/seo-geo/tasks?status=open&owner=syschik — очередь задач.
 * POST — завести задачу вручную; автозадачи заводит сам замер.
 */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyCronSecret } from '@/lib/auth/cron';
import { requireAdmin } from '@/lib/auth/middleware';
import { secretKind } from '@/lib/seo-geo/comment-guard';
import { syncClaudeQueue } from '@/lib/seo-geo/github-queue';
import { storedPage } from '@/lib/seo-geo/measure';
import { TaskCreate } from '@/lib/seo-geo/schema';
import { isGithubOwner, TASK_OWNERS, TASK_STATUSES } from '@/lib/seo-geo/words';
import { createTask, getTask, listTasks } from '@/lib/seo-geo/store';

export const dynamic = 'force-dynamic';

const Filter = z.object({ status: z.enum(TASK_STATUSES).optional(), owner: z.enum(TASK_OWNERS).optional() });
const fail = (error: string, status: number) => NextResponse.json({ success: false, error }, { status });
const reason = (err: unknown) => (err instanceof Error ? err.message : String(err)).slice(0, 200);

export async function GET(req: NextRequest) {
  if (!verifyCronSecret(req)) {
    const auth = await requireAdmin(req);
    if (auth instanceof NextResponse) return auth;
  }
  const sp = req.nextUrl.searchParams;
  const f = Filter.safeParse({ status: sp.get('status') ?? undefined, owner: sp.get('owner') ?? undefined });
  if (!f.success) return fail('Неизвестный статус или исполнитель', 400);
  try {
    return NextResponse.json({ success: true, data: await listTasks(f.data) });
  } catch (err) {
    console.error('[seo-geo] очередь задач не прочиталась:', reason(err));
    return fail('Очередь задач не прочиталась', 500);
  }
}

export async function POST(req: NextRequest) {
  if (!verifyCronSecret(req)) {
    const auth = await requireAdmin(req);
    if (auth instanceof NextResponse) return auth;
  }
  const parsed = TaskCreate.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail(parsed.error.issues[0].message, 400);
  const url = parsed.data.target_url ? storedPage(parsed.data.target_url) : undefined;
  if (url === null) return fail('target_url — не страница vedarai.ru', 400);
  const secret = secretKind([parsed.data.notes, parsed.data.target_query, url].filter(Boolean).join('\n'));
  if (secret) return fail(`В тексте задачи есть секрет (${secret}). Задача не сохранена и не отправлена.`, 422);
  try {
    const row = await createTask({ ...parsed.data, target_url: url });
    if (!row) return fail('Такая же задача уже открыта', 409);
    if (isGithubOwner(row.owner)) {
      await syncClaudeQueue().catch((err: unknown) => {
        console.error('[seo-geo] очередь GitHub не разобрана:', reason(err));
      });
    }
    const fresh = isGithubOwner(row.owner) ? await getTask(row.id) : row;
    return NextResponse.json({ success: true, data: fresh ?? row }, { status: 201 });
  } catch (err) {
    console.error('[seo-geo] задача не заведена:', reason(err));
    return fail('Задача не заведена', 500);
  }
}
