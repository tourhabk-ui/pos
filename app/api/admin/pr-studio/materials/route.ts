/**
 * GET  /api/admin/pr-studio/materials?view=queue|drafts|approved|all — материалы студии
 *      со свежим результатом линтера и числом ждущих одобрения.
 * POST — новый материал: черновик или сразу в очередь одобрения.
 */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth/middleware';
import { fail, reason } from '@/lib/pr-studio/http';
import { createMaterial, listMaterials, MaterialInput, type MaterialStatus } from '@/lib/pr-studio/materials';

export const dynamic = 'force-dynamic';

const VIEWS: Record<string, readonly MaterialStatus[]> = {
  queue: ['pending_approval'],
  drafts: ['idea', 'draft'],
  approved: ['approved'],
  all: ['idea', 'draft', 'pending_approval', 'approved', 'published', 'archived'],
};
const View = z.enum(['queue', 'drafts', 'approved', 'all']);

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (auth instanceof NextResponse) return auth;
  const view = View.safeParse(req.nextUrl.searchParams.get('view') ?? 'queue');
  if (!view.success) return fail('Неизвестный список материалов', 400);
  try {
    return NextResponse.json({ success: true, data: await listMaterials(VIEWS[view.data]) });
  } catch (err) {
    console.error('[pr-studio] материалы не прочитались:', reason(err));
    return fail('Материалы не прочитались', 500);
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (auth instanceof NextResponse) return auth;
  const parsed = MaterialInput.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail(parsed.error.issues[0].message, 400);
  try {
    return NextResponse.json({ success: true, data: await createMaterial(parsed.data) }, { status: 201 });
  } catch (err) {
    console.error('[pr-studio] материал не сохранён:', reason(err));
    return fail('Материал не сохранён', 500);
  }
}
