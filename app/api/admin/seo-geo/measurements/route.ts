/**
 * POST /api/admin/seo-geo/measurements — рутина кладёт замер с протоколом.
 * GET  ?id= — сырьё одного замера: строки поиска или ответы ИИ.
 * Формат и исходы — docs/agents/SEO_GEO_WORKSPACE.md §4.3.
 */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyCronSecret } from '@/lib/auth/cron';
import { requireAdmin } from '@/lib/auth/middleware';
import { loadMeasurementItems } from '@/lib/seo-geo/overview';
import { parseMeasurement } from '@/lib/seo-geo/schema';
import { recordMeasurement } from '@/lib/seo-geo/store';

export const dynamic = 'force-dynamic';

const fail = (error: string, status: number) => NextResponse.json({ success: false, error }, { status });
const reason = (err: unknown) => (err instanceof Error ? err.message : String(err)).slice(0, 200);

export async function POST(req: NextRequest) {
  if (!verifyCronSecret(req)) {
    const auth = await requireAdmin(req);
    if (auth instanceof NextResponse) return auth;
  }
  const raw: unknown = await req.json().catch(() => null);
  const parsed = parseMeasurement(raw);
  if (!parsed.ok) return fail(parsed.error, 400);
  try {
    const r = await recordMeasurement(parsed.data);
    if (r.outcome === 'conflict') {
      return fail(`Замер этого движка за этот день уже записан другим способом съёма: «${r.capture_path}» (№${r.id})`, 409);
    }
    return NextResponse.json({ success: true, data: r }, { status: r.outcome === 'created' ? 201 : 200 });
  } catch (err) {
    console.error('[seo-geo] замер не записан:', reason(err));
    return fail('Замер не записан', 500);
  }
}

const Id = z.coerce.number().int().positive().max(2_147_483_647);

export async function GET(req: NextRequest) {
  if (!verifyCronSecret(req)) {
    const auth = await requireAdmin(req);
    if (auth instanceof NextResponse) return auth;
  }
  const id = Id.safeParse(req.nextUrl.searchParams.get('id'));
  if (!id.success) return fail('Нужен номер замера: ?id=', 400);
  try {
    const row = await loadMeasurementItems(id.data);
    return row ? NextResponse.json({ success: true, data: row }) : fail('Такого замера нет', 404);
  } catch (err) {
    console.error('[seo-geo] сырьё замера не прочиталось:', reason(err));
    return fail('Замер не прочитался', 500);
  }
}
