/** GET /api/admin/partner-gaps — дыры каталога для экрана поиска операторов (#4476). Только чтение. */
import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/middleware';
import { loadCatalogGaps } from '@/lib/partners/catalog-gaps';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;
  return NextResponse.json({ success: true, data: await loadCatalogGaps() });
}
