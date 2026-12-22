/**
 * Уведомления о событиях брони оператора.
 *
 * Имя, телефон и почта туриста — ПД, и адресованы они не туристу, а нам и
 * оператору. Значит идут в MAX через общую дверь sendPdAlert (решение
 * владельца 23.08); в Telegram при недоступности MAX уходит заглушка без ПД.
 * Раньше здесь было три отправки подряд — админу в Telegram, оператору в
 * Telegram и оператору в MAX, — и первые две несли ПД полностью.
 *
 * notifyWeatherAlert ПД не содержит и остаётся в Telegram как было.
 */

import { sendPdAlert } from '@/lib/notifications/pd-alert';
import { oneLine } from '@/lib/security/one-line';
import { logSwallowedFailure } from '@/lib/observability/swallowed';
import { notifyTeam } from '@/lib/operators/team-notify';
import { getPublicBaseUrl } from '@/lib/config';
import { ownerBookingsUrl } from '@/lib/partners/cabinet-links';
import { bookingAnswerButtons, bookingChatActionsEnabledFor } from '@/lib/bookings/chat-owner-press';
import { BOOKING_ANSWER_TELEGRAM_LINE } from '@/lib/bookings/answer-ladder';
import { OPERATOR_CHANNEL_HOWTO } from '@/lib/partners/channel-howto';

async function tgSend(chatId: string, text: string): Promise<void> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token || !chatId) return;
  try {
    const res = await fetch(`${process.env.TELEGRAM_API_BASE||'https://api.telegram.org'}/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'HTML' }),
    });
    // Telegram отвечает 400/403 (битая разметка, бот заблокирован), не бросая.
    if (!res.ok) logSwallowedFailure('notify/operator-booking', 'сообщение в Telegram', new Error(`HTTP ${res.status}`));
  } catch (err) {
    // Бронь от отказа Telegram не ломается, но отказ назван.
    logSwallowedFailure('notify/operator-booking', 'сообщение в Telegram', err);
  }
}

/** Подставленное значение — одна строка: иначе имя «Иван⏎Телефон: …» вписало бы в уведомление свой номер. */
function esc(s: string): string {
  return oneLine(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export interface BookingNotifyPayload {
  booking_id: bigint | string;
  tour_title: string;
  tourist_name?: string;
  tourist_phone?: string;
  tourist_email?: string;
  booking_date: string;
  participants: number;
  final_price?: number;
  operator_name: string;
  operator_telegram_chat_id?: string;
  operator_max_chat_id?: string | number | null;
  /**
   * Телефон и почта оператора из `partners.contacts` — на случай, когда
   * канала у него нет вовсе. Тогда заявку до него доносит человек, и ему
   * нужно, ЧЕМ доносить (см. notifyNewBooking ниже).
   */
  operator_phone?: string | null;
  operator_email?: string | null;
  via?: string; // 'website' | 'website_auto_confirmed' | 'website_direct' | 'direct_contact' | 'api' | 'agent' | 'seat_request'
  /**
   * Кабинет оператора (partners.id). Есть — копия уходит и активным менеджерам
   * его команды с подключённым мессенджером (CRM 2г-4, lib/operators/team-notify).
   */
  operator_partner_id?: string;
  /**
   * Категория карточки продавца тура. Гид со своими турами (28.10) работает
   * в кабинете гида, а не оператора: ссылка в его личном сообщении ведёт в
   * «Свои туры» — кабинет оператора его не пустит.
   */
  operator_category?: string | null;
  /**
   * Статус брони на момент уведомления. 'new' у гида со своими турами — под
   * личным сообщением в MAX кнопки «Подтвердить» и «Отклонить» (вопрос, затем
   * «Да», lib/bookings/chat-owner-action). Нет поля — кнопок нет: бронь могла
   * быть подтверждена сразу (запрос мест, автоподтверждение).
   */
  booking_status?: string | null;
}

/** Чем кончилась доставка заявки оператору — три исхода, не два (§4.0). */
export type OperatorDeliveryOutcome =
  /** Ушло в канал оператора. */
  | { state: 'delivered'; channel: string }
  /** Канал есть, но доставка не удалась — оператор не виноват, чинить связь. */
  | { state: 'failed'; channel: string; reason: string }
  /** Канала нет вовсе: заявка не дойдёт никогда, пока не появится адрес. */
  | { state: 'no_channel' };

/**
 * Заявка оператору. Возвращает ИСХОД доставки, а не void.
 *
 * Находка эволюции 08.09 (issue #1719): у обоих операторов с живыми турами не
 * было ни MAX, ни Telegram — 12 живых туров, и заявка по любому из них
 * создавалась в базе и никуда не уезжала. Через 48 часов Watchdog записывал
 * это как «оператор игнорирует бронь»: наш пробел уезжал в вину оператору.
 *
 * Лог о таком случае здесь уже стоял. Лога мало: строка в консоли не создаёт
 * ни задачи, ни адресата. Поэтому «канала нет» — теперь ОТДЕЛЬНЫЙ исход,
 * который: уходит админу платформы как работа для человека (с телефоном и
 * почтой оператора из профиля — чтобы было чем звонить), и возвращается
 * вызывающему, чтобы тот не выдавал недоставленное за доставленное.
 */
export async function notifyNewBooking(payload: BookingNotifyPayload): Promise<OperatorDeliveryOutcome> {
  const priceStr = payload.final_price
    ? `${payload.final_price.toLocaleString('ru-RU')} ₽`
    : 'не указана';

  const viaLabel: Record<string, string> = {
    website: 'Сайт',
    website_auto_confirmed: 'Сайт — подтверждена автоматически (ваша настройка: дата из расписания, места есть)',
    website_direct: 'Прислана программой напрямую, а не с формы сайта — подтвердите сами: автоподтверждение на такие заявки не действует',
    direct_contact: 'Телефон/мессенджер',
    api: 'API',
    agent: 'Агент платформы (за клиента)',
    seat_request: 'Запрос мест (вы подтвердили места)',
  };

  // Общая часть — без ПД: её видно в обоих каналах.
  const common = [
    `<b>Новая бронь #${payload.booking_id}</b>`,
    `Тур: ${esc(payload.tour_title)}`,
    `Оператор: ${esc(payload.operator_name)}`,
    `Дата: ${payload.booking_date}`,
    `Участников: ${payload.participants}`,
    `Цена: ${priceStr}`,
    payload.via ? `Источник: ${viaLabel[payload.via] ?? payload.via}` : null,
  ].filter(Boolean) as string[];

  const contacts = [
    payload.tourist_name ? `Турист: ${esc(payload.tourist_name)}` : null,
    payload.tourist_phone ? `Телефон: ${esc(payload.tourist_phone)}` : null,
    payload.tourist_email ? `Email: ${esc(payload.tourist_email)}` : null,
  ].filter(Boolean) as string[];

  const text = [...common, ...contacts].join('\n');
  const stub = [
    ...common,
    contacts.length > 0 ? 'Контакты туриста — в MAX и в кабинете.' : 'Контактов туриста в брони нет.',
  ].join('\n');

  const link = {
    text: 'Открыть бронь',
    url: `${getPublicBaseUrl()}/hub/operator/bookings/${payload.booking_id}`,
  };

  // Админ платформы.
  const adminRes = await sendPdAlert({ text, stub, buttons: [link] });
  if (!adminRes.delivered) {
    console.error(`[notifyNewBooking] админу ПД не доставлены (${adminRes.channel}) — ${adminRes.reason}`);
  }

  // Менеджеры команды кабинета (CRM 2г-4) — тот же текст, своим адресом. На
  // исход доставки чату кабинета копия не влияет, но «нет канала» ниже знает,
  // дошли ли контакты туриста до команды (в MAX; заглушка в Telegram их не несёт).
  const team = payload.operator_partner_id
    ? await notifyTeam(payload.operator_partner_id, { text, stub, buttons: [link] }, `бронь #${payload.booking_id}`)
    : null;
  const teamDelivered = team?.state === 'sent' ? team.delivered : 0;

  // Оператор — только если у него есть хоть один адрес. Ссылка — в его
  // кабинет: у гида со своими турами это «Свои туры». Ждущей брони — ещё
  // кнопки ответа «Подтвердить» и «Отклонить» (туроператору — со слова
  // владельца 30.10 «Да, как у гида»; только MAX: из заглушки Telegram
  // sendPdAlert их убирает). Бронь его тура — значит, свои туры он продаёт.
  // Копии менеджерам команды кнопок нет: нажать их вправе только тот, кто
  // подключил чат кабинета (lib/bookings/chat-owner-action).
  if (payload.operator_max_chat_id || payload.operator_telegram_chat_id) {
    const answer = payload.booking_status === 'new'
      && bookingChatActionsEnabledFor({ category: payload.operator_category, sellsTours: true })
      ? bookingAnswerButtons(String(payload.booking_id))
      : [];
    // Заглушка оператору в Telegram (#3960): MAX у него может и не быть, поэтому
    // контакты — «в кабинете», а ответ — во «Входящих» чата, где у брони те же
    // кнопки. Строка ответа — только когда бронь ждёт его ответа.
    const opStub = [
      ...common,
      contacts.length > 0 ? 'Имя и телефон туриста — в кабинете.' : 'Контактов туриста в брони нет.',
      answer.length > 0 ? BOOKING_ANSWER_TELEGRAM_LINE : null,
    ].filter(Boolean).join('\n');
    const opRes = await sendPdAlert({
      text,
      stub: opStub,
      buttons: [...answer, { text: link.text, url: ownerBookingsUrl(payload.operator_category, payload.booking_id) }],
      to: {
        maxChatId: payload.operator_max_chat_id,
        telegramChatId: payload.operator_telegram_chat_id,
      },
    });
    if (!opRes.delivered) {
      console.error(`[notifyNewBooking] оператору ПД не доставлены (${opRes.channel}) — ${opRes.reason}`);
      return { state: 'failed', channel: opRes.channel, reason: opRes.reason ?? 'причина не названа' };
    }
    return { state: 'delivered', channel: opRes.channel };
  }

  // Канала нет. Это не сбой доставки, а её отсутствие: заявка не дойдёт ни
  // сейчас, ни завтра. Значит её доносит человек — и ему отправляется задача,
  // а не запись в лог.
  const opContacts = [
    payload.operator_phone ? `Телефон: ${esc(payload.operator_phone)}` : null,
    payload.operator_email ? `Почта: ${esc(payload.operator_email)}` : null,
  ].filter(Boolean) as string[];
  const handoff = [
    teamDelivered > 0
      ? `<b>У кабинета оператора нет своего канала — бронь с контактами туриста дошла только до менеджеров команды (${teamDelivered})</b>`
      : `<b>Заявка не дойдёт до оператора — нет канала</b>`,
    `Оператор: ${esc(payload.operator_name)}`,
    `Бронь #${payload.booking_id}, тур: ${esc(payload.tour_title)}`,
    `Дата: ${payload.booking_date}, участников: ${payload.participants}`,
    '',
    opContacts.length > 0
      ? 'Свяжитесь с оператором сами:'
      : 'Контактов оператора в профиле тоже нет — заявку донести нечем, нужен разбор.',
    ...opContacts,
    '',
    // Привязки по почте нет с 09.10 — действующий путь, общий с Growth Scan (#3960).
    OPERATOR_CHANNEL_HOWTO,
  ].join('\n');
  const handoffRes = await sendPdAlert({ text: handoff, stub: handoff, buttons: [link] });
  console.error(
    `[notifyNewBooking] у оператора «${payload.operator_name}» нет ни MAX, ни Telegram — заявка #${payload.booking_id} до него не дойдёт` +
    (handoffRes.delivered ? '; задача передана админу' : `; АДМИНУ ТОЖЕ НЕ УШЛО (${handoffRes.channel}) — ${handoffRes.reason}`),
  );
  return { state: 'no_channel' };
}

export async function notifyBookingPaid(
  bookingId: bigint | string,
  tourTitle: string,
  amount: number,
  operatorTelegramChatId?: string,
  touristName?: string,
  touristPhone?: string,
  operatorMaxChatId?: string | number | null,
): Promise<void> {
  const common = [
    `<b>Оплата получена — бронь #${bookingId}</b>`,
    `Тур: ${esc(tourTitle)}`,
    `Сумма: ${amount.toLocaleString('ru-RU')} ₽`,
  ];
  const contacts = [
    touristName ? `Турист: ${esc(touristName)}` : null,
    touristPhone ? `Телефон: ${esc(touristPhone)}` : null,
  ].filter(Boolean) as string[];

  const text = [...common, ...contacts].join('\n');
  const stub = [
    ...common,
    contacts.length > 0 ? 'Контакты туриста — в MAX и в кабинете.' : 'Контактов туриста в брони нет.',
  ].join('\n');

  const link = {
    text: 'Открыть бронь',
    url: `${getPublicBaseUrl()}/hub/operator/bookings/${bookingId}`,
  };

  // Владелец платформы. Адрес в MAX у него один — общий рабочий чат.
  const ownerRes = await sendPdAlert({ text, stub, buttons: [link] });
  if (!ownerRes.delivered) {
    console.error(`[notifyBookingPaid] владельцу ПД не доставлены (${ownerRes.channel}) — ${ownerRes.reason}`);
  }

  if (operatorMaxChatId || operatorTelegramChatId) {
    const opRes = await sendPdAlert({
      text,
      stub,
      buttons: [link],
      to: { maxChatId: operatorMaxChatId, telegramChatId: operatorTelegramChatId },
    });
    if (!opRes.delivered) {
      console.error(`[notifyBookingPaid] оператору ПД не доставлены (${opRes.channel}) — ${opRes.reason}`);
    }
  }
}

export async function notifyWeatherAlert(
  tourId: bigint | string,
  tourTitle: string,
  issues: string[],
  bookingsCount: number,
  operatorTelegramChatId?: string
): Promise<void> {
  const text = [
    `<b>Погодный алерт — тур #${tourId}</b>`,
    `${esc(tourTitle)}`,
    `Проблемы:`,
    ...issues.map(i => `- ${esc(i)}`),
    `Бронь на дату: ${bookingsCount} чел.`,
    `Требуется решение: отмена / замена маршрута`,
  ].join('\n');

  const adminChatId = process.env.TELEGRAM_CHAT_ID;
  if (adminChatId) await tgSend(adminChatId, text);
  if (operatorTelegramChatId) await tgSend(operatorTelegramChatId, text);
}
