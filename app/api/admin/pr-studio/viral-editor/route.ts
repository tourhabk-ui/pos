/**
 * POST /api/admin/pr-studio/viral-editor — заход материала по фактам: заголовок,
 * первые два предложения, чек-лист, ошибки новичков, вопрос читателям.
 * Один вызов модели на нажатие; ответ проверяет код, ничего не сохраняется.
 */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth/middleware';
import { runViralEditor } from '@/lib/pr-studio/assist';
import { assistFailure, fail } from '@/lib/pr-studio/http';
import { PR_PLATFORMS } from '@/lib/pr-studio/platforms';

export const dynamic = 'force-dynamic';

const Body = z.object({
  facts: z.string().trim().min(20, 'Сначала соберите факты').max(20_000, 'Фактов больше 20 000 знаков'),
  topic: z.string().trim().max(600).optional(),
  platform: z.enum(PR_PLATFORMS, { message: 'Неизвестная площадка' }),
});

export async function POST(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (auth instanceof NextResponse) return auth;
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail(parsed.error.issues[0].message, 400);
  const out = await runViralEditor(parsed.data);
  if (out.state !== 'ok') return assistFailure(out);
  return NextResponse.json({ success: true, data: { draft: out.draft, lint: out.lint, style: out.style } });
}
