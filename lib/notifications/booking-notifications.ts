/**
 * lib/notifications/booking-notifications.ts
 *
 * Уведомления туристам о событиях бронирования.
 * Вызывается из booking.service.ts — fire-and-forget, не блокирует транзакцию.
 *
 * Каналы:
 *  1. Telegram (если у туриста есть telegram_id)
 *  2. Email (всегда, если есть email)
 */

import { telegramService } from './telegram';
import { emailService } from './email-service';
import { pool } from '@/lib/db-pool';
import { logSwallowedFailure, logUndelivered } from '@/lib/observability/swallowed';
import { oneLine } from '@/lib/security/one-line';

interface TouristContact {
  name: string;
  email: string | null;
  telegramId: string | null;
}

interface BookingInfo {
  id: string;
  tourName: string;
  date: string;
  participants: number;
  totalPrice: number;
  refundAmount?: number;
  refundPercent?: number;
  refundReason?: string;
}

async function getTouristContact(userId: string): Promise<TouristContact | null> {
  // Бронь гостя (запрос мест, форма без входа) аккаунта не имеет: id пуст.
  // Это «аккаунта нет», а не «не прочитали» — запрос с пустым id падал на
  // 22P02 и писал в лог ложный отказ чтения при каждом таком подтверждении
  // (нашёл сквозной тест цикла заявки, план готовности 23.11, этап 6).
  if (!userId) return null;
  try {
    const res = await pool.query<{ name: string; email: string | null; telegram_id: string | null }>(
      `SELECT name, email, telegram_id::text FROM users WHERE id = $1`,
      [userId]
    );
    if (!res.rows[0]) return null;
    return {
      name: res.rows[0].name,
      email: res.rows[0].email,
      telegramId: res.rows[0].telegram_id,
    };
  } catch (err) {
    // «Не прочитали» — не «у туриста нет контактов»: сообщение не уйдёт, и
    // причина обязана остаться в логе (ревью #3464).
    logSwallowedFailure('notify/booking', 'чтение контактов туриста', err);
    return null;
  }
}

function esc(s: string): string {
  return oneLine(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// ── Подтверждение бронирования ────────────────────────────────────

export async function notifyBookingConfirmed(
  userId: string,
  booking: BookingInfo,
): Promise<void> {
  const contact = await getTouristContact(userId);
  if (!contact) return;

  const firstName = contact.name.split(' ')[0];
  const dateFormatted = new Date(booking.date + 'T00:00:00').toLocaleDateString('ru-RU', {
    day: 'numeric', month: 'long', year: 'numeric',
  });

  // Telegram
  if (contact.telegramId) {
    void logUndelivered('notify/booking', `Telegram о подтверждении брони ${booking.id}`, telegramService.sendMessage({
      chatId: contact.telegramId,
      text: [
        `<b>${firstName}, оператор подтвердил заявку</b>`,
        '',
        `<b>${esc(booking.tourName)}</b>`,
        `Дата: <b>${dateFormatted}</b>`,
        `Участников: ${booking.participants}`,
        `Сумма: <b>${booking.totalPrice.toLocaleString('ru-RU')} ₽</b>`,
        '',
        `<a href="https://vedarai.ru/hub/tourist/bookings">Детали заявки →</a>`,
      ].join('\n'),
      parseMode: 'HTML',
    }));
  }

  // Email
  if (contact.email) {
    void logUndelivered('notify/booking', `письмо о подтверждении брони ${booking.id}`, emailService.sendBookingConfirmation({
      bookingId: booking.id,
      touristName: contact.name,
      touristEmail: contact.email,
      tourTitle: booking.tourName,
      date: new Date(booking.date + 'T00:00:00'),
      participants: booking.participants,
      totalAmount: booking.totalPrice,
    }));
  }
}

// ── Отмена + возврат ──────────────────────────────────────────────

export async function notifyBookingCancelled(
  userId: string,
  booking: BookingInfo,
): Promise<void> {
  const contact = await getTouristContact(userId);
  if (!contact) return;

  const firstName = contact.name.split(' ')[0];
  const hasRefund = (booking.refundAmount ?? 0) > 0;

  // Telegram
  if (contact.telegramId) {
    const lines = [
      `<b>${firstName}, заявка отменена.</b>`,
      '',
      `<b>${esc(booking.tourName)}</b>`,
    ];
    if (hasRefund) {
      lines.push(
        '',
        `Возврат: <b>${(booking.refundAmount ?? 0).toLocaleString('ru-RU')} ₽</b> (${booking.refundPercent ?? 0}%)`,
        booking.refundReason ? `<i>${esc(booking.refundReason)}</i>` : '',
        '',
        // Платёжного API возврата нет: деньги переводит администратор
        // вручную. Срок «3-5 рабочих дней» был обещанием без исполнителя.
        'Возврат оформляет администрация платформы.',
      );
    } else if (booking.refundReason) {
      // Ноль — это либо «оплаты не было», либо условия оператора; причина
      // говорит, какое из двух, а не общее «не предусмотрен».
      lines.push('', esc(booking.refundReason));
    }
    lines.push('', `<a href="https://vedarai.ru/hub/tourist/bookings">История заявок →</a>`);

    void logUndelivered('notify/booking', `Telegram об отмене брони ${booking.id}`, telegramService.sendMessage({
      chatId: contact.telegramId,
      text: lines.filter(Boolean).join('\n'),
      parseMode: 'HTML',
    }));
  }

  // Email
  if (contact.email) {
    void logUndelivered('notify/booking', `письмо об отмене брони ${booking.id}`, emailService.sendBookingCancellation({
      bookingId: booking.id,
      touristName: contact.name,
      touristEmail: contact.email,
      tourTitle: booking.tourName,
      refundAmount: booking.refundAmount ?? 0,
      refundPercent: booking.refundPercent ?? 0,
      refundReason: booking.refundReason,
    }));
  }
}
