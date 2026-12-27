/**
 * POST /api/admin/seo-geo/daily — рутина кладёт дневную статистику поиска и переходы из ИИ.
 * Формат — lib/seo-geo/daily-store.ts (DailyInput).
 */
import { NextRequest, NextResponse } from 'next/server';
import { verifyCronSecret } from '@/lib/auth/cron';
import { requireAdmin } from '@/lib/auth/middleware';
import { parseDaily, recordDaily } from '@/lib/seo-geo/daily-store';

export const dynamic = 'force-dynamic';

const fail = (error: string, status: number) => NextResponse.json({ success: false, error }, { status });

export async function POST(req: NextRequest) {
  if (!verifyCronSecret(req)) {
    const auth = await requireAdmin(req);
    if (auth instanceof NextResponse) return auth;
  }
  const raw: unknown = await req.json().catch(() => null);
  const parsed = parseDaily(raw);
  if (!parsed.ok) return fail(parsed.error, 400);
  try {
    const data = await recordDaily(parsed.data);
    return NextResponse.json({ success: true, data });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (/вне покрытия/.test(message)) return fail(message, 400);
    console.error('[seo-geo] дневная статистика не записана:', message.slice(0, 200));
    return fail('Дневная статистика не записана', 500);
  }
}
