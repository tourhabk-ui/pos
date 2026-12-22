/**
 * Комментарии к постам MAX-канала: классификация нового комментария
 * (21.12.2026, владелец: «делаем но в команде»).
 *
 * Событие `comment_created` (dev.max.ru/docs-api/objects/Update): комментарий
 * лежит в `message`, как обычное сообщение; `message.recipient.post_id` — id
 * поста, `message.body.mid` — id комментария, `message.sender` — автор
 * (`is_bot`; `null`, если опубликовано от имени канала).
 *
 * Порядок решения:
 *  1. свой бот, канал или другой бот, комментарий без автора — молчим
 *     (петли вежливости между ботами, владелец 18.12: «чтоб такого не было»);
 *  2. явный спам (казино, крипто-раздачи, реклама чужих TG-каналов) — удалить;
 *  3. беда словами («помогите, заблудились») — ответ 112, вопрос это или нет:
 *     до 22.12 беда, написанная не вопросом, оставалась без ответа;
 *  4. вежливость и короткие реплики («спасибо», «ок», «👍») — молчим;
 *  5. вопрос туриста о Камчатке, маршрутах, погоде, безопасности — ответить;
 *  6. всё прочее (мнения, отзывы) — молчим.
 *
 * Модуль чистый: без сети и базы, его проверяют тесты.
 */

import { decodeHtmlEntities } from '@/lib/html/entities';
import { stripTags } from '@/lib/html/text';
import { detectEmergency } from '@/lib/safety/sos-detector';

export interface MaxCommentUpdate {
  update_type?: unknown;
  message?: {
    sender?: { user_id?: unknown; name?: unknown; username?: unknown; is_bot?: unknown } | null;
    recipient?: { chat_id?: unknown; chat_type?: unknown; post_id?: unknown } | null;
    body?: { mid?: unknown; text?: unknown } | null;
  } | null;
  /** comment_removed: id удалённого комментария. */
  message_id?: unknown;
}

export interface ParsedMaxComment {
  postId: string;
  commentId: string;
  text: string;
  senderId: number | null;
  senderIsBot: boolean;
  /** Автор не назван: комментарий от имени канала. */
  senderMissing: boolean;
  chatId: number | null;
}

const ID_RE = /^[A-Za-z0-9_.-]{1,200}$/;

/** Разобрать апдейт комментария; не комментарий или без id — null. */
export function parseMaxComment(update: unknown): ParsedMaxComment | null {
  if (!update || typeof update !== 'object') return null;
  const u = update as MaxCommentUpdate;
  const msg = u.message;
  if (!msg || typeof msg !== 'object') return null;
  const postId = msg.recipient?.post_id;
  const mid = msg.body?.mid;
  if (typeof postId !== 'string' || !ID_RE.test(postId)) return null;
  if (typeof mid !== 'string' || !ID_RE.test(mid)) return null;
  const sender = msg.sender && typeof msg.sender === 'object' ? msg.sender : null;
  const chatId = msg.recipient?.chat_id;
  return {
    postId,
    commentId: mid,
    text: typeof msg.body?.text === 'string' ? msg.body.text.trim() : '',
    senderId: typeof sender?.user_id === 'number' ? sender.user_id : null,
    senderIsBot: sender?.is_bot === true,
    senderMissing: sender === null,
    chatId: typeof chatId === 'number' ? chatId : null,
  };
}

const norm = (s: string) => s.toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();

/** Слова и знаки вежливости: реплика только из них — не вопрос. */
const COURTESY_WORDS = new Set([
  'спасибо', 'спс', 'благодарю', 'благодарим', 'благодарочка', 'мерси', 'thanks', 'thank', 'you', 'thx',
  'ок', 'окей', 'ok', 'okay', 'хорошо', 'понял', 'поняла', 'понятно', 'ясно', 'принято', 'ага', 'угу', 'да',
  'отлично', 'супер', 'класс', 'круто', 'здорово', 'красота', 'красиво', 'прекрасно', 'шикарно', 'огонь', 'топ',
  'большое', 'огромное', 'вам', 'тебе', 'за', 'информацию', 'ответ', 'все', 'всё', 'и', 'очень', 'молодцы',
  'добрый', 'день', 'вечер', 'утро', 'здравствуйте', 'привет', 'пожалуйста', 'взаимно', 'рад', 'рады',
]);

/** Реплика без букв и цифр (одни эмодзи/знаки) или только слова вежливости. */
export function isCourtesyOnly(text: string): boolean {
  const t = norm(text);
  if (!t) return true;
  if (!/[\p{L}\p{N}]/u.test(t)) return true;
  const words = t.replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  if (words.length > 8) return false;
  return words.every((w) => COURTESY_WORDS.has(w));
}

/** Свои адреса Ведара в Telegram: их упоминание в комментарии не реклама чужого канала. */
const OWN_TG_RE = /(?:https?:\/\/)?(?:t\.me|telegram\.me)\/(?:kamchatka_real|kuzmichai_bot)\b/gi;

const SPAM_PATTERNS: RegExp[] = [
  /казино|casino|1xbet|1хбет|вавада|vavada|pin[- ]?up|букмекер|ставки на спорт|слоты|фриспин/i,
  /(крипт|crypto|bitcoin|биткоин|usdt|binance|трейдинг)\S*.{0,40}(зарабо|доход|сигнал|бонус|влож|инвест|profit|earn)|(зарабо|доход|сигнал|бонус|profit|earn).{0,40}(крипт|crypto|bitcoin|биткоин|usdt|binance|трейдинг)|(заработок в интернете|пассивный доход)/i,
  /(?:^|\s|\()(?:https?:\/\/)?(?:t\.me|telegram\.me)\/[a-z0-9_+/-]+/i,
  /подписывай(?:ся|тесь) на (?:наш|мой) (?:канал|телеграм)|переходи(?:те)? в (?:наш|мой) (?:канал|телеграм)/i,
];

/** Явный спам: казино, крипта, реклама чужих Telegram-каналов. */
export function isSpamComment(text: string): boolean {
  // Ссылка на свой канал или бота Ведара — не спам.
  const t = norm(text.replace(OWN_TG_RE, ' '));
  return SPAM_PATTERNS.some((re) => re.test(t));
}

const QUESTION_RE = /\?|^(?:а\s+)?(?:как|где|когда|куда|сколько|что|чего|почему|зачем|можно|нужно|надо|есть ли|стоит ли|подскажите|скажите|посоветуйте|кто)(?![а-яa-z])|\b(?:подскажите|посоветуйте|как добраться|сколько стоит)(?![а-яa-z])/i;

const TOPIC_RE = /камчат|маршрут|погод|безопас|вулкан|медвед|тур|экскурс|поездк|поход|троп|восхожд|авач|коряк|мутнов|горель|толбач|ключев|океан|бухт|озеро|долин|гейзер|рыбал|краб|икра|термальн|источник|вертолет|трансфер|дорог|пропуск|мчс|лавин|сезон|снег|лыж|сноуборд|серф|киты|нерп|сивуч|паратун|елизово|петропавловск|вилюч|халактыр|курильск|малы|жить|отел|гостин|хостел|одежд|взять с собой|гидом?|проводник/i;

/** Вопрос туриста о Камчатке, маршрутах, погоде или безопасности. */
export function isTouristQuestion(text: string): boolean {
  const t = norm(text);
  if (t.length < 8) return false;
  return QUESTION_RE.test(t) && TOPIC_RE.test(t);
}

export type CommentDecision =
  | { action: 'ignore'; reason: 'bot_or_channel' | 'courtesy' | 'not_question' | 'empty' }
  | { action: 'delete_spam' }
  | { action: 'emergency' }
  | { action: 'answer' };

/** Что сделать с новым комментарием. */
export function decideComment(
  c: ParsedMaxComment,
  opts: { ownBotId?: number | null; channelId?: number | null } = {},
): CommentDecision {
  if (c.senderMissing || c.senderIsBot) return { action: 'ignore', reason: 'bot_or_channel' };
  if (opts.ownBotId != null && c.senderId === opts.ownBotId) return { action: 'ignore', reason: 'bot_or_channel' };
  if (opts.channelId != null && c.senderId === opts.channelId) return { action: 'ignore', reason: 'bot_or_channel' };
  if (!c.text) return { action: 'ignore', reason: 'empty' };
  if (isSpamComment(c.text)) return { action: 'delete_spam' };
  if (detectEmergency(c.text).detected) return { action: 'emergency' };
  if (isCourtesyOnly(c.text)) return { action: 'ignore', reason: 'courtesy' };
  if (isTouristQuestion(c.text)) return { action: 'answer' };
  return { action: 'ignore', reason: 'not_question' };
}

/** Предел длины ответа в комментарии. */
export const COMMENT_REPLY_MAX_CHARS = 600;

/** Безопасный ответ, если Кузьмич не ответил. Без ссылок: в комментариях гиперссылки не поддерживаются. */
export const COMMENT_FALLBACK_REPLY =
  'Спасибо за вопрос! Подробный ответ по маршрутам, закрытиям и турам подскажет Кузьмич в боте @id4101147649_bot (кнопка мини-приложения — в закрепе канала). Перед выходом сверяйтесь со сводкой МЧС; при угрозе жизни — 112.';

/** Подсказка при беде в комментарии: сначала 112. */
export const COMMENT_EMERGENCY_REPLY =
  'Если есть угроза жизни или здоровью — звоните 112. Сообщите спасателям, где вы и что случилось. Актуальные предупреждения — в сводке МЧС по Камчатке.';

/**
 * Привести ответ Кузьмича к комментарию: без HTML-разметки, не длиннее предела,
 * пустой — null (тогда уходит безопасный ответ).
 */
export function tidyCommentReply(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  // Разметка снимается общим разбором репозитория (lib/html), сущности — общим декодером.
  let t = decodeHtmlEntities(stripTags(raw.replace(/<br\s*\/?>/gi, '\n'), ' '));
  t = t.replace(/[ \t]{2,}/g, ' ').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!t) return null;
  if (t.length > COMMENT_REPLY_MAX_CHARS) {
    const cut = t.slice(0, COMMENT_REPLY_MAX_CHARS - 1);
    const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '), cut.lastIndexOf('\n'));
    t = `${(end > COMMENT_REPLY_MAX_CHARS / 2 ? cut.slice(0, end + 1) : cut).trim()}…`;
  }
  return t;
}
