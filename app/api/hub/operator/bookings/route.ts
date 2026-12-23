/**
 * GET  /api/hub/operator/bookings — List bookings (paginated)
 * POST /api/hub/operator/bookings — Create booking (manual entry by operator)
 * Auth: operator role
 */

import { NextRequest, NextResponse } from 'next/server';
import { requireOperator } from '@/lib/auth/middleware';
import { PaginationSchema } from '@/lib/api/operator-tours';
import { notifyNewBooking } from '@/lib/notifications/operator-booking';
import { query } from '@/lib/database';
import { createManualBooking } from '@/lib/bookings/manual-booking';
import { z } from 'zod';
import { oneLine } from '@/lib/security/one-line';
import { leadOwnershipCond } from '@/lib/leads/ownership';
import {
  managerMay, operatorAccess, ownerOnlyDenied, permissionDenied, type OperatorAccessOk,
} from '@/lib/operators/team-access';

export const dynamic = 'force-dynamic';

const CreateBookingSchema = z.object({
  operator_tour_id: z.number().positive(),
  booking_date: z.string().date(),
  participants: z.number().int().positive().max(100),
  adult_count: z.number().int().nonnegative().optional(),
  child_count: z.number().int().nonnegative().optional(),
  tourist_name: z.string().overwrite(oneLine).max(255).optional(),
  tourist_phone: z.string().max(20).optional(),
  tourist_email: z.string().email().max(255).optional(),
  final_price: z.number().nonnegative().optional(),
  payment_method: z.enum(['cloudpayments', 'bank_transfer', 'cash']).optional(),
  payment_status: z.enum(['pending', 'paid']).default('pending'),
  booking_status: z.enum(['new', 'confirmed']).default('new'),
  special_requests: z.string().max(1000).optional(),
  created_via: z.enum(['website', 'direct_contact', 'api']).default('direct_contact'),
  /** Лид, из которого оператор заводит бронь (CRM фаза 2, миграция 1214). */
  lead_id: z.string().uuid().optional(),
}).superRefine((v, ctx) => {
  // Взрослые и дети вместе — столько, сколько людей в брони (#3388 п.3,
  // CHECK operator_bookings_parts_sum, миграция 1458). Без этой сверки база
  // отвергла бы бронь, а человек увидел бы «ошибку сервера».
  if (v.adult_count !== undefined && v.child_count !== undefined
      && v.adult_count + v.child_count !== v.participants) {
    ctx.addIssue({
      code: 'custom',
      path: ['adult_count'],
      message: `Взрослых и детей вместе ${v.adult_count + v.child_count}, а участников ${v.participants} — числа должны совпадать`,
    });
  }
});

/** Ошибки разбора — словами, по полю; «ошибки сервера» на неверный ввод нет. */
function invalidInput(error: z.ZodError): NextResponse {
  const text = error.issues.map((i) => i.message).join('; ');
  return NextResponse.json({ error: text || 'Неверные данные брони', fields: error.issues.map((i) => i.path.join('.')) }, { status: 422 });
}

/**
 * Кабинет вошедшего — свой или команды (CRM 2г): менеджер ведёт брони своего
 * оператора. null — не оператор; «не смогли проверить» — бросаем, роут
 * отвечает 500 с логом, а не «вы не оператор».
 */
async function getOperatorRow(userId: string) {
  const access = await operatorAccess(userId);
  if (access.kind === 'unavailable') throw new Error(`доступ к кабинету не проверен: ${access.reason}`);
  if (access.kind === 'none') return null;
  const result = await query<{ id: string; name: string; max_chat_id: string | null; telegram_chat_id: string | null }>(
    `SELECT p.id, p.name,
            p.max_chat_id::text AS max_chat_id,
            -- Колонка, а не contacts: её пишет привязка бота и её же читает
            -- reachForPartner. contacts->>'telegram_chat_id' не заполняет
            -- никто, и ручная бронь не доходила до Telegram оператора (25.09).
            p.telegram_chat_id::text AS telegram_chat_id
     FROM partners p WHERE p.id = $1::uuid`,
    [access.partnerId]
  );
  const row = result.rows[0];
  return row ? { ...row, access } : null;
}

export async function GET(request: NextRequest) {
  try {
    const authOrResponse = await requireOperator(request);
    if (authOrResponse instanceof NextResponse) return authOrResponse;

    const operator = await getOperatorRow(authOrResponse.userId);
    if (!operator) {
      return NextResponse.json({ error: 'Not an operator' }, { status: 403 });
    }
    const operator_id = operator.id as string;

    const { searchParams } = new URL(request.url);
    const pagination = PaginationSchema.parse({
      limit: searchParams.get('limit'),
      offset: searchParams.get('offset'),
    });

    const status = searchParams.get('status');
    const payment = searchParams.get('payment');
    const tour_id = searchParams.get('tour_id');
    const date_from = searchParams.get('date_from');
    const date_to = searchParams.get('date_to');

    const conditions: string[] = ['t.operator_id = $1', 'b.deleted_at IS NULL'];
    const params: unknown[] = [operator_id];
    let idx = 2;

    if (status) { conditions.push(`b.booking_status = $${idx++}`); params.push(status); }
    if (payment) { conditions.push(`b.payment_status = $${idx++}`); params.push(payment); }
    if (tour_id) { conditions.push(`b.operator_tour_id = $${idx++}`); params.push(BigInt(tour_id)); }
    if (date_from) { conditions.push(`b.booking_date >= $${idx++}`); params.push(date_from); }
    if (date_to) { conditions.push(`b.booking_date <= $${idx++}`); params.push(date_to); }

    const where = conditions.join(' AND ');

    const [rows, countResult] = await Promise.all([
      query(
        `SELECT
          b.id, b.operator_tour_id, t.title as tour_title,
          b.tourist_name, b.tourist_email, b.tourist_phone,
          b.booking_date::text AS booking_date, b.duration_days, b.participants,
          b.final_price, b.currency,
          b.payment_status, b.booking_status,
          b.weather_alert_triggered, b.created_at
        FROM operator_bookings b
        JOIN operator_tours t ON b.operator_tour_id = t.id
        WHERE ${where}
        ORDER BY b.booking_date DESC, b.created_at DESC
        LIMIT $${idx} OFFSET $${idx + 1}`,
        [...params, pagination.limit, pagination.offset]
      ),
      query(
        `SELECT COUNT(*) FROM operator_bookings b
         JOIN operator_tours t ON b.operator_tour_id = t.id
         WHERE ${where}`,
        params
      ),
    ]);

    const total = parseInt(String(countResult.rows[0]?.count ?? '0'), 10);

    return NextResponse.json({
      success: true,
      data: rows.rows,
      pagination: {
        total,
        limit: pagination.limit,
        offset: pagination.offset,
        has_more: pagination.offset + rows.rows.length < total,
      },
    });
  } catch (error) {
    /**
     * Отказ не глушится (CLAUDE.md §4.0).
     *
     * 27.09: список броней оператора отвечал 500 на запрос без `?limit=`, и
     * найти причину было НЕЧЕМ — этот `catch` не писал ни строки, в логе
     * стояло только «GET ... 500». Причина оказалась в `z.coerce.number()`:
     * `Number(null)` равен нулю, `.default(20)` срабатывает лишь на
     * `undefined`, и отсутствующий параметр падал на `.min(1)`. То есть
     * ошибка разбора параметров выдавалась за поломку сервера.
     *
     * Неверный параметр — это 400 и внятное сообщение, а не 500.
     */
    if (error instanceof z.ZodError) {
      console.warn(`[hub/operator/bookings] параметры не разобраны: ${error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
      return NextResponse.json({ error: 'Неверные параметры списка' }, { status: 400 });
    }
    const code = error && typeof error === 'object' && 'code' in error ? String((error as { code: unknown }).code) : '?';
    console.error(`[hub/operator/bookings] список не отдан (SQLSTATE ${code}): ${error instanceof Error ? error.message : String(error)}`);
    return NextResponse.json({ error: 'Failed to fetch bookings' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const authOrResponse = await requireOperator(request);
    if (authOrResponse instanceof NextResponse) return authOrResponse;

    const operator = await getOperatorRow(authOrResponse.userId);
    if (!operator) {
      return NextResponse.json({ error: 'Not an operator' }, { status: 403 });
    }
    const operator_id = operator.id as string;
    const operator_name = operator.name as string;
    const telegram_chat_id = operator.telegram_chat_id as string | undefined;
    // Контакты туриста уходят оператору в MAX; Telegram — только заглушка.
    const max_chat_id = operator.max_chat_id as string | null | undefined;

    const body = await request.json();
    const parsedInput = CreateBookingSchema.safeParse(body);
    // До 16.11 здесь стоял parse(): неверный ввод бросал ZodError, catch его
    // не узнавал и отвечал 500 «Failed to create booking».
    if (!parsedInput.success) return invalidInput(parsedInput.error);
    const input = parsedInput.data;

    /**
     * Ручная бронь — общим правилом продавца тура (lib/bookings/manual-booking,
     * #3211: та же дверь у гида-продавца). Здесь — что разрешено кабинету:
     * своя цена брони — по праву can_edit_prices (CRM 2г); «оплачено» —
     * деньги, их отмечает только владелец кабинета; заявка — своя или
     * ничейная (тот же скоуп, что у /api/leads).
     */
    const access: OperatorAccessOk = operator.access;
    const outcome = await createManualBooking({
      partnerId: operator_id,
      actorUserId: authOrResponse.userId,
      mayEditPrice: managerMay(access, 'can_edit_prices'),
      mayMarkPaid: access.kind !== 'manager',
      leadScope: () => leadOwnershipCond(authOrResponse, 2),
    }, input);
    if (outcome.kind === 'tour_not_found') {
      return NextResponse.json({ error: 'Tour not found' }, { status: 404 });
    }
    if (outcome.kind === 'price_denied') return permissionDenied('can_edit_prices');
    if (outcome.kind === 'paid_denied') return ownerOnlyDenied();
    if (outcome.kind === 'lead_not_found') {
      return NextResponse.json({ error: 'Лид не найден' }, { status: 404 });
    }
    if (outcome.kind === 'lead_cancelled') {
      return NextResponse.json({ error: 'Заявку отменил клиент — бронь по ней не заводится' }, { status: 409 });
    }
    const { booking, tourTitle, finalPrice } = outcome;

    // Fire-and-forget Telegram notification
    notifyNewBooking({
      booking_id: String(booking.id),
      tour_title: tourTitle,
      tourist_name: input.tourist_name,
      tourist_phone: input.tourist_phone,
      tourist_email: input.tourist_email,
      booking_date: input.booking_date,
      participants: input.participants,
      final_price: finalPrice,
      operator_name,
      operator_telegram_chat_id: telegram_chat_id,
      operator_max_chat_id: max_chat_id,
      via: input.created_via,
      operator_partner_id: operator_id,
    }).catch(() => undefined);

    return NextResponse.json(
      { success: true, data: booking, message: 'Booking created' },
      { status: 201 }
    );
  } catch (error) {
    if (error instanceof SyntaxError) {
      return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
    }
    const code = error && typeof error === 'object' && 'code' in error ? String((error as { code: unknown }).code) : '?';
    console.error(`[hub/operator/bookings] ручная бронь не заведена (SQLSTATE ${code}): ${error instanceof Error ? error.message : String(error)}`);
    return NextResponse.json({ error: 'Failed to create booking' }, { status: 500 });
  }
}
