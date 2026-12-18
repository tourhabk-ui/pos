/**
 * Конец разговора без ответа: благодарность и повтор того же сообщения (A2A).
 *
 * Скриншот владельца 18.12 («чтоб такого не было»): бот поддержки отвечал
 * боту поддержки поставщика, и они благодарили друг друга с пятницы — счёт
 * за API вырос с $18 до $1 460. У A2A Ведара свободный текст внешнего агента
 * идёт Кузьмичу (lib/a2a/chat), и на «спасибо» модель ответила бы новой
 * вежливостью, на которую чужой бот снова ответит благодарностью. Пределы
 * на клиента (lib/a2a/client-throttle: 20 текстовых вопросов в сутки) такой
 * круг только ограничивают сверху, но не останавливают.
 *
 * Здесь два правила, оба без модели:
 *  1. Сообщение — только благодарность, подтверждение или прощание, без
 *     вопроса и просьбы: разговор закончен, ответа нет. Подтверждение
 *     («да», «ок», «понял») считается концом, только если Кузьмич сам не
 *     задавал вопроса: иначе это ответ на его вопрос.
 *  2. То же самое сообщение, что и предыдущее сообщение агента в этом
 *     разговоре (подряд): на повтор ответа нет.
 * Признаки беды важнее обоих правил: сообщение о беде идёт обычным путём.
 *
 * Сообщение считается «только вежливостью», лишь когда после снятия
 * вежливых оборотов, обращений и подписи в нём не остаётся ни одного слова.
 * Любое слово о поездке, вопрос или просьба оставляет остаток, и сообщение
 * идёт Кузьмичу как раньше.
 *
 * Чистый модуль. Сторож: tests/unit/a2a-courtesy-loop.test.ts.
 */

import { detectEmergency } from '@/lib/safety/sos-detector';
import type { ChatTurn } from './task-store';

/** Оборот целиком — благодарность, прощание, пожелание. */
const CLOSING_PHRASES: readonly string[] = [
  // русский
  'спасибо', 'спасибо большое', 'большое спасибо', 'огромное спасибо', 'спасибо огромное',
  'благодарю', 'благодарим', 'благодарен', 'благодарна', 'благодарны',
  'признателен', 'признательна',
  'не за что', 'пожалуйста', 'взаимно', 'и вам', 'и тебе', 'вам тоже', 'тебе тоже',
  'до свидания', 'до связи', 'до встречи', 'всего доброго', 'всего хорошего', 'всего наилучшего',
  'хорошего дня', 'хорошего вечера', 'удачного дня', 'удачи', 'счастливо', 'пока',
  'было приятно', 'приятно было', 'рад был помочь', 'рады помочь', 'всегда рады помочь', 'обращайтесь',
  // english
  'thanks', 'thank you', 'thank u', 'thankyou', 'thx', 'ty', 'tysm', 'many thanks', 'thanks a lot',
  'thanks so much', 'thank you so much', 'thanks very much', 'thank you very much', 'thanks again',
  'thank you again', 'much appreciated', 'appreciated', 'appreciate it', 'appreciate your help',
  'greatly appreciated', 'cheers', 'you are welcome', 'youre welcome', 'you re welcome', 'my pleasure', 'no problem',
  'likewise', 'same to you', 'you too',
  'bye', 'goodbye', 'good bye', 'bye bye', 'see you', 'have a nice day', 'have a good day',
  'have a great day', 'have a wonderful day', 'take care', 'best regards', 'kind regards', 'regards',
  'best wishes', 'best',
];

/** Подтверждение: конец, только если Кузьмич не спрашивал. */
const ACK_PHRASES: readonly string[] = [
  'ок', 'окей', 'океюшки', 'хорошо', 'понял', 'поняла', 'понятно', 'ясно', 'принято', 'ладно',
  'договорились', 'отлично', 'супер', 'здорово', 'класс', 'замечательно', 'прекрасно', 'ага', 'угу',
  'да', 'все понятно', 'все ясно', 'все хорошо',
  'ok', 'okay', 'okey', 'k', 'kk', 'got it', 'understood', 'noted', 'roger', 'alright', 'all right',
  'great', 'perfect', 'awesome', 'cool', 'fine', 'sounds good', 'nice', 'wonderful', 'excellent',
  'yes', 'sure', 'all good', 'makes sense',
];

/** Слова, которые сами ничего не спрашивают и не просят: усилители, обращения, подписи. */
const FILLER_WORDS: readonly string[] = [
  'большое', 'огромное', 'еще', 'раз', 'вам', 'вас', 'ваш', 'вашу', 'ваше', 'ваши', 'вашего', 'тебе', 'тебя', 'за', 'помощь', 'информацию',
  'ответ', 'ответы', 'все', 'и', 'а', 'ну', 'же', 'очень', 'так', 'это', 'уж', 'всего',
  'кузьмич', 'ведар', 'уважением', 'уважением,', 'с',
  'you', 'very', 'much', 'so', 'a', 'lot', 'again', 'for', 'the', 'your', 'help', 'info',
  'information', 'response', 'reply', 'and', 'all', 'of', 'it', 'that', 'this', 'kuzmich', 'vedar',
  'too', 'thanks',
];


/**
 * Просьба, вопрос без «?» или слово о поездке и сервисе: такое сообщение —
 * не «только вежливость», даже если начинается с благодарности. Нужно,
 * когда остаток не из списка: «спасибо, а сколько стоит тур» идёт Кузьмичу.
 */
const REQUEST_RE = new RegExp([
  // вопросы и просьбы
  'подскаж', 'скаж', 'расскаж', 'уточн(?!ени)', 'сообщ', 'напиш', 'пришл', 'отправ', 'покаж', 'посовет',
  'сколько', '(?<![а-я])как(?:ой|ая|ие|ое|ую)?(?![а-я])', '(?<![а-я])где(?![а-я])', '(?<![а-я])когда(?![а-я])',
  '(?<![а-я])куда(?![а-я])', 'почему', 'зачем', 'можно', 'нужн', 'хочу', 'хотим', 'хотел', 'надо',
  'заброн', 'брон(?:ь|ир)', 'отмен', 'перенес', '(?<![а-я])есть(?![а-я])', 'помог(?:ите|и)(?![а-я])', 'жду', 'жд[её]м',
  'просьб', 'вопрос(?![а-я])', 'порекоменд', 'состав', 'посчита', 'рассчита', 'провер',
  '\\b(?:please|tell|send|show|advise|recommend|how|what|which|where|when|why|can you|could you|would you|need|want|book|cancel|price|cost|available|check|help me)\\b',
  // поездка, места, сервис
  'камчат', 'вулкан', 'тур(?:ы|а|ов|е|ом)?(?![а-я])', 'рыбал', 'медвед', 'гейзер', 'заявк', 'поездк', 'погод',
  'маршрут', 'поход', 'дорог', 'закрыт', 'мчс', 'вертол', 'жиль', 'отел', 'трансфер', 'перел[её]т', 'рейс',
  'аэропорт', 'экскурси', 'цен[аыуе](?![а-я])', 'стоимост', 'мест[ао]?(?![а-я])', 'дат[аыу](?![а-я])', 'ги[дт]',
  'авачин', 'мутновск', 'горел', 'толбач', 'ключевск', 'паратунк', 'эссо', 'халактыр', 'петропавловск', 'елизово',
  '\\b(?:kamchatka|volcano|tours?|fishing|bears?|geysers?|booking|trips?|weather|routes?|hike|hotel|transfer|flights?|airport|price|mcp)\\b',
].join('|'), 'iu');

function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, ' ')
    .replace(/[^\p{L}\p{N}?]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Для сравнения повторов: без «?» и регистра. */
export function repeatKey(text: string): string {
  return normalize(text).replace(/\?/g, ' ').replace(/\s+/g, ' ').trim();
}

const byLengthDesc = (a: string, b: string) => b.length - a.length;
const CLOSING = [...CLOSING_PHRASES].map((p) => normalize(p)).sort(byLengthDesc);
const ACKS = [...ACK_PHRASES].map((p) => normalize(p)).sort(byLengthDesc);
/** Описательные слова и обращения в благодарности с остатком. */
const DESCRIPTIVE = new Set([
  'подробный', 'подробную', 'подробные', 'детальный', 'детальную', 'быстрый', 'быструю', 'оперативный',
  'оперативную', 'исчерпывающий', 'исчерпывающую', 'полезный', 'полезную', 'полезные', 'хороший', 'отличный',
  'прекрасный', 'развернутый', 'понятный', 'понятное', 'ясный', 'полный', 'полную', 'ценный', 'ценную',
  'коллега', 'друзья', 'друг', 'ребят', 'команда', 'пояснение', 'пояснения', 'разъяснение', 'уточнение',
  'получилось', 'получилось!', 'вышло', 'удалось', 'обращение', 'время', 'уделенное', 'внимание', 'заботу', 'работу', 'обратную', 'связь',
  'detailed', 'quick', 'fast', 'prompt', 'helpful', 'great', 'good', 'excellent', 'clear', 'kind',
  'wonderful', 'useful', 'thorough', 'explanation', 'update', 'time', 'colleague', 'team', 'friend', 'feedback',
].map((w) => normalize(w)));

const FILLERS = new Set(FILLER_WORDS.map((w) => normalize(w)));

/** Снять обороты из списка с границ слов; вернуть остаток и признак, что хоть один снялся. */
function stripPhrases(text: string, phrases: readonly string[]): { rest: string; hit: boolean } {
  let rest = ` ${text} `;
  let hit = false;
  for (const p of phrases) {
    if (!p) continue;
    const needle = ` ${p} `;
    while (rest.includes(needle)) {
      rest = rest.replace(needle, ' ');
      hit = true;
    }
  }
  return { rest: rest.replace(/\s+/g, ' ').trim(), hit };
}

function lastAssistantAsked(history: readonly ChatTurn[]): boolean {
  for (let i = history.length - 1; i >= 0; i -= 1) {
    if (history[i]!.role === 'assistant') return asksQuestion(history[i]!.content);
  }
  return false;
}

/**
 * Сообщение — только благодарность, подтверждение или прощание, без вопроса,
 * просьбы и признаков беды.
 */
export function isCourtesyOnly(text: string, history: readonly ChatTurn[] = []): boolean {
  if (!text || text.includes('?')) return false;
  const norm = normalize(text).replace(/\?/g, '').trim();
  if (!norm) return false;
  // Длинное сообщение вежливостью не бывает, а перебор оборотов на нём лишний.
  if (norm.length > 600) return false;
  if (detectEmergency(text).detected) return false;

  const closing = stripPhrases(norm, CLOSING);
  const ack = stripPhrases(closing.rest, ACKS);
  if (!closing.hit && !ack.hit) return false;
  // Подтверждение — ответ, если Кузьмич спрашивал.
  if (ack.hit && lastAssistantAsked(history)) return false;
  const leftover = ack.rest.split(' ').filter((w) => w && !FILLERS.has(w));
  if (leftover.length === 0) return true;
  // Остаток есть: вежливость, только если каждое оставшееся слово —
  // описательное слово благодарности или подписи («подробный», «коллега»)
  // и в сообщении нет просьбы, вопроса и слов о поездке. Иначе это ответ
  // по делу, жалоба или просьба, и сообщение идёт Кузьмичу.
  if (!leftover.every((w) => DESCRIPTIVE.has(w))) return false;
  return !REQUEST_RE.test(norm) && !REQUEST_RE.test(text.toLowerCase().replace(/ё/g, 'е'));
}

/** Параметр запроса в адресе: «?utm_source=…», «&x=…». Знак вопроса в конце фразы сюда не входит. */
const URL_QUERY_RE = /[?&][\w.-]+=[^\s?]*/g;

/** «?» вне адресов: метка канала дописывает к ссылкам «?utm_source=…». */
function asksQuestion(text: string): boolean {
  return text.replace(URL_QUERY_RE, ' ').includes('?');
}

/** Предыдущее сообщение агента в этом разговоре — то же самое (повтор подряд). */
export function isConsecutiveRepeat(text: string, history: readonly ChatTurn[]): boolean {
  const key = repeatKey(text);
  if (!key) return false;
  for (let i = history.length - 1; i >= 0; i -= 1) {
    if (history[i]!.role === 'user') return repeatKey(history[i]!.content) === key;
  }
  return false;
}

export type CloseReason = 'courtesy' | 'repeat';

/** Почему разговор заканчивается без ответа; null — сообщение идёт обычным путём. */
export function conversationCloseReason(text: string, history: readonly ChatTurn[]): CloseReason | null {
  if (detectEmergency(text).detected) return null;
  if (isCourtesyOnly(text, history)) return 'courtesy';
  if (isConsecutiveRepeat(text, history)) return 'repeat';
  return null;
}
