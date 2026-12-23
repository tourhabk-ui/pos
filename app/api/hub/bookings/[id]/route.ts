/**
 * GET /api/hub/bookings/[id]?token=<ключ брони>
 *
 * Страница подтверждения гостевой брони. Вход не требуется по устройству
 * (бронь оформляют без регистрации), но НОМЕРА БРОНИ НЕДОСТАТОЧНО.
 *
 * ── Что здесь было не так (08.09) ─────────────────────────────────────────
 *
 * `id` — BIGSERIAL, роут в реестре публичных, владения не проверял вовсе.
 * Перебор 1, 2, 3 отдавал имя туриста, дату, цену и статус оплаты чужой
 * заявки. Шапка при этом обещала «ПД туриста не возвращаются (ФЗ-152)» —
 * обещание неточное: имя тоже персональные данные.
 *
 * Хуже: ответ содержал `pdf_token` — HMAC, задуманный как защита PDF ОТ
 * ПЕРЕБОРА НОМЕРОВ. Замок выдавался тому, от кого он защищал, а PDF по нему
 * отдаёт договор с телефоном и почтой. Токен из ответа убран: ключ доступа
 * к PDF теперь тот же самый, что открывает эту страницу, и приходит он
 * только тому, кто бронь создал.
 *
 * Чужой или отсутствующий ключ — 404, а не 403: 403 подтвердил бы, что
 * бронь с таким номером есть, и вернул бы перебору половину добычи.
 */

import { reachFrom } from '@/lib/partners/reach';
import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/database';
import { paymentAvailability } from '@/lib/payments/availability';
import { bookingTokenFrom, verifyBookingAccess } from '@/lib/bookings/access';

export const dynamic = 'force-dynamic';

export async function GET(
  _req: NextRequest,
  { params }: { params: { id: string } }
) {
  const id = parseInt(params.id, 10);
  if (isNaN(id) || id <= 0) {
    return NextResponse.json({ error: 'Неверный ID' }, { status: 400 });
  }

  const access = await verifyBookingAccess(
    id,
    bookingTokenFrom(new URL(_req.url), _req.headers),
  );
  if (access.state === 'unknown') {
    // Третий исход: проверить не смогли. Это не «доступ есть» и не «нет».
    return NextResponse.json(
      { error: 'Не удалось проверить доступ к заявке. Попробуйте позже.' },
      { status: 503 },
    );
  }
  if (access.state === 'denied') {
    return NextResponse.json({ error: 'Заявка не найдена' }, { status: 404 });
  }

  const r = await query<{
    id: number;
    tour_title: string;
    booking_date: string;
    duration_days: number | null;
    participants: number;
    tourist_name: string;
    booking_status: string;
    base_price: number;
    operator_name: string;
    operator_phone: string | null;
    operator_telegram: string | null;
    operator_slug: string | null;
    operator_public: boolean | null;
    final_price: string;
    payment_status: string;
    tourist_email: string | null;
    partner_id: string | null;
    telegram_chat_id: string | number | null;
    user_telegram_id: string | number | null;
    max_chat_id: string | number | null;
  }>(
    `SELECT
       b.id,
       t.title            AS tour_title,
       b.booking_date, b.duration_days,
       b.participants,
       b.tourist_name,
       b.booking_status,
       b.final_price,
       b.payment_status,
       t.base_price,
       COALESCE(p.name, u.name, u.email) AS operator_name,
       COALESCE(p.contacts->>'phone', u.phone)    AS operator_phone,
       COALESCE(p.contacts->>'telegram', u.telegram_username) AS operator_telegram,
       p.slug             AS operator_slug,
       p.is_public        AS operator_public,
       b.tourist_email,
       p.id::text         AS partner_id,
       p.telegram_chat_id,
       u.telegram_id      AS user_telegram_id,
       p.max_chat_id
     FROM operator_bookings b
     JOIN operator_tours   t ON t.id = b.operator_tour_id
     LEFT JOIN partners    p ON p.id = t.operator_id
     LEFT JOIN users       u ON u.id = p.user_id
     WHERE b.id = $1`,
    [id]
  );

  if (!r.rows[0]) {
    return NextResponse.json({ error: 'Заявка не найдена' }, { status: 404 });
  }

  const row = r.rows[0];
  const finalPrice = parseFloat(row.final_price ?? '0') || (row.base_price * row.participants);

  // Способы оплаты спрашиваются у одного места (lib/payments/availability), а
  // не собираются здесь из process.env: до 04.09 этот роут читал
  // CLOUDPAYMENTS_PUBLIC_ID, а модал оплаты — NEXT_PUBLIC_CLOUDPAYMENTS_PUBLIC_ID,
  // и в .env.example документировано только второе имя. При пустом ключе
  // страница брони прятала платёжный блок молча — турист оставлял заявку и
  // не имел ни одной кнопки заплатить.
  const pay = paymentAvailability();
  if (pay.none && !pay.paused) {
    // Отказ не глушится (§4.0): без этой строки «0 оплат» неотличимо от
    // «никто не захотел». Значений не пишем — только факт ненастроенности.
    console.error('[bookings/get] ни один способ оплаты не настроен: карта и СБП недоступны, бронь', row.id);
  }

  return NextResponse.json({
    success: true,
    data: {
      id: row.id,
      tour_title: row.tour_title,
      booking_date: row.booking_date,
      duration_days: row.duration_days,
      participants_count: row.participants,
      tourist_name: row.tourist_name,
      status: row.booking_status,
      payment_status: row.payment_status,
      total_price: finalPrice,
      operator_name: row.operator_name,
      operator_phone: row.operator_phone,
      operator_telegram: row.operator_telegram,
      operator_slug: row.operator_slug ?? null,
      operator_public: row.operator_public ?? null,
      cp_public_id: pay.cardPublicId ?? '',
      /** Готова ли оплата по QR СБП. Раньше вкладка СБП была заперта внутри
       *  проверки ключа CloudPayments — настроенная Точка не спасала. */
      sbp_available: pay.sbp,
      /** Оплата выключена владельцем (lib/payments/accepting): платят оператору напрямую. */
      payments_paused: pay.paused,
      /**
       * Не сам email (это ПД, отсюда наружу не выводится) — только факт его
       * наличия. Без него у брони нет НИ ОДНОГО письма-дубликата со ссылкой:
       * `?t=` в адресной строке — единственный экземпляр ключа (#1889).
       * Клиент решает по этому флагу, показывать ли «сохрани ссылку сейчас».
       */
      has_email: Boolean(row.tourist_email),
      /**
       * Дойдёт ли заявка до оператора мессенджером (lib/partners/reach). Не
       * адрес — только факт. `false` — канала нет, заявку ему передаёт
       * администратор (notifyNewBooking, исход no_channel), и турист должен
       * знать, что ответ может задержаться (04.10). `null` — оператора у тура
       * не нашли: «не знаю», а не «нет канала».
       */
      operator_reachable: row.partner_id ? reachFrom(row).reachable : null,
      /**
       * `pdf_token` отсюда УБРАН намеренно (08.09). Он был HMAC от номера
       * брони и выдавался анониму по этому же номеру — то есть замок
       * вручался взломщику. PDF открывается тем же ключом брони, что и эта
       * страница; отдельного токена больше нет.
       */
    },
  });
}
