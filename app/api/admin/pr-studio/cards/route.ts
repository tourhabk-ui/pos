/** GET /api/admin/pr-studio/cards?q=… — поиск карточек туров и мест по названию для привязки к материалу. */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth/middleware';
import { searchCards } from '@/lib/pr-studio/facts';
import { fail, reason } from '@/lib/pr-studio/http';

export const dynamic = 'force-dynamic';

const Query = z.string().trim().min(2, 'Введите не меньше двух знаков').max(80);

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (auth instanceof NextResponse) return auth;
  const q = Query.safeParse(req.nextUrl.searchParams.get('q') ?? '');
  if (!q.success) return fail(q.error.issues[0].message, 400);
  try {
    return NextResponse.json({ success: true, data: await searchCards(q.data) });
  } catch (err) {
    console.error('[pr-studio] карточки не найдены из-за сбоя:', reason(err));
    return fail('Поиск карточек не сработал', 500);
  }
}
