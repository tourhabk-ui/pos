/**
 * GET /api/tours/[id]/slots
 * Публичный. Ближайшие доступные даты из tour_availability для
 * operator_tour_id — но только если сам тур открыт по прямой ссылке
 * (`tourOpenByLinkSql`: витрина или оператор на паузе); иначе 404, а не
 * пустой список.
 *
 * В ответ браузеру и любому внешнему клиенту идут только дата и признак
 * доступности (слово владельца 07.11, подтверждено 30.11 для #3954;
 * доводка страницы тура после #4132). Числа мест, вместимость и занятость
 * сюда не входят: их читает сервер (`loadTourOpenSlots` в lib/tours/tour-slots,
 * бронь — lib/bookings/reserve, запрос мест — lib/seat-requests/service).
 * Нулевой день в список не попадает — дата либо доступна, либо её нет.
 *
 * Занятость считается из operator_bookings (та же логика, что у гейткипера
 * /api/hub/bookings/create), а НЕ из счётчика booked_slots: счётчик
 * инкрементится только при оплате, поэтому не видит созданные-но-неоплаченные
 * брони — показывал места, по которым бронь была бы отклонена.
 *
 * Кэша нет: dynamic = force-dynamic, Cache-Control: no-store.
 */

import { NextRequest, NextResponse } from 'next/server';
import { loadTourOpenSlots, toPublicTourSlots, TourSlotsReadError } from '@/lib/tours/tour-slots';

export const dynamic = 'force-dynamic';

/** SQLSTATE ошибки pg или null — для строки в журнале (§4.0). */
function sqlstateOf(err: unknown): string | null {
  if (typeof err !== 'object' || err === null) return null;
  const code = (err as { code?: unknown }).code;
  return typeof code === 'string' ? code : null;
}

const NO_STORE = { 'Cache-Control': 'no-store' };

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  // Какой запрос шёл, когда случился сбой: журнал называет его (#3990).
  let tourIdForLog: number | null = null;
  try {
    // Next 15: params — Promise; синхронное чтение предупреждает сейчас и
    // ломается в следующей мажорной (#1780).
    const { id } = await params;
    const tourId = parseInt(id, 10);
    tourIdForLog = Number.isFinite(tourId) ? tourId : null;
    const loaded = await loadTourOpenSlots(id);
    if (loaded.status === 'invalid_id') {
      return NextResponse.json({ success: false, error: 'Invalid id' }, { status: 400, headers: NO_STORE });
    }
    if (loaded.status === 'not_found') {
      return NextResponse.json({ success: false, error: 'Тур не найден' }, { status: 404, headers: NO_STORE });
    }
    return NextResponse.json({ success: true, slots: toPublicTourSlots(loaded.slots) }, { headers: NO_STORE });
  } catch (err) {
    // Сбой не глушится (§4.0, #3990): ответ 500 этот роут отдаёт сам, поэтому
    // onRequestError и /api/cron/prod-errors его не видят — строка здесь
    // единственный след. Ожидание соединения с базой (lib/db-pool) видно по
    // тексту «timeout exceeded when trying to connect».
    const step = err instanceof TourSlotsReadError ? err.step : 'dates';
    console.error('[tours/slots] свободные даты не прочитаны', {
      step,
      tourId: tourIdForLog,
      sqlstate: sqlstateOf(err),
      message: err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200),
    });
    return NextResponse.json({ success: false, error: 'Ошибка загрузки дат' }, { status: 500, headers: NO_STORE });
  }
}
