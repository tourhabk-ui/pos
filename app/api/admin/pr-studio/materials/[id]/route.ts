/**
 * PATCH /api/admin/pr-studio/materials/[id] — правка, одобрение или архив.
 *
 * Одобрение сервер проверяет сам: линтер прогоняется по строке из базы, и
 * материал с блокирующим нарушением не одобряется, что бы ни прислал экран.
 */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth/middleware';
import { fail, reason } from '@/lib/pr-studio/http';
import { approveMaterial, archiveMaterial, MaterialInput, updateMaterial, type WriteOutcome } from '@/lib/pr-studio/materials';

export const dynamic = 'force-dynamic';

const Body = z.discriminatedUnion('action', [
  /** seen_updated_at — updatedAt материала, который открыт в форме. */
  z.object({ action: z.literal('save'), material: MaterialInput, seen_updated_at: z.string().datetime({ message: 'Не названо, какую версию материала правили' }) }),
  z.object({ action: z.literal('approve') }),
  z.object({ action: z.literal('archive') }),
]);

const STATUS_WORDS: Record<string, string> = {
  approved: 'уже одобрен', published: 'уже опубликован', archived: 'в архиве',
};

function respond(out: WriteOutcome): NextResponse {
  if (out.state === 'ok') return NextResponse.json({ success: true, data: out.material });
  if (out.state === 'not_found') return fail('Материал не найден', 404);
  if (out.state === 'locked') return fail(`Материал ${STATUS_WORDS[out.status] ?? 'в другом статусе'} — действие не выполнено`, 409);
  if (out.state === 'stale') {
    return fail(`Правка не сохранена: материал изменился после того, как вы его открыли${out.status === 'approved' ? ', и сейчас он одобрен' : ''}. Текст остался в форме`, 409);
  }
  return fail(`Одобрить нельзя: блокирующих нарушений — ${out.lint.blocking.length}`, 422, { lint: out.lint });
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAdmin(req);
  if (auth instanceof NextResponse) return auth;
  const { id: rawId } = await params;
  const id = Number(rawId);
  if (!/^\d{1,15}$/.test(rawId) || id <= 0) return fail('Номер материала неверный', 400);
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail(parsed.error.issues[0].message, 400);
  try {
    if (parsed.data.action === 'save') return respond(await updateMaterial(id, parsed.data.material, parsed.data.seen_updated_at));
    if (parsed.data.action === 'approve') return respond(await approveMaterial(id, auth.userId));
    return respond(await archiveMaterial(id));
  } catch (err) {
    console.error('[pr-studio] действие с материалом не выполнено:', reason(err));
    return fail('Действие не выполнено', 500);
  }
}
