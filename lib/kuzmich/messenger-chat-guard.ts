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
 * Сообщение с признаком беды (`detectEmergency`) суточным пределом обычных
 * сообщений НЕ режется: у беды свой суточный потолок (MESSENGER_DISTRESS_PER_DAY
 * на чат), и пока он не исчерпан, сообщение идёт в модель как обычно. Беда не
 * получает голого отказа и не ждёт: когда исчерпан и её потолок, а также над
 * МИНУТНЫМ пределом (он общий — иначе поток «sos» выжигал бы счёт за секунды)
 * сообщение сразу, без модели и без задержки, получает готовый блок 112 +
 * советы + ссылку SOS (тот же порядок, что `withEmergencyBlock` у A2A,
 * ревью безопасности PR #3837). Потолок беды нужен потому, что признак беды —
 * слова самого клиента: без него приписка «sos» снимала бы предел целиком.
 * Решение ведущего 03.12 («безопасность важнее»).
 *
 * Логика суточного стопа расходов (`lib/ai/daily-spend-gate.ts`, зона
 * «Ограничители») здесь не меняется — модуль только подбирает текст отказа.
 */

import { createRateLimiter, type RateLimiter } from '@/lib/rate-limit';
import { KUZMICH_DAILY_REST_TEXT } from '@/lib/ai/daily-spend-gate';
import { detectEmergency, withSosBlock } from '@/lib/safety/sos-detector';

/** Сообщений Кузьмичу в минуту с одного чата. */
export const MESSENGER_PER_MINUTE = 10;
/**
 * Сообщений Кузьмичу за окно в 24 часа с одного чата. Окно фиксированное:
 * оно открывается первым сообщением и закрывается ровно через 24 часа
 * (`createRateLimiter`), а не скользит и не совпадает с календарными сутками.
 */
export const MESSENGER_PER_DAY = 60;
/** То же окно, но свой счёт для сообщений с признаком беды (не делит 60 с обычными). */
export const MESSENGER_DISTRESS_PER_DAY = 30;

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * 60 * 1000;

const SOS_LINE = 'Кнопка SOS с координатами: vedarai.ru/sos';

export const MESSENGER_MINUTE_LIMIT_TEXT =
  `Слишком много сообщений подряд — подождите минуту и напишите снова. Если вы в опасности — звоните 112. ${SOS_LINE}`;

// Без слов «тур», «маршрут», «программа», «экскурс»: по ним MAX дописывает под
// ответ «Хотите оформить заявку?» (hasTourRecommendation), а под отказом
// кнопки брони быть не должно. Держит тест.
export const MESSENGER_DAY_LIMIT_TEXT =
  'На сегодня лимит сообщений Кузьмичу в этом чате исчерпан — это защита от перерасхода. ' +
  `Сайт vedarai.ru открыт как обычно, заявку можно оставить там. Если вы в опасности — звоните 112. ${SOS_LINE}`;

/** Приставка к отказу для голосового: оно не расшифровано, модель и расшифровка не вызывались. */
export const MESSENGER_VOICE_REFUSED_PREFIX = 'Голосовое не расшифровано. ';

/** Текст стопа расходов для мессенджера: тот же, что на сайте, плюс ссылка на SOS. */
export const MESSENGER_REST_TEXT = `${KUZMICH_DAILY_REST_TEXT} ${SOS_LINE}`;

export type MessengerPlatform = 'tg' | 'max';

let perMinute: RateLimiter | null = null;
let perDay: RateLimiter | null = null;
let perDistressDay: RateLimiter | null = null;

/** Только для тестов: пустые счётчики. */
export function resetMessengerChatGuardForTests(): void {
  perMinute = null;
  perDay = null;
  perDistressDay = null;
}

function limiters(): { minute: RateLimiter; day: RateLimiter; distressDay: RateLimiter } {
  // Создаются при первом вызове, а не при импорте: core.ts тянут сотни тестов
  // с подменой lib/rate-limit.
  perMinute ??= createRateLimiter({ windowMs: MINUTE_MS, max: MESSENGER_PER_MINUTE });
  perDay ??= createRateLimiter({ windowMs: DAY_MS, max: MESSENGER_PER_DAY });
  perDistressDay ??= createRateLimiter({ windowMs: DAY_MS, max: MESSENGER_DISTRESS_PER_DAY });
  return { minute: perMinute, day: perDay, distressDay: perDistressDay };
}

export type MessengerGateResult = { allowed: true } | { allowed: false; text: string };

/**
 * Берёт место чата. Минутное окно общее для всех сообщений; суточное — обычное
 * (MESSENGER_PER_DAY) или, для сообщения с признаком беды, своё
 * (MESSENGER_DISTRESS_PER_DAY). Нельзя — готовый ответ без модели: для беды —
 * блок 112 с советами и ссылкой SOS перед отказом; для остальных — короткий
 * отказ (в нём тоже 112 и SOS). Ответ готов сразу: ни ожидания, ни повторного
 * входа. Ошибка самого счётчика не должна глушить Кузьмича: при сбое — «можно».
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
    const key = messengerKey(platform, chatId, verified);
    const { minute, day, distressDay } = limiters();
    const distress = detectEmergency(userText).detected;
    if (!minute.check(key)) denied = 'minute';
    else if (!(distress ? distressDay : day).check(key)) denied = 'day';
  } catch {
    return { allowed: true };
  }
  if (!denied) return { allowed: true };
  return { allowed: false, text: refusalText(denied, userText) };
}

export type VoiceAdmitResult =
  | { allowed: true; reservedDistress: boolean }
  | { allowed: false; text: string };

/**
 * Допуск расшифровки голосового. Весь путь синхронный, без await: место
 * занимается здесь, до скачивания и callGeminiTranscribe, чтобы N параллельных
 * голосовых на последнем слоте не прошли все (ревью 03.12). Неудачная
 * расшифровка и ответы processMessage без aiChat тоже уже посчитаны.
 *
 * В пределах обычного дня занимает минутное и дневное окна (`check`, не
 * `getStatus`). Над обычным днём, пока жив потолок беды, занимает минутное
 * и потолок беды (человек в беде часто шлёт голос). Дальше, если текст идёт
 * в aiChat, второе место не берётся (`messengerSlotTaken`).
 *
 * Минутный предел закрывает расшифровку всегда. Когда исчерпаны и день, и
 * потолок беды — отказ без расшифровки. Итог на чат: 60 обычных + 10/мин,
 * и ещё до 30 расшифровок над днём через потолок беды.
 */
export function admitMessengerVoice(
  platform: MessengerPlatform,
  chatId: number | string,
  verified = true,
): VoiceAdmitResult {
  try {
    const key = messengerKey(platform, chatId, verified);
    const { minute, day, distressDay } = limiters();
    // Сначала смотрим, есть ли куда сесть, потом занимаем. Всё синхронно:
    // другой апдейт не вклинится, и отказ не сжигает минутный слот впустую.
    const minuteOpen = minute.getStatus(key, MESSENGER_PER_MINUTE).remaining > 0;
    const dayOpen = day.getStatus(key, MESSENGER_PER_DAY).remaining > 0;
    const distressOpen = distressDay.getStatus(key, MESSENGER_DISTRESS_PER_DAY).remaining > 0;
    if (!minuteOpen) {
      return { allowed: false, text: MESSENGER_VOICE_REFUSED_PREFIX + MESSENGER_MINUTE_LIMIT_TEXT };
    }
    if (!dayOpen && !distressOpen) {
      return { allowed: false, text: MESSENGER_VOICE_REFUSED_PREFIX + MESSENGER_DAY_LIMIT_TEXT };
    }
    minute.check(key);
    if (dayOpen) {
      day.check(key);
      return { allowed: true, reservedDistress: false };
    }
    distressDay.check(key);
    return { allowed: true, reservedDistress: true };
  } catch {
    return { allowed: true, reservedDistress: false };
  }
}

function messengerKey(platform: MessengerPlatform, chatId: number | string, verified: boolean): string {
  return `${platform}${verified ? '' : '-unverified'}:${chatId}`;
}

function refusalText(denied: 'minute' | 'day', userText: string): string {
  const refusal = denied === 'minute' ? MESSENGER_MINUTE_LIMIT_TEXT : MESSENGER_DAY_LIMIT_TEXT;
  return withSosBlock(refusal, userText).text;
}

/** Ответ на стопе суточных расходов: 112 и SOS всегда, при беде — ещё блок с советами. */
export function messengerRestText(userText: string): string {
  return withSosBlock(MESSENGER_REST_TEXT, userText).text;
}

/**
 * Это ответ-отказ (предел чата или стоп расходов), а не ответ Кузьмича? Нужно
 * MAX: под ответом со словом о туре он дописывает «Хотите оформить заявку?»,
 * а под отказом кнопок брони быть не должно. Тексты отказов этих слов и так не
 * содержат (держит тест), проверка — второй замок.
 */
export function isMessengerRefusal(reply: string): boolean {
  return reply.includes(MESSENGER_MINUTE_LIMIT_TEXT)
    || reply.includes(MESSENGER_DAY_LIMIT_TEXT)
    || reply.includes(KUZMICH_DAILY_REST_TEXT);
}
