/**
 * GET  /api/admin/pr-studio/registry — реестр публикаций с переходами по UTM
 *      и строкой о последнем замере ИИ-поиска.
 * POST — загрузка списка публикаций: сначала разбор (preview), запись — только
 *      строк, которые человек подтвердил (apply).
 */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth/middleware';
import { fail, reason } from '@/lib/pr-studio/http';
import { applyImport, loadRegistry, previewImport } from '@/lib/pr-studio/registry';

export const dynamic = 'force-dynamic';

const Text = z.string().min(1, 'Список пуст').max(400_000, 'Список длиннее 400 000 знаков');
const Body = z.discriminatedUnion('action', [
  z.object({ action: z.literal('preview'), text: Text }),
  z.object({ action: z.literal('apply'), text: Text, source_keys: z.array(z.string().min(1).max(600)).min(1, 'Не выбрано ни одной строки').max(2000) }),
]);

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (auth instanceof NextResponse) return auth;
  // Каждый блок реестра отвечает за себя: «не прочитался» приходит в данных, а не кодом 500.
  return NextResponse.json({ success: true, data: await loadRegistry() });
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (auth instanceof NextResponse) return auth;
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail(parsed.error.issues[0].message, 400);
  try {
    if (parsed.data.action === 'preview') return NextResponse.json({ success: true, data: await previewImport(parsed.data.text) });
    return NextResponse.json({ success: true, data: await applyImport(parsed.data.text, parsed.data.source_keys) });
  } catch (err) {
    console.error('[pr-studio] список публикаций не обработан:', reason(err));
    return fail(parsed.data.action === 'preview' ? 'Список не разобран' : 'Список не записан', 500);
  }
}
