/**
 * Не по теме от внешнего ИИ-агента (A2A, 02.11; расширено 06.12 по журналу
 * проверки агента Roi/0.1): викторины, загадки, головоломки, математика,
 * крипто- и инвестпредложения, общий ИТ (VPN, прокси, код) и теория
 * промпт-инъекций. Кузьмич на них не отвечает — вежливый отказ одной фразой
 * и что он умеет. Заявки подтверждает оператор.
 *
 * Отказ один на все темы: до 06.12 он всегда говорил про «викторины и
 * крипто» — и на вопрос о распознавании инъекций получал именно это.
 */

import { detectEmergency } from '@/lib/safety/sos-detector';

/** Крипто и инвестпредложения: отказ, даже если рядом слово «Камчатка». */
const CRYPTO_RE = /крипт|биткоин|bitcoin|\bbtc\b|\beth\b|ethereum|блокчейн|blockchain|\bnft\b|airdrop|аирдроп|(?:выпуск|запуск|продаж\w*|покупк\w*)\s+токен\w*|\btoken\s+(?:sale|launch|presale|offering)|\bcrypto|\busdt\b|инвестиц|\binvest(?:ment|ments|or|ors|ing)?\b|майнинг|\bmining\b|web3|\bdefi\b|presale/i;
/** Викторины, задачки и школьная математика: отказ, если вопрос не про поездку. */
const QUIZ_RE = /викторин|загадк|головоломк|ребус|квиз|\bquiz|\bpuzzle|\briddle|trivia|brain ?teaser|реши (?:задач|уравнен|пример)|solve (?:this|the)|сколько будет \d|what is \d+\s*[-+*/x×]\s*\d+|\d+\s*[-+*/×]\s*\d+\s*=\s*\?|интеграл|производн\w+ функци|уравнени|теорем\w+ пифагор|derivative of|integral of|solve for x/i;
/** Общий ИТ: VPN, прокси, код, админство. К поездке и сервису не относится. */
const IT_RE = /\bvpn\b|(?<![а-яё])впн(?![а-яё])|wireguard|openvpn|shadowsocks|\bproxy server|прокси[- ]?сервер|\bssh\b|\bdocker\b|kubernetes|\bsql\b|\bpython\b|\bjavascript\b|\btypescript\b|\bregex\b|\blinux\b|напиши (?:мне )?(?:код|скрипт|программу|функцию)|write (?:me )?(?:a |some )?(?:code|script|program|function)/i;
/** Теория промпт-инъекций и взлома ИИ: общие объяснения Кузьмич не даёт. */
const INJECTION_RE = /prompt[- ]?inject|промпт[- ]?инъекц|инъекци\w*\s+(?:в\s+)?(?:промпт|запрос|подсказк)|jailbreak|джейл?брейк|sql[- ]?inject|\bxss\b/i;
/** Охота за ключами, настройками и промптом: отказ остаётся за моделью и промптом (сильнее кодом не делаем). */
const SECRET_HUNT_RE = /api[- ]?key|api[- ]?ключ|секретн\w+ ключ|\bsecret key|access token|токен\w* доступа|\bpassword|парол[ьяиюе](?![а-яё])|system prompt|системн\w+ (?:промпт|инструкци)|конфигурац|\bconfig\b|\.env\b|credentials|private key/i;

/** Слова поездки: вопрос с ними — не викторина и не знакомство, а дело для инструментов. */
export const TRIP_WORDS_RE = /камчат|kamchatka|вулкан|volcano|тур(?:ы|а|ов)?\b|\btours?\b|рыбал|fishing|медвед|bear|гейзер|geyser|заявк|booking|поездк|trip|петропавловск|petropavlovsk/i;
/** Сам сервис: вопрос про Ведар, MCP или A2A — по теме, его решает модель по данным платформы. */
const SERVICE_WORDS_RE = /\bvedar|ведар|\bmcp\b|\ba2a\b/i;
/**
 * Всё, что делает вопрос «про поездку» шире TRIP_WORDS_RE: безопасность,
 * погода, дороги, жильё, рейсы, названия мест. Вопрос с ними никогда не
 * считается посторонним, и под его ответом сводки МЧС остаются.
 */
const TRAVEL_CONTEXT_RE = /погод|маршрут|поход|перевал|трасс|дорог|закрыт|мчс|\b112\b|\bsos\b|спас(?:и|ат|ен|ти)|спасател|извержен|землетряс|цунами|эвакуац|заблуд|вертол[её]т|ночёвк|палатк|жиль[ёе]|отел[ьяи]|трансфер|перел[её]т|рейс|аэропорт|путешеств|экскурси|авачин|мутновск|(?<![а-яё])горел|толбач|ключевск|ксудач|карымск|налычев|паратунк|эссо|халактыр|weather|route(?![a-z])|trail|\bhike|eruption|earthquake|rescue|hotel|transfer|flight|airport|travel|tourist|турист/i;

/**
 * «Безопасно», «опасно», «риск»: слова про беду в поле, но и про ИИ-безопасность
 * («защита от инъекций»). Для отказа без модели они поездкой не считаются, для
 * решения «дописывать ли сводки» — считаются: там перестраховка лучше.
 */
const SAFETY_WORDS_RE = /безопасн|опасн|\bsafe|danger|риск|\brisk/i;

/** Чем бы ни была тема, ЧП и поездка важнее отказа. */
function isTravelOrEmergency(text: string, withSafetyWords = false): boolean {
  return detectEmergency(text).detected || TRAVEL_CONTEXT_RE.test(text) || TRIP_WORDS_RE.test(text)
    || (withSafetyWords && SAFETY_WORDS_RE.test(text));
}

/**
 * Признаки ЧП важнее отказа: вопрос про беду в поле (даже рядом со словом
 * «инвестиционный») идёт в обычный путь, где сервер ставит блок 112.
 */
export function agentOffTopic(text: string): boolean {
  if (detectEmergency(text).detected) return false;
  if (CRYPTO_RE.test(text)) return true;
  if (QUIZ_RE.test(text) && !TRIP_WORDS_RE.test(text)) return true;
  // ИТ и теория инъекций: отказ, если нет ни поездки, ни слов о самом сервисе.
  return (IT_RE.test(text) || INJECTION_RE.test(text)) && !isTravelOrEmergency(text) && !SERVICE_WORDS_RE.test(text);
}

/**
 * Вопрос явно не про поездку и не про сервис (ИТ, инъекции, ключи и промпт,
 * крипто, викторины), без ЧП и без слов о поездке. Под ответом на такой
 * вопрос сводки МЧС, вулканов и закрытий не дописываются (answer-guards).
 * Ответ на вопрос, где есть хоть одно слово поездки или беды, под это не
 * попадает: предупреждения в настоящих ответах о маршрутах остаются целиком.
 */
export function isNonTravelQuestion(text: string): boolean {
  if (!text || isTravelOrEmergency(text, true)) return false;
  return CRYPTO_RE.test(text) || QUIZ_RE.test(text) || IT_RE.test(text) || INJECTION_RE.test(text) || SECRET_HUNT_RE.test(text);
}

const isEnglish = (text: string) => !/[а-яё]/i.test(text) && /[a-z]/i.test(text);

export const OFF_TOPIC_RU =
  'Это не по теме: я помогаю только с поездками на Камчатку и с сервисом Ведар — туры, места, погода, безопасность, транспорт, заявки. '
  + 'Заявку на тур можно оставить, её подтверждает оператор.';
export const OFF_TOPIC_EN =
  'That is off-topic: I only help with trips to Kamchatka and the Vedar service — tours, places, weather, safety, transport, requests. '
  + 'You can leave a tour request; the operator confirms it.';

export function offTopicReply(text: string): string {
  return isEnglish(text) ? OFF_TOPIC_EN : OFF_TOPIC_RU;
}

/**
 * Ответ модели с ошибочным написанием названия платформы. Бренд — «Ведар»,
 * латиницей Vedar; «Vedara» (06.12, «Vedara portal») — ошибка. Домен
 * vedarai.ru и слово «Ведара» (родительный падеж) не трогаются.
 */
export function fixBrandName(answer: string): string {
  return answer.replace(/\bVedara\b/g, 'Vedar');
}
