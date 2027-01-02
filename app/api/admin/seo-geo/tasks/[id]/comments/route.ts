/** GET/POST /api/admin/seo-geo/tasks/:id/comments — комментарии команды. Не зовут модель и не пишут в GitHub. */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyCronSecret } from '@/lib/auth/cron';
import { requireAdmin } from '@/lib/auth/middleware';
import { addComment, listComments } from '@/lib/seo-geo/task-comments';
import { TASK_OWNERS } from '@/lib/seo-geo/words';

export const dynamic = 'force-dynamic';

const Id = z.coerce.number().int().positive().max(2_147_483_647);
const Query = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  after_id: z.coerce.number().int().positive().optional(),
});
const Body = z.strictObject({
  author: z.enum(TASK_OWNERS),
  body: z.string().trim().min(1, 'Комментарий пуст').max(2000, 'Комментарий длиннее 2000 символов'),
});
const fail = (error: string, status: number) => NextResponse.json({ success: false, error }, { status });

async function allowed(req: NextRequest): Promise<boolean> {
  if (verifyCronSecret(req)) return true;
  const auth = await requireAdmin(req);
  return !(auth instanceof NextResponse);
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!await allowed(req)) return fail('Нет доступа', 401);
  const id = Id.safeParse((await params).id);
  if (!id.success) return fail('Неверный номер задачи', 400);
  const q = Query.safeParse({
    limit: req.nextUrl.searchParams.get('limit') ?? undefined,
    after_id: req.nextUrl.searchParams.get('after_id') ?? undefined,
  });
  if (!q.success) return fail(q.error.issues[0].message, 400);
  try {
    const page = await listComments(id.data, q.data.limit, q.data.after_id);
    if (!page) return fail('Такой задачи нет', 404);
    return NextResponse.json({ success: true, data: page });
  } catch (err) {
    console.error('[seo-geo] комментарии не прочитались:', (err instanceof Error ? err.message : String(err)).slice(0, 200));
    return fail('Комментарии не прочитались', 500);
  }
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!await allowed(req)) return fail('Нет доступа', 401);
  const id = Id.safeParse((await params).id);
  if (!id.success) return fail('Неверный номер задачи', 400);
  const body = Body.safeParse(await req.json().catch(() => null));
  if (!body.success) return fail(body.error.issues[0].message, 400);
  try {
    const saved = await addComment(id.data, body.data.author, body.data.body);
    if (!saved.ok) return fail(saved.error, saved.code);
    return NextResponse.json({ success: true, data: saved.comment }, { status: 201 });
  } catch (err) {
    console.error('[seo-geo] комментарий не сохранён:', (err instanceof Error ? err.message : String(err)).slice(0, 200));
    return fail('Комментарий не сохранён', 500);
  }
}
