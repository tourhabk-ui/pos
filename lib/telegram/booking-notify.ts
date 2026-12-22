/**
 * Telegram уведомления по бронированиям
 *
 * Все точки ввода:
 *   1. Турист создал бронь → сообщение туристу "принято, ждём оператора"
 *   2. Оператор подтвердил → сообщение туристу "подтверждено!"
 *   3. Бронь отменена → сообщение туристу с деталями возврата
 *
 * Запускаются как fire-and-forget, не блокируют основной поток.
 */

import { telegramService } from '@/lib/notifications/telegram';
import { query } from '@/lib/database';
import { logSwallowedFailure, logUndelivered } from '@/lib/observability/swallowed';
import { platformAcceptsPayments } from '@/lib/payments/accepting';
import { oneLine } from '@/lib/security/one-line';

function esc(s: string): string {
  return oneLine(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Для значения атрибута (href): кавычки тоже, иначе адрес закрывает атрибут. */
function escAttr(s: string): string {
  return esc(s).replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

async function getTouristTelegramId(userId: string): Promise<string | null> {
  try {
    const res = await query<{ telegram_id: string }>(
      `SELECT telegram_id::text FROM users WHERE id = $1 AND telegram_id IS NOT NULL LIMIT 1`,
      [userId]
    );
    return res.rows[0]?.telegram_id ?? null;
  } catch (err) {
    // «Не прочитали» — не «Telegram не привязан»: отказ назван.
    logSwallowedFailure('notify/booking-telegram', 'чтение Telegram туриста', err);
    return null;
  }
}

/**
 * Турист создал бронирование — подтверждение принятия.
 */
export function notifyTouristBookingCreated(
  userId: string,
  booking: {
    id: string;
    tourTitle: string;
    date: Date;
    participants: number;
    totalAmount: number;
    /**
     * Ключ доступа к брони (миграция 943) — тот же, что уходит письмом.
     * Опционален: старые вызывающие места без него по-прежнему рабочие,
     * просто без прямой ссылки на оплату (issue #1889). `/hub/tourist/
     * bookings` ниже работает по сессии и токена не требует — но оплатить
     * бронь можно только со страницы `/booking-success`, а туда без ключа
     * не попасть.
     */
    accessToken?: string;
  }
): void {
  void (async () => {
    try {
      const chatId = await getTouristTelegramId(userId);
      if (!chatId) return;

      const dateStr = booking.date.toLocaleDateString('ru-RU', {
        day: 'numeric', month: 'long', year: 'numeric',
      });

      const payLine = booking.accessToken
        ? `<a href="https://vedarai.ru/booking-success/${booking.id}?t=${encodeURIComponent(booking.accessToken)}">${platformAcceptsPayments() ? 'Перейти к оплате' : 'Открыть заявку'} →</a>`
        : null;

      await logUndelivered('notify/booking-telegram', `сообщение туристу о новой заявке ${booking.id}`, telegramService.sendMessage({
        chatId,
        text: [
          '<b>Заявка отправлена оператору</b>',
          '',
          `<b>Тур:</b> ${esc(booking.tourTitle)}`,
          `<b>Дата:</b> ${dateStr}`,
          `<b>Участников:</b> ${booking.participants}`,
          `<b>Сумма:</b> ${booking.totalAmount.toLocaleString('ru-RU')} ₽`,
          '',
          'Оператор рассмотрит заявку в течение нескольких часов.',
          'Статус заявки можно проверить в личном кабинете.',
          '',
          ...(payLine ? [payLine, ''] : []),
          `<a href="https://vedarai.ru/hub/tourist/bookings">Мои заявки →</a>`,
        ].join('\n'),
        parseMode: 'HTML',
      }));
    } catch (err) {
      // Туристу сообщение не ушло — бронь от этого не ломается, но отказ назван.
      logSwallowedFailure('notify/booking-telegram', `сообщение туристу о новой заявке ${booking.id}`, err);
    }
  })();
}

/**
 * Оператор подтвердил бронирование — уведомление туристу.
 */
export function notifyTouristBookingConfirmed(
  userId: string,
  booking: {
    id: string;
    tourTitle: string;
    date: Date;
    participants: number;
    /** Страница брони с ключом — там кнопка оплаты после подтверждения. */
    url?: string;
  }
): void {
  void (async () => {
    try {
      const chatId = await getTouristTelegramId(userId);
      if (!chatId) return;

      const dateStr = booking.date.toLocaleDateString('ru-RU', {
        day: 'numeric', month: 'long', year: 'numeric',
      });

      await logUndelivered('notify/booking-telegram', `сообщение туристу о подтверждении ${booking.id}`, telegramService.sendMessage({
        chatId,
        text: [
          '<b>Оператор подтвердил заявку</b>',
          '',
          `<b>Тур:</b> ${esc(booking.tourTitle)}`,
          `<b>Дата:</b> ${dateStr}`,
          `<b>Участников:</b> ${booking.participants}`,
          '',
          booking.url && platformAcceptsPayments()
            ? 'Теперь бронь можно оплатить — кнопка оплаты на странице брони.'
            : !platformAcceptsPayments()
            ? 'Оплата — напрямую оператору: Ведар платежи не принимает, реквизиты сообщит оператор.'
            : 'Подготовьтесь к поездке — оператор свяжется с вами ближе к дате.',
          '',
          `<a href="${escAttr(booking.url ?? 'https://vedarai.ru/hub/tourist/bookings')}">Детали заявки →</a>`,
        ].join('\n'),
        parseMode: 'HTML',
      }));
    } catch (err) {
      // Туристу сообщение не ушло — бронь от этого не ломается, но отказ назван.
      logSwallowedFailure('notify/booking-telegram', `сообщение туристу о подтверждении ${booking.id}`, err);
    }
  })();
}

/**
 * Бронирование отменено — уведомление туристу с деталями возврата.
 */
export function notifyTouristBookingCancelled(
  userId: string,
  booking: {
    id: string;
    tourTitle: string;
    cancelledBy: 'tourist' | 'operator' | 'admin';
    refundPercent: number;
    refundAmount: number;
    refundReason: string;
  }
): void {
  void (async () => {
    try {
      const chatId = await getTouristTelegramId(userId);
      if (!chatId) return;

      const byLabel = booking.cancelledBy === 'operator'
        ? 'Оператор отменил заявку'
        : booking.cancelledBy === 'admin'
          ? 'Заявка отменена администратором'
          : 'Заявка отменена';

      const refundLine = booking.refundAmount > 0
        ? `\n<b>Возврат:</b> ${booking.refundAmount.toLocaleString('ru-RU')} ₽ (${booking.refundPercent}%)`
        : booking.refundReason ? `\n<b>Возврат:</b> ${esc(booking.refundReason)}` : '';

      await logUndelivered('notify/booking-telegram', `сообщение туристу об отмене ${booking.id}`, telegramService.sendMessage({
        chatId,
        text: [
          `<b>${byLabel}</b>`,
          '',
          `<b>Тур:</b> ${esc(booking.tourTitle)}`,
          refundLine,
          booking.refundReason ? `<i>${esc(booking.refundReason)}</i>` : '',
          '',
          'Если есть вопросы — напиши прямо здесь или обратись в поддержку.',
        ].filter(s => s !== '').join('\n'),
        parseMode: 'HTML',
      }));
    } catch (err) {
      // Туристу сообщение не ушло — бронь от этого не ломается, но отказ назван.
      logSwallowedFailure('notify/booking-telegram', `сообщение туристу об отмене ${booking.id}`, err);
    }
  })();
}

/**
 * Срок документа подходит к концу.
 *
 * Отправляется один раз на документ — отметку ставит вызывающий
 * (`markDocumentReminderSent`), иначе напоминание придёт каждый день до
 * самого истечения.
 *
 * Номер документа В СООБЩЕНИЕ НЕ ИДЁТ: это персональные данные, а Telegram —
 * зарубежный канал. Человеку хватает вида документа и даты, чтобы понять, о
 * чём речь.
 */
export function notifyTouristDocumentExpiring(
  userId: string,
  doc: { documentType: string; expiryDate: string; daysLeft: number },
): void {
  void (async () => {
    try {
      const chatId = await getTouristTelegramId(userId);
      if (!chatId) return;
      const when = doc.daysLeft <= 0
        ? 'срок уже истёк'
        : `осталось дней: ${doc.daysLeft}`;
      await logUndelivered('notify/booking-telegram', 'напоминание туристу о сроке документа', telegramService.sendMessage({
        chatId,
        text: [
          '<b>Документ скоро станет недействителен</b>',
          '',
          `${DOCUMENT_LABELS[doc.documentType] ?? doc.documentType} — до ${doc.expiryDate} (${when}).`,
          '',
          'Проверьте перед поездкой: без действующего документа не пустят на маршрут и не оформят страховку.',
        ].join('\n'),
      }));
    } catch (err) {
      // Молчать нельзя: непришедшее напоминание неотличимо от «напоминать было не о чем».
      // Текст ошибки — через маску ПД общего помощника (ревью #3464).
      logSwallowedFailure('notify/booking-telegram', 'напоминание туристу о сроке документа', err);
    }
  })();
}

/** Как называется вид документа для человека. Неизвестный вид показывается как есть. */
const DOCUMENT_LABELS: Record<string, string> = {
  passport: 'Паспорт',
  international_passport: 'Загранпаспорт',
  insurance: 'Страховка',
  visa: 'Виза',
  driver_license: 'Водительское удостоверение',
  medical: 'Медицинская справка',
};
