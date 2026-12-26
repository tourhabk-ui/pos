/** PATCH /api/admin/seo-geo/tasks/:id — исполнитель, пометка, срок, закрытие. */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyCronSecret } from '@/lib/auth/cron';
import { requireAdmin } from '@/lib/auth/middleware';
import { TaskPatch } from '@/lib/seo-geo/schema';
import { patchTask } from '@/lib/seo-geo/store';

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
  try {
    const r = await patchTask(id.data, body.data);
    return r.ok ? NextResponse.json({ success: true }) : fail(r.error, r.code);
  } catch (err) {
    console.error('[seo-geo] задача не изменена:', (err instanceof Error ? err.message : String(err)).slice(0, 200));
    return fail('Задача не изменена', 500);
  }
}
