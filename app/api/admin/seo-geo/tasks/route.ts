/**
 * GET  /api/admin/seo-geo/tasks?status=open&owner=syschik — очередь задач.
 * POST — завести задачу вручную; автозадачи заводит сам замер.
 */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyCronSecret } from '@/lib/auth/cron';
import { requireAdmin } from '@/lib/auth/middleware';
import { storedPage } from '@/lib/seo-geo/measure';
import { TaskCreate } from '@/lib/seo-geo/schema';
import { TASK_OWNERS, TASK_STATUSES } from '@/lib/seo-geo/words';
import { createTask, listTasks } from '@/lib/seo-geo/store';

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
  try {
    const row = await createTask({ ...parsed.data, target_url: url });
    return row
      ? NextResponse.json({ success: true, data: row }, { status: 201 })
      : fail('Такая же задача уже открыта', 409);
  } catch (err) {
    console.error('[seo-geo] задача не заведена:', reason(err));
    return fail('Задача не заведена', 500);
  }
}
