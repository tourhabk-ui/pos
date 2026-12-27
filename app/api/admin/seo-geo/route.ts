/** GET /api/admin/seo-geo — данные экрана рабочего места Сыщика. */
import { NextRequest, NextResponse } from 'next/server';
import { verifyCronSecret } from '@/lib/auth/cron';
import { requireAdmin } from '@/lib/auth/middleware';
import { loadSeoGeoOverview } from '@/lib/seo-geo/overview';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  if (!verifyCronSecret(req)) {
    const auth = await requireAdmin(req);
    if (auth instanceof NextResponse) return auth;
  }
  return NextResponse.json({ success: true, data: await loadSeoGeoOverview() });
}
