/**
 * POST /api/hub/bookings/form-token { tour_id } — одноразовый токен формы брони
 * (#4477, lib/bookings/form-token). Только вошедшему; берётся перед отправкой и
 * гасится дверью брони. В HTML страницы тура токена нет: страница кэшируется.
 *
 * POST, а не GET: выдача пишет строку, и ссылка с предзагрузкой её писать не должна.
 */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireLeadSession } from '@/lib/leads/lead-session';
import { createRateLimiter, getTrustedClientIp } from '@/lib/rate-limit';
import { issueBookingFormToken } from '@/lib/bookings/form-token';

export const dynamic = 'force-dynamic';

/** Щедрее двери брони (5 в минуту): корзина берёт токен на каждый тур. */
const limiter = createRateLimiter({ windowMs: 60_000, max: 20 });
const Schema = z.object({ tour_id: z.coerce.number().int().positive() });

const reply = (body: Record<string, unknown>, status: number) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

export async function POST(req: NextRequest) {
  if (!limiter.check(getTrustedClientIp(req.headers))) {
    return reply({ error: 'Слишком много запросов. Попробуйте через минуту.' }, 429);
  }
  const session = await requireLeadSession(req);
  if (session instanceof NextResponse) return session;
  const parsed = Schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return reply({ error: 'Укажите тур' }, 400);
  const issued = await issueBookingFormToken(String(session.user.userId), parsed.data.tour_id);
  if (issued.kind === 'ok') return reply({ token: issued.token }, 200);
  if (issued.kind === 'no_tour') return reply({ error: 'Тур не найден или снят с витрины.' }, 404);
  return reply({ error: 'Не удалось отправить заявку. Попробуйте через минуту.' }, 503);
}
