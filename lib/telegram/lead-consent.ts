/**
 * Согласие на персональные данные у заявки из Telegram-бота по ссылке
 * «оставить заявку» (`/start lead`) — слово владельца 06.12 «Сделать вариант 1».
 *
 * До 06.12 бот записывал заявку с именем из Telegram и ником (@username), не
 * спросив согласия: в базе лежало «согласие не записано», а заявку видели
 * туроператоры — партнёры Ведара. Теперь заявка пишется только после кнопки
 * «Согласен» под текстом согласия, и в заявку уходит запись: время нажатия,
 * канал и версия показанного текста.
 *
 * Текст — тот же, что у формы заявки без адресата на сайте
 * (`PD_CONSENT_OPERATORS_TEXT`): заявка из бота адресата не имеет, её видят в
 * кабинете компании на витрине Ведара. Версия едет в самой кнопке: кнопка,
 * нажатая под прежним текстом, согласием на новый не считается — бот
 * показывает новый текст заново.
 *
 * Нажатие — запись, а `callback_data` присылает клиент: неофициальный клиент
 * Telegram может прислать любую строку, не показав текста (ревью безопасности
 * #4204). Поэтому две проверки, и обе решает сервер:
 *   - кнопки подписаны и живут 3 дня (`signPayload`, lib/chat-cabinet/signed-payload):
 *     собранная руками строка отбивается до разбора;
 *   - «Согласен» засчитывается только в чате, которому бот этот текст показал
 *     (вебхук помнит показ, `LEAD_CONSENT_OFFER_TTL_MS`). Иначе бот показывает
 *     текст и ждёт нажатия под ним.
 *
 * Телефона здесь нет и не будет: в Telegram его не принимают
 * (`lib/telegram/phone-guard`). Связь — ник в Telegram или чат бота.
 *
 * Без базы и сети: адрес сайта — из настроек (`getPublicBaseUrl`).
 */
import { oneLine } from '@/lib/security/one-line';
import { consentWording, PD_CONSENT_POLICY_URL, type PdConsentRecord } from '@/lib/legal/pd-consent';
import { getPublicBaseUrl } from '@/lib/config';
import { signPayload } from '@/lib/chat-cabinet/signed-payload';

/** Заявка из бота адресата не имеет — текст «туроператорам — партнёрам Ведара». */
const PURPOSE = 'operators' as const;

/** Канал согласия: чат Кузьмича в Telegram (тот же, что у заявки из чата, lib/legal/pd-consent). */
export const TG_LEAD_CONSENT_SOURCE = 'kuzmich-tg';

const YES = 'lc:y:';
/** «Не надо» до подписи; кнопка несёт подписанную (`leadConsentNoPayload`). */
export const TG_LEAD_CONSENT_NO = 'lc:n';

/** Сколько вебхук помнит, что показал чату текст согласия: сутки. */
export const LEAD_CONSENT_OFFER_TTL_MS = 24 * 60 * 60 * 1000;

/** Кнопка «Согласен» несёт версию текста, под которым она показана; подписана. */
export function leadConsentYesPayload(): string {
  return signPayload(`${YES}${consentWording(PURPOSE).version}`);
}

export function leadConsentNoPayload(): string {
  return signPayload(TG_LEAD_CONSENT_NO);
}

export type LeadConsentPress =
  | { kind: 'yes' }
  /** Кнопка из сообщения с прежним текстом согласия: показать новый. */
  | { kind: 'stale' }
  | { kind: 'no' }
  | null;

export function parseLeadConsentPress(data: string): LeadConsentPress {
  if (data === TG_LEAD_CONSENT_NO) return { kind: 'no' };
  if (!data.startsWith(YES)) return null;
  return data.slice(YES.length) === consentWording(PURPOSE).version ? { kind: 'yes' } : { kind: 'stale' };
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * Первое сообщение после `/start lead`: что будет с заявкой, кому она уйдёт и
 * какие данные с ней запишутся, — до того, как человек что-то написал.
 * Имя из Telegram — свободный текст: экранируется (разметка HTML).
 */
export function leadConsentPrompt(firstName: string | null | undefined): string {
  const name = (firstName ?? '').trim();
  return [
    name ? `<b>Привет, ${esc(oneLine(name))}! Я — Кузьмич.</b>` : '<b>Привет! Я — Кузьмич.</b>',
    '',
    'Подберу тур по вашей заявке. Её увидят туроператоры — партнёры Ведара и ответят здесь, в Telegram.',
    // Всё, что запишется (ревью безопасности #4204): номер аккаунта — по нему бот отвечает в этом чате.
    'С заявкой запишутся ваше имя, ник и номер аккаунта в Telegram (чтобы ответить вам здесь) и то, что вы напишете о поездке. Телефон здесь не нужен.',
    '',
    `Чтобы записать заявку, нужно ваше согласие: «${esc(consentWording(PURPOSE).text)}».`,
    `Политика обработки данных: ${getPublicBaseUrl()}${PD_CONSENT_POLICY_URL}`,
  ].join('\n');
}

export function leadConsentButtons(): { inline_keyboard: Array<Array<{ text: string; callback_data: string }>> } {
  return {
    inline_keyboard: [[
      { text: 'Согласен', callback_data: leadConsentYesPayload() },
      { text: 'Не надо', callback_data: leadConsentNoPayload() },
    ]],
  };
}

/** После «Согласен»: что написать одним сообщением. */
export const LEAD_ASK_TRIP_TEXT = [
  'Спасибо. Расскажите о поездке одним сообщением — запишу заявку и подберу тур:',
  '',
  '• Что хотите (вулканы, медведи, рыбалка, термалки...)',
  '• Примерные даты или сезон',
  '• Сколько человек',
  '• Примерный бюджет на всех',
  '',
  '<i>Пришлю предложение прямо сюда через 1–2 минуты.</i>',
].join('\n');

/** После «Не надо»: заявки нет, разговор продолжается. */
export const LEAD_DECLINED_TEXT =
  'Хорошо, заявку не записываю. Про туры и места можно спрашивать и так — просто напишите вопрос.';

/** Кнопка под прежним текстом согласия. */
export const LEAD_CONSENT_STALE_TEXT = 'Текст согласия обновился. Вот новый — нажмите кнопку под ним.';

/** «Согласен» в чате, которому текст не показан (или показан больше суток назад). */
export const LEAD_CONSENT_REOFFER_TEXT = 'Чтобы записать заявку, нажмите «Согласен» под текстом согласия.';

/** Заявку оставляют в личном диалоге с ботом. */
export const LEAD_CONSENT_PRIVATE_ONLY_TEXT = 'Заявку оставляют в личном диалоге с ботом. Здесь ничего не записано.';

/**
 * Запись согласия для заявки: время нажатия «Согласен», канал и версия текста
 * из кнопки. Адреса у мессенджера нет — «неизвестен», как у чата Кузьмича.
 */
export function leadConsentRecord(consentAt: Date): PdConsentRecord {
  return {
    at: consentAt,
    ip: 'неизвестен',
    source: TG_LEAD_CONSENT_SOURCE,
    version: consentWording(PURPOSE).version,
  };
}
