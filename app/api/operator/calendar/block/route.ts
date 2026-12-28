import { NextRequest, NextResponse } from 'next/server';
import { pool } from '@/lib/db-pool';
import { requireOperatorTeam } from '@/lib/operators/team-access';
import { z } from 'zod';
import { isRealDate } from '@/lib/analytics/kamchatka-day';
import { closeTourDates } from '@/lib/tours/availability-close';

export const dynamic = 'force-dynamic';

/**
 * Дата — настоящий день календаря. «2026-02-31» форму проходит, а разбор даты
 * переносит её на март: закрылись бы для продажи не те дни, о которых просил
 * оператор (проверка пишущих маршрутов 02.12).
 */
const DayField = (label: string) => z.string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, `${label}: формат ГГГГ-ММ-ДД`)
  .refine(isRealDate, `${label}: такого дня нет в календаре`);

const BlockDatesSchema = z.object({
  tourId:    z.coerce.number().int().positive('tourId обязателен'),
  startDate: DayField('Дата начала'),
  endDate:   DayField('Дата конца'),
  reason:    z.string().max(255).optional(),
});

const UnblockDatesSchema = z.object({
  tourId:    z.coerce.number().int().positive('tourId обязателен'),
  startDate: DayField('Дата начала'),
  endDate:   DayField('Дата конца'),
});

// Кабинет — свой у владельца или командный у менеджера (CRM 2г). Закрыть
// дату для продажи — работа команды: брони на эту дату это не отменяет.

function datesInRange(start: string, end: string): string[] {
  const result: string[] = [];
  const cur = new Date(start + 'T00:00:00Z');
  const fin = new Date(end   + 'T00:00:00Z');
  if (fin < cur) return result;
  while (cur <= fin) {
    result.push(cur.toISOString().slice(0, 10));
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return result;
}

// ─── POST /api/operator/calendar/block ────────────────────────────────────────
// Блокирует диапазон дат для тура.

export async function POST(request: NextRequest) {
  const ctx = await requireOperatorTeam(request, { noProfileStatus: 404 });
  if (ctx instanceof NextResponse) return ctx;
  const operatorId = ctx.partnerId;

  let body: unknown;
  try { body = await request.json(); } catch {
    return NextResponse.json({ success: false, error: 'Некорректный JSON' }, { status: 400 });
  }

  const parsed = BlockDatesSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, error: parsed.error.issues[0]?.message ?? 'Некорректные данные' },
      { status: 400 }
    );
  }
  const { tourId, startDate, endDate, reason } = parsed.data;

  // Проверяем владение туром
  const { rows: ownerRows } = await pool.query(
    `SELECT 1 FROM operator_tours WHERE id = $1 AND operator_id = $2 LIMIT 1`,
    [tourId, operatorId]
  );
  if (ownerRows.length === 0) {
    return NextResponse.json({ success: false, error: 'Тур не найден или нет прав' }, { status: 404 });
  }

  const dates = datesInRange(startDate, endDate);
  if (dates.length === 0) {
    return NextResponse.json({ success: false, error: 'Некорректный диапазон дат' }, { status: 400 });
  }
  if (dates.length > 366) {
    return NextResponse.json({ success: false, error: 'Диапазон не может превышать 366 дней' }, { status: 400 });
  }

  // Одно выражение на весь диапазон (аудит 15.10, 1.15, P3-14): атомарно и
  // одним соединением. Выражение общее с гидом в чате кабинета
  // (lib/tours/availability-close, 30.10) и само проверяет владение туром.
  const closed = await closeTourDates(pool, { operatorId, tourId, dates, reason: reason ?? 'Заблокировано оператором' });
  if (!closed.ok && closed.reason === 'tour_not_found') {
    return NextResponse.json({ success: false, error: 'Тур не найден или нет прав' }, { status: 404 });
  }
  if (!closed.ok) {
    return NextResponse.json({ success: false, error: 'Ошибка при блокировке дат' }, { status: 500 });
  }
  return NextResponse.json({
    success: true,
    data:    { blockedDates: dates.length, dates },
    message: `Заблокировано ${dates.length} дат`,
  });
}

// ─── DELETE /api/operator/calendar/block ──────────────────────────────────────
// Снимает блокировку с диапазона дат.

export async function DELETE(request: NextRequest) {
  const ctx = await requireOperatorTeam(request, { noProfileStatus: 404 });
  if (ctx instanceof NextResponse) return ctx;
  const operatorId = ctx.partnerId;

  let body: unknown;
  try { body = await request.json(); } catch {
    return NextResponse.json({ success: false, error: 'Некорректный JSON' }, { status: 400 });
  }

  const parsed = UnblockDatesSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, error: parsed.error.issues[0]?.message ?? 'Некорректные данные' },
      { status: 400 }
    );
  }
  const { tourId, startDate, endDate } = parsed.data;

  const { rows: ownerRows } = await pool.query(
    `SELECT 1 FROM operator_tours WHERE id = $1 AND operator_id = $2 LIMIT 1`,
    [tourId, operatorId]
  );
  if (ownerRows.length === 0) {
    return NextResponse.json({ success: false, error: 'Тур не найден или нет прав' }, { status: 404 });
  }

  try {
    // Дата с местами открывается снова. Дата без мест появилась только от
    // блокировки (миграция 1307: ноль мест — у закрытой даты): открыть её
    // нечем, числа мест у неё нет, — она удаляется, и всё возвращается к
    // тому, что было до блокировки. Броней на ней быть не может: booked_slots
    // не больше available_slots (CHECK booked_valid).
    const { rows } = await pool.query<{ unblocked: number }>(
      `WITH reopened AS (
         UPDATE tour_availability
            SET is_cancelled = false, cancellation_reason = NULL, updated_at = NOW(),
                -- Дверь компании (1608) — только датам, которые она открыла снова: дата в
                -- диапазоне, которая и не закрывалась, её словом от этого не становится.
                company_opened_via = CASE WHEN is_cancelled IS TRUE THEN 'cabinet' ELSE company_opened_via END
          WHERE operator_tour_id = $1 AND date >= $2::date AND date <= $3::date
            AND available_slots > 0 AND deleted_at IS NULL
         RETURNING 1
       ), removed AS (
         DELETE FROM tour_availability
          WHERE operator_tour_id = $1 AND date >= $2::date AND date <= $3::date
            AND available_slots = 0 AND COALESCE(is_cancelled, FALSE)
         RETURNING 1
       )
       SELECT ((SELECT COUNT(*) FROM reopened) + (SELECT COUNT(*) FROM removed))::int AS unblocked`,
      [tourId, startDate, endDate]
    );
    const unblocked = rows[0]?.unblocked ?? 0;

    return NextResponse.json({
      success: true,
      data:    { unblocked },
      message: `Разблокировано ${unblocked} дат`,
    });
  } catch (err) {
    console.error('[operator/calendar/block] DELETE не выполнен, SQLSTATE', (err as { code?: string } | null)?.code ?? 'нет SQLSTATE');
    return NextResponse.json({ success: false, error: 'Ошибка при разблокировке дат' }, { status: 500 });
  }
}
