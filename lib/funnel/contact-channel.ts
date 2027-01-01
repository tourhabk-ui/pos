/**
 * Чем связались с исполнителем: вид канала у шага `partner_contact` (#4951).
 *
 * Закрытый словарь. В `funnel_events.source` уходит только слово отсюда —
 * номер, ник и ссылка не уходят никуда. Вид называет тот, кто собирает кнопку
 * (карточка тура, страница компании), а не разбор адреса: личный чат и канал
 * в Telegram по ссылке не отличить.
 */
export const CONTACT_CHANNELS = [
  'phone', 'whatsapp', 'telegram', 'telegram_channel', 'max', 'site', 'video', 'email',
] as const;
export type ContactChannel = (typeof CONTACT_CHANNELS)[number];

/** Вид канала словами — для строки воронки. */
export const CONTACT_CHANNEL_RU: Record<ContactChannel, string> = {
  phone: 'телефон',
  whatsapp: 'WhatsApp',
  telegram: 'Telegram',
  telegram_channel: 'Telegram-канал',
  max: 'MAX',
  site: 'сайт',
  video: 'видео',
  email: 'почта',
};

/** Нажатия на контакты за окно — ответ отчёта. Лежит здесь, а не у запроса: экран не тянет серверный модуль. */
export interface ContactClicks {
  total: number;
  by_channel: Array<{ channel: ContactChannel; n: number }>;
  /** Нажатия, у которых вид канала не записан. */
  unnamed: number;
}
