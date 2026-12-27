/**
 * GET  /api/admin/pr-studio/registry — реестр публикаций с переходами по UTM
 *      и строкой о последнем замере ИИ-поиска.
 * POST — загрузка списка публикаций: сначала разбор (preview), запись — только
 *      новых строк и исправлений, которые человек подтвердил (apply).
 */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth/middleware';
import { fail, reason } from '@/lib/pr-studio/http';
import { IMPORT_FIELDS } from '@/lib/pr-studio/import-diff';
import { IMPORT_TEXT_MAX } from '@/lib/pr-studio/import-limits';
import { loadRegistry } from '@/lib/pr-studio/registry';
import { applyImport, previewImport } from '@/lib/pr-studio/registry-import';

export const dynamic = 'force-dynamic';

const Text = z.string().min(1, 'Список пуст').max(IMPORT_TEXT_MAX, 'Список длиннее 400 000 знаков');
const Body = z.discriminatedUnion('action', [
  z.object({ action: z.literal('preview'), text: Text }),
  z.object({
    action: z.literal('apply'), text: Text,
    source_keys: z.array(z.string().min(1).max(2100)).max(5000).default([]),
    updates: z.array(z.object({ id: z.number().int().positive(), fields: z.array(z.enum(IMPORT_FIELDS)).min(1) })).max(5000).default([]),
  }),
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
  if (parsed.data.action === 'apply' && parsed.data.source_keys.length + parsed.data.updates.length === 0) {
    return fail('Не выбрано ни одной строки', 400);
  }
  try {
    if (parsed.data.action === 'preview') return NextResponse.json({ success: true, data: await previewImport(parsed.data.text) });
    const { text, source_keys, updates } = parsed.data;
    return NextResponse.json({ success: true, data: await applyImport(text, source_keys, updates) });
  } catch (err) {
    console.error('[pr-studio] список публикаций не обработан:', reason(err));
    return fail(parsed.data.action === 'preview' ? 'Список не разобран' : 'Список не записан', 500);
  }
}
