/** GET /api/admin/seo-geo — данные экрана рабочего места Сыщика. */
import { NextRequest, NextResponse } from 'next/server';
import { denySeoGeo } from '@/lib/admin/seo-geo-access';
import { loadSeoGeoOverview } from '@/lib/seo-geo/overview';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const denied = await denySeoGeo(req);
  if (denied) return denied;
  return NextResponse.json({ success: true, data: await loadSeoGeoOverview() });
}
