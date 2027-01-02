/**
 * /api/hub/crm/reschedule-requests/[id] — заявка «перенос» во «Входящих»
 * кабинета (#5013). GET — карточка: кто, какую дату выбрал, обстановка на неё
 * сейчас. POST { despite_warning? } — «Подтвердить»: та же функция, что в чате
 * и мини-приложении (lib/requests/reschedule/requests), дату меняет только она.
 *
 * Право — вход в кабинет продавца тура; подтверждает только владелец кабинета,
 * менеджер команды видит карточку (как в чате и в /m); заявка чужого партнёра отвечает как
 * несуществующая (partner_id — условие запроса).
 */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requirePartner, requirePartnerOwner } from '@/lib/crm/partner-context';
import { logFail } from '@/lib/requests/reschedule/offers';
import { confirmedWords, confirmRequest, loadRequest, requestCard, requestCheck } from '@/lib/requests/reschedule/requests';
import { warnedConfirmView } from '@/lib/requests/reschedule/views';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };
const Id = z.string().uuid();
const Body = z.object({ despite_warning: z.boolean().optional() }).strict();
const NO_STORE = { 'Cache-Control': 'private, no-store' };
const fail = (error: string, status: number): NextResponse => NextResponse.json({ success: false, error }, { status, headers: NO_STORE });
const GONE = 'Заявка на перенос не найдена или уже закрыта.';
const DB = 'База не ответила, попробуйте через минуту.';

export async function GET(req: NextRequest, { params }: Ctx) {
  const ctx = await requirePartner(req);
  if (ctx instanceof NextResponse) return ctx;
  const id = Id.safeParse((await params).id);
  if (!id.success) return fail(GONE, 404);
  try {
    const r = await loadRequest([ctx.partnerId], id.data);
    if (!r || r.status !== 'pending') return fail(GONE, 404);
    return NextResponse.json({ success: true, data: { ...requestCard(r, await requestCheck(r)), name: r.name, date: ctx.seat === 'owner' ? r.toDate : null, ownerOnly: ctx.seat !== 'owner' } }, { headers: NO_STORE });
  } catch (err) {
    logFail('заявка на перенос не прочитана', err);
    return fail(DB, 503);
  }
}

export async function POST(req: NextRequest, { params }: Ctx) {
  const ctx = await requirePartnerOwner(req);
  if (ctx instanceof NextResponse) return ctx;
  const id = Id.safeParse((await params).id);
  const body = Body.safeParse(await req.json().catch(() => null));
  if (!id.success) return fail(GONE, 404);
  if (!body.success) return fail('Неверные данные', 400);
  try {
    const r = await confirmRequest({ partnerIds: [ctx.partnerId], userId: ctx.userId, via: 'site' }, id.data, { despiteWarning: body.data.despite_warning === true });
    if (r.outcome === 'not_found') return fail(GONE, 404);
    if (r.outcome === 'refused') return fail(r.why, 409);
    if (r.outcome === 'warned') return NextResponse.json({ success: true, data: { warned: warnedConfirmView(r.request.toDate!, r.check) } }, { headers: NO_STORE });
    return NextResponse.json({ success: true, data: { message: confirmedWords(r.request) } }, { headers: NO_STORE });
  } catch (err) {
    logFail('перенос не подтверждён', err);
    return fail(`${DB} Дата не изменена.`, 503);
  }
}
