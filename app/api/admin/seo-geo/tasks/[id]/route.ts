/** PATCH /api/admin/seo-geo/tasks/:id — исполнитель, пометка, срок, закрытие. */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyCronSecret } from '@/lib/auth/cron';
import { requireAdmin } from '@/lib/auth/middleware';
import { secretKind } from '@/lib/seo-geo/comment-guard';
import { syncClaudeQueue } from '@/lib/seo-geo/github-queue';
import { TaskPatch } from '@/lib/seo-geo/schema';
import { isGithubOwner } from '@/lib/seo-geo/words';
import { getTask, patchTask } from '@/lib/seo-geo/store';

const Id = z.coerce.number().int().positive().max(2_147_483_647);
const fail = (error: string, status: number) => NextResponse.json({ success: false, error }, { status });

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!verifyCronSecret(req)) {
    const auth = await requireAdmin(req);
    if (auth instanceof NextResponse) return auth;
  }
  const id = Id.safeParse((await params).id);
  if (!id.success) return fail('Неверный номер задачи', 400);
  const body = TaskPatch.safeParse(await req.json().catch(() => null));
  if (!body.success) return fail(body.error.issues[0].message, 400);
  if (body.data.notes) {
    const kind = secretKind(body.data.notes);
    if (kind) return fail(`В тексте задачи есть секрет (${kind}). Задача не сохранена и не отправлена.`, 422);
  }
  if (body.data.owner && isGithubOwner(body.data.owner)) {
    const current = await getTask(id.data);
    if (current) {
      const kind = secretKind([current.notes, current.target_url, current.target_query, body.data.notes].filter(Boolean).join('\n'));
      if (kind) return fail(`В тексте задачи есть секрет (${kind}). Задача не отправлена. Перепишите пометку без секрета.`, 422);
    }
  }
  try {
    const r = await patchTask(id.data, body.data);
    if (!r.ok) return fail(r.error, r.code);
    if (isGithubOwner(r.task.owner) && r.task.status !== 'done' && r.task.status !== 'unchecked') {
      await syncClaudeQueue().catch((err: unknown) => {
        console.error('[seo-geo] очередь GitHub не разобрана:', (err instanceof Error ? err.message : String(err)).slice(0, 200));
      });
    }
    const fresh = await getTask(id.data);
    return NextResponse.json({ success: true, data: fresh ?? r.task });
  } catch (err) {
    console.error('[seo-geo] задача не изменена:', (err instanceof Error ? err.message : String(err)).slice(0, 200));
    return fail('Задача не изменена', 500);
  }
}
