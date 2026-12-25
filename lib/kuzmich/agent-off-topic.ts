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

/**
 * Признаки темы шире трёх списков выше — только для решения «посторонняя ли
 * задача» (agentForeignTask). Сюда входят слова, по которым вопрос ПОХОЖ на
 * вопрос о поездке или о самом помощнике. Список намеренно широкий: лишнее
 * слово здесь значит «вопрос ушёл к модели, как раньше», а недостающее —
 * отказ настоящему вопросу.
 */
const TOPIC_HINT_RU_RE = /посмотр|увиде|посет|съезд|поех|поед|приех|приед|прилет|прилёт|добрат|доехат|отдых|отпуск|сезон|океан|(?<![а-яё])мор[еяю](?![а-яё])|пляж|озер|озёр|(?<![а-яё])рек[аиуе](?![а-яё])|(?<![а-яё])гор[аыуе]?(?![а-яё])|сопк|термал|источник|(?<![а-яё])кит(?:а|ы|ов)?(?![а-яё])|косатк|лосос|нерк|краб|(?<![а-яё])икр[аыу](?![а-яё])|(?<![а-яё])снег|лыж|сноуборд|с[её]рф|фрирайд|снегоход|джип|катер|лодк|сплав|восхожд|трек+инг|кемпинг|заповедн|природн|(?<![а-яё])парк|долин|кальдер|бухт|остров|(?<![а-яё])мыс(?![а-яё])|снаряж|рюкзак|комар|сувенир|билет|самол[её]т|гостиниц|хостел|база отдыха|гостев|аренд|прокат|такси|автобус|(?<![а-яё])гид(?:а|ы|ов|ом)?(?![а-яё])|оператор|бронир|пропуск|погранич|страховк|акклимат|ночлег|ночев|достопримеч|что взять|сколько сто|стоимост|(?<![а-яё])цен[аыуе](?![а-яё])|руб(?:л|\.|(?![а-яё]))|₽|(?<![а-яё])человек|(?<![а-яё])чел(?![а-яё])|двоих|троих|четверых|взросл|(?<![а-яё])дет(?:и|ей|ям|ьми)(?![а-яё])|реб[её]н|(?<![а-яё])семь[яеёию]|выходн|праздник|январ|феврал|(?<![а-яё])март|апрел|(?<![а-яё])ма[йяе](?![а-яё])|июн|июл|август|сентябр|октябр|ноябр|декабр|завтра|на связи|кузьмич|привет|здравств|добр(?:ый|ое|ой)\s+(?:день|утро|вечер)|помо[гч]|подскаж/i;
const TOPIC_HINT_LATIN_RE = /kamchat|kamtschat|kamczat|volc|vulk|vulc|wulk|\btours?\b|touris|turis|\btrips?\b|travel|viaj|viagg|voyag|reise|\bvisit|vacation|holiday|journey|itinerar|\bhik|\btrek|\bclimb|\bski|snowboard|\bsurf|\bwhale|salmon|hot springs?|\blakes?\b|\brivers?\b|\bocean|\bbeach|mountain|\bvalley|national park|nature (?:park|reserve)|\bisland|\bseason|\bguides?\b|\boperators?\b|\bbook(?:ing|ed)?\b|reserv|hostel|accommodat|lodg|helicopter|\bboat|\bpermit|\bvisa\b|insurance|\bgear\b|sightsee|how much (?:is|does|for)|\bprices?\b|\bcosts?\b|\badults?\b|\bkids?\b|\bchildren\b|\bfamily\b|\bpeople\b|weekend|tomorrow|\b(?:january|february|march|april|june|july|august|september|october|november|december)\b|liveness|health ?check|\bping\b|kuzmich|\bhello\b|\bhi\b|\bhey\b|good (?:morning|afternoon|evening)|\bhelp\b/i;
/**
 * Беда шире сторожа SOS: `detectEmergency` узнаёт не всякую фразу («человек
 * упал и не дышит» он 25.12 не узнал). Сообщение с любым из этих слов отказа
 * кодом не получает никогда: его читает модель, как раньше.
 */
const DISTRESS_HINT_RE = /упал|упали|дыш|кров|травм|перелом|ранен|ранил|больно|плохо|тон(?:у|ет|ем)(?![а-яё])|потерял|пропал|умира|сознани|скор(?:ая|ую)|врач|больниц|аптек|замерз|замёрз|обморо|провал|застрял|\bfell\b|\bfall(?:en)?\b|breath|bleed|injur|\bhurt|broken|\blost\b|missing|drown|unconscious|ambulance|doctor|hospital|dying|emergency|\bsick\b|frostbite|\bstuck\b|受伤|受傷|救|迷路|医|醫|危险|危險/i;
const TOPIC_HINT_ZH_RE = /堪察加|火山|旅|游|行程|酒店|住宿|天气|天氣|机票|機票|航班|熊|温泉|溫泉|钓鱼|釣魚|滑雪|预订|預訂|预约|預約|安全|路线|路線|徒步|景点|景點|向导|嚮導|导游|導遊|你好|您好|帮|幫/;

/** Признак темы в одном сообщении: поездка, безопасность, сам сервис или приветствие. */
function hasTopicHint(text: string): boolean {
  return isTravelOrEmergency(text, true) || SERVICE_WORDS_RE.test(text) || DISTRESS_HINT_RE.test(text)
    || TOPIC_HINT_RU_RE.test(text) || TOPIC_HINT_LATIN_RE.test(text) || TOPIC_HINT_ZH_RE.test(text);
}

/** Письменности, для которых слов темы у нас нет: арабская, корейская, кана, деванагари, тайская и другие. */
const OTHER_SCRIPT_RE = /[\u0590-\u06ff\u0900-\u0e7f\u3040-\u30ff\uac00-\ud7af]/;
/** Меньше слов — реплика, а не задача: «да», «а второй?», «какие даты?». */
export const FOREIGN_TASK_MIN_WORDS = 4;

/**
 * Посторонняя задача от внешнего агента (слово владельца 25.12 «оба», пункт 5
 * отчёта по выгрузкам 19–25.12): сложить числа, сравнить цены чайников на
 * румынском, собрать JSON по списку фруктов. Списком запрещённого такие
 * задачи не перечислить, поэтому правило обратное: отказ получает сообщение,
 * в котором НЕТ ни одного признака поездки, безопасности или самого сервиса.
 *
 * Чтобы не отказать настоящему вопросу, правило молчит («не знаю» — модель
 * решает, как раньше), когда:
 *   — в сообщении меньше FOREIGN_TASK_MIN_WORDS слов: это реплика;
 *   — признак темы есть в любом прошлом сообщении собеседника: «а второй?»
 *     после вопроса о турах — продолжение разговора;
 *   — в сообщении есть буквы письменности, для которой слов темы у нас нет
 *     (арабская, корейская, кана и другие): судить нечем;
 *   — есть признак беды: сторож SOS или слово из DISTRESS_HINT_RE.
 */
export function agentForeignTask(text: string, history: ReadonlyArray<{ role: string; content: string }> = []): boolean {
  const trimmed = text.trim();
  if (OTHER_SCRIPT_RE.test(trimmed)) return false;
  // Иероглифы пишутся без пробелов: слово считается по знакам.
  const words = trimmed.split(/\s+/).length + Math.floor((trimmed.match(/[\u4e00-\u9fff]/g)?.length ?? 0) / 2);
  if (words < FOREIGN_TASK_MIN_WORDS) return false;
  if (hasTopicHint(trimmed)) return false;
  return !history.some((turn) => turn.role === 'user' && hasTopicHint(turn.content));
}

const isEnglish = (text: string) => !/[а-яё]/i.test(text) && /[a-z]/i.test(text);

export const OFF_TOPIC_RU =
  'Это не по теме: я помогаю только с поездками на Камчатку и с сервисом Ведар — туры, места, погода, безопасность, транспорт, заявки. '
  + 'Заявку на тур можно оставить, её подтверждает оператор.';
export const OFF_TOPIC_EN =
  'That is off-topic: I only help with trips to Kamchatka and the Vedar service — tours, places, weather, safety, transport, requests. '
  + 'You can leave a tour request; the operator confirms it.';

export const OFF_TOPIC_ZH =
  '这不在我的范围内：我只协助堪察加旅行和 Vedar 服务——旅游线路、地点、天气、安全、交通、申请。'
  + '可以提交旅游申请，由运营商确认。';

/** Отказ на языке вопроса: русский при кириллице, китайский при иероглифах, иначе английский. */
export function offTopicReply(text: string): string {
  if (/[а-яё]/i.test(text)) return OFF_TOPIC_RU;
  if (/[\u4e00-\u9fff]/.test(text)) return OFF_TOPIC_ZH;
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
