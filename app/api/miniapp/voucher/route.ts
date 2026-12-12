/**
 * POST /api/miniapp/voucher — полный PDF ваучера владельцу брони из
 * мини-приложения (решение владельца 06.12, шаг #3909).
 *
 * AUTH: та же подписанная initData, что у /api/miniapp/my-trip. Номер брони —
 * в теле запроса, не в адресе: ни токена, ни вечной ссылки, которую можно
 * переслать. Чужая, неподтверждённая или несуществующая бронь — одинаковый
 * 404, без «нет доступа». Бронь с датой раньше сегодняшней (Камчатка) — тоже
 * 404: ваучер прошлой поездки не открывается. Число участников и сумма — только внутри этого PDF
 * (исключение владельца 06.12 к правилу «размер группы не уходит в браузер»).
 * Ответ не кэшируется нигде: Cache-Control: private, no-store.
 */
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { query } from '@/lib/database';
import { createRateLimiter, getTrustedClientIp } from '@/lib/rate-limit';

import { normalizeBookingId } from '@/lib/bookings/booking-id';
import { generateBookingVoucherPDF } from '@/lib/pdf/booking-voucher';
import { kamchatkaToday } from '@/lib/seat-requests/core';
import { MINIAPP_VOUCHER_SQL, miniappAuth } from '@/lib/miniapp/my-trip';
import { NO_STORE, json, refusal } from '@/lib/miniapp/respond';

export const dynamic = 'force-dynamic';

const limiter = createRateLimiter({ windowMs: 60_000, max: 10 });

interface VoucherRow {
  id: string; date: string; participants: number | null; total_price: number | string | null;
  status: string | null; payment_status: string | null; tour_name: string; operator_name: string | null;
}

export async function POST(req: NextRequest) {
  if (!limiter.check(getTrustedClientIp(req.headers))) return json({ outcome: 'rate_limited' }, 429);
  const auth = await miniappAuth(req.headers, { query });
  const refused = refusal(auth);
  if (refused || auth.outcome !== 'ok') return refused!;

  let ref: string | null = null;
  try {
    const body = (await req.json()) as { ref?: unknown };
    ref = typeof body?.ref === 'string' ? normalizeBookingId(body.ref) : null;
  } catch {
    ref = null;
  }
  if (!ref) return json({ outcome: 'not_found' }, 404);

  try {
    const { rows } = await query<VoucherRow>(MINIAPP_VOUCHER_SQL, [ref, auth.userId, kamchatkaToday()]);
    const b = rows[0];
    if (!b) return json({ outcome: 'not_found' }, 404);
    const pdf = await generateBookingVoucherPDF({
      id: b.id,
      tourName: b.tour_name,
      operatorName: b.operator_name,
      date: b.date,
      participants: b.participants,
      totalPrice: b.total_price != null ? Number(b.total_price) : null,
      status: b.status,
      paymentStatus: b.payment_status,
    });
    return new NextResponse(new Uint8Array(pdf), {
      status: 200,
      headers: {
        ...NO_STORE,
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="vedar-voucher-${b.id}.pdf"`,
      },
    });
  } catch (err) {
    const code = (err as { code?: unknown })?.code;
    console.error('[miniapp/voucher] ваучер не собрался:', typeof code === 'string' ? `SQLSTATE=${code.slice(0, 10)}` : 'нет SQLSTATE');
    return json({ outcome: 'failed' }, 503);
  }
}
