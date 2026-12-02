/**
 * Предел сообщений на ОДИН чат Telegram / MAX до вызова модели (защита
 * Ведара 02.12, дыра 2 отчёта по классам угроз Positive Technologies: PT-7,
 * «истощение ресурсов и превышение допустимых затрат»).
 *
 * До этого у Кузьмича в мессенджерах не было ни одного ограничителя на чат:
 * `anonChatGuard/a2aChatGuard/widgetChatGuard` стоят на сайте, A2A и виджете.
 * Один аккаунт мог за минуты довести траты до общего суточного стопа, и
 * Кузьмич замолкал для всех, включая туриста в беде.
 *
 * Здесь — тот же `createRateLimiter` (lib/rate-limit), что у остальных
 * входов, а не новая система: два окна на ключ «платформа:чат» —
 * минута и сутки. Счёт в памяти процесса (как у соседних лимитов): рестарт
 * его сбрасывает, это плата за отсутствие миграции и новой таблицы.
 *
 * Сообщение с признаком беды (`detectEmergency`) лимитом НЕ режется и НЕ
 * молчит: даже над пределом оно сразу, без модели и без задержки, получает
 * готовый блок 112 + советы + ссылку на SOS. Модель над пределом не зовётся
 * и для него: признак беды — слова самого клиента, и «sos» в приписке иначе
 * выключал бы весь предел (ревью безопасности PR #3837, тот же порядок, что
 * `withEmergencyBlock` у A2A). Слот сообщение с признаком беды занимает, как
 * и любое другое.
 *
 * Логика суточного стопа расходов (`lib/ai/daily-spend-gate.ts`, зона
 * «Ограничители») здесь не меняется — модуль только подбирает текст отказа.
 */

import { createRateLimiter, type RateLimiter } from '@/lib/rate-limit';
import { KUZMICH_DAILY_REST_TEXT } from '@/lib/ai/daily-spend-gate';
import { withSosBlock } from '@/lib/safety/sos-detector';

/** Сообщений Кузьмичу в минуту с одного чата. */
export const MESSENGER_PER_MINUTE = 10;
/** Сообщений Кузьмичу за сутки с одного чата (скользящие 24 часа с первого). */
export const MESSENGER_PER_DAY = 60;

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * 60 * 1000;

const SOS_LINE = 'Кнопка SOS с координатами: vedarai.ru/sos';

export const MESSENGER_MINUTE_LIMIT_TEXT =
  `Слишком много сообщений подряд — подождите минуту и напишите снова. Если вы в опасности — звоните 112. ${SOS_LINE}`;

export const MESSENGER_DAY_LIMIT_TEXT =
  'На сегодня лимит сообщений Кузьмичу в этом чате исчерпан — это защита от перерасхода. ' +
  `Туры, маршруты и места открыты на vedarai.ru, заявку можно оставить там. Если вы в опасности — звоните 112. ${SOS_LINE}`;

/** Текст стопа расходов для мессенджера: тот же, что на сайте, плюс ссылка на SOS. */
export const MESSENGER_REST_TEXT = `${KUZMICH_DAILY_REST_TEXT} ${SOS_LINE}`;

export type MessengerPlatform = 'tg' | 'max';

let perMinute: RateLimiter | null = null;
let perDay: RateLimiter | null = null;

/** Только для тестов: пустые счётчики. */
export function resetMessengerChatGuardForTests(): void {
  perMinute = null;
  perDay = null;
}

function limiters(): { minute: RateLimiter; day: RateLimiter } {
  // Создаются при первом вызове, а не при импорте: core.ts тянут сотни тестов
  // с подменой lib/rate-limit.
  perMinute ??= createRateLimiter({ windowMs: MINUTE_MS, max: MESSENGER_PER_MINUTE });
  perDay ??= createRateLimiter({ windowMs: DAY_MS, max: MESSENGER_PER_DAY });
  return { minute: perMinute, day: perDay };
}

export type MessengerGateResult = { allowed: true } | { allowed: false; text: string };

/**
 * Берёт место чата в обоих окнах. Нельзя — готовый ответ без модели:
 * для беды — с блоком 112, советами и ссылкой SOS; для остальных — короткий отказ
 * (в нём тоже 112 и SOS). Ответ готов сразу: ни ожидания, ни повторного входа.
 * Ошибка самого счётчика не должна глушить Кузьмича, поэтому при сбое — «можно».
 */
export function takeMessengerSlot(
  platform: MessengerPlatform,
  chatId: number | string,
  userText: string,
  /**
   * false — апдейт MAX без ключа подписки: чат в его теле назвал кто угодно.
   * Такие апдейты считаются отдельным ключом, чтобы подделка не выжигала
   * предел настоящего чата.
   */
  verified = true,
): MessengerGateResult {
  let denied: 'minute' | 'day' | null = null;
  try {
    const key = `${platform}${verified ? '' : '-unverified'}:${chatId}`;
    const { minute, day } = limiters();
    if (!minute.check(key)) denied = 'minute';
    else if (!day.check(key)) denied = 'day';
  } catch {
    return { allowed: true };
  }
  if (!denied) return { allowed: true };
  const refusal = denied === 'minute' ? MESSENGER_MINUTE_LIMIT_TEXT : MESSENGER_DAY_LIMIT_TEXT;
  return { allowed: false, text: withSosBlock(refusal, userText).text };
}

/** Ответ на стопе суточных расходов: 112 и SOS всегда, при беде — ещё блок с советами. */
export function messengerRestText(userText: string): string {
  return withSosBlock(MESSENGER_REST_TEXT, userText).text;
}
