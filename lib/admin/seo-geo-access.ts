import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/middleware';
import { verifyCronSecret } from '@/lib/auth/cron';

/**
 * Рутина — с `Authorization: Bearer CRON_SECRET`, человек — администратором.
 * Секрет в `?secret=` сюда не доходит: Edge-гейт /api/admin/* его не читает.
 * null — пускаем, иначе готовый отказ.
 */
export async function denySeoGeo(req: NextRequest): Promise<NextResponse | null> {
  if (verifyCronSecret(req)) return null;
  const auth = await requireAdmin(req);
  return auth instanceof NextResponse ? auth : null;
}
