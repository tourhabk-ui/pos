/**
 * POST /api/admin/leads/[id]/release — администратор передаёт адресату заявку,
 * контакт которой турист в боте не подтвердил: созвонился и убедился сам (1652).
 * Только администратор; второй раз та же заявка не выдаётся.
 */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth/middleware';
import { releaseLeadByAdmin } from '@/lib/leads/contact-verify-service';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const admin = await requireAdmin(req);
  if (admin instanceof NextResponse) return admin;
  const id = z.string().uuid().safeParse((await params).id);
  if (!id.success) return NextResponse.json({ success: false, error: 'Неверный номер заявки' }, { status: 400 });

  const out = await releaseLeadByAdmin(id.data);
  if (out === 'db_error') return NextResponse.json({ success: false, error: 'База не ответила — заявка не передана' }, { status: 503 });
  if (out === 'nothing') return NextResponse.json({ success: false, error: 'Передавать нечего: контакт уже подтверждён, заявка отменена или её нет' }, { status: 409 });
  return NextResponse.json({ success: true });
}
