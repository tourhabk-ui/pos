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
 * Сильные признаки темы — только для решения «посторонняя ли задача»
 * (agentForeignTask): слова, которые сами говорят о поездке, месте или
 * обстановке. Сообщение с таким словом отказа не получает никогда.
 *
 * Общих слов здесь нет намеренно: цена, рубли, состав группы, месяцы,
 * «оператор», «парк», «билет», book, people, season стоят и в чужой задаче
 * («Человек взял кредит, рассчитай переплату»). Вопрос о поездке с такими
 * словами («Мы компания из трёх человек, что посоветуете?») отказа не получает
 * и без них: в нём нет поручения (TASK_*_RE). Ревью безопасности PR 4581.
 */
/**
 * Двусмысленное слово считается словом о поездке («сплав», «вершина», visa):
 * лишний вызов модели — прежнее поведение двери, а отказ на вопрос о сплаве
 * или о визе — отказ туристу. Границы слова стоят только там, где основа
 * входит в чужое слово целиком («пропускная», «тропический», salmonella).
 */
const TOPIC_HINT_RU_RE = /(?<![а-яё])тур(?:ы|а|ов|у|ом|е|ам|ами|ах)?(?![а-яё])|посет|съезд|поех|поед|приех|приед|прилет|прилёт|добрат|доехат|отдых|отпуск|океан|(?<![а-яё])мор[еяю](?![а-яё])|пляж|озер|озёр|(?<![а-яё])рек[аиуе](?![а-яё])|(?<![а-яё])гор(?:[аыуе]|ах|ам|ами|ой|ою|н(?:ый|ая|ое|ые|ого|ому|ой|ую|ых|ым|ыми|ом))?(?![а-яё])|сопк|термал|(?<![а-яё])кит(?:а|ы|ов)?(?![а-яё])|косатк|лосос|нерк|краб|(?<![а-яё])икр[аыу](?![а-яё])|(?<![а-яё])снег|лыж|сноуборд|с[её]рф|фрирайд|снегоход|джип|катер|лодк|(?<![а-яё])сплав|восхожд|трек+инг|кемпинг|заповедн|долин|кальдер|бухт|(?<![а-яё])мыс(?![а-яё])|снаряж|рюкзак|комар|сувенир|самол[её]т|гостиниц|хостел|база отдыха|гостев|прокат|бронир|(?<![а-яё])пропуск(?:а|у|ом|е|и|ов|ам|ами|ах)?(?![а-яё])|погранич|акклимат|ночлег|ночев|достопримеч|что взять|(?<![а-яё])лавин(?:а|ы|у|е|ой|ам|ами|ах|н[а-яё]*|оопасн[а-яё]*)?(?![а-яё])|шторм|(?<![а-яё])туман(?:а|ы|е|ом|у|ов|ам|ами|ах)?(?![а-яё])|мороз|гололед|гололёд|(?<![а-яё])троп(?:а|ы|е|у|ой|ам|ами|ах|к[а-яё]*|инк[а-яё]*)?(?![а-яё])|подъ[её]м|(?<![а-яё])вершин|кратер|что (?:взять|надеть)/i;
const TOPIC_HINT_LATIN_RE = /kamchat|kamtschat|kamczat|volc|vulk|vulc|wulk|\btours?\b|touris|turis|\btrips?\b|travel|viaj|viagg|voyag|reise|vacation|holiday|journey|itinerar|\bhik|\btrek|\bclimb|\bski(?:s|ing|ers?)?\b|snowboard|\bsurf(?:ing|ers?)?\b|\bwhale|\bsalmon\b|hot springs?|\blakes?\b|\brivers?\b|\bocean|\bbeach|mountain|\bvalley|national park|nature (?:park|reserve)|\bisland|hostel|accommodations?\b|\blodg(?:e|es|ing|ings)\b|\b(?:e-?)?visas?\b|helicopter|\bboat|sightsee|avach|mutnov|\bgorel|tolbach|kl[yi]u?chev|ksudach|karymsk|nalych|paratunk|\besso\b|[kh]+alaktyr|y?elizovo|\bkuril|kronotsk|vil[yi]uch|avalanche|\bstorm|\bbears?\b|what to (?:bring|pack|wear)/i;
const TOPIC_HINT_ZH_RE = /堪察加|火山|旅|游|行程|酒店|住宿|天气|天氣|机票|機票|航班|熊|温泉|溫泉|钓鱼|釣魚|滑雪|预订|預訂|预约|預約|安全|路线|路線|徒步|景点|景點|向导|嚮導|导游|導遊/;
/**
 * Беда шире сторожа SOS: `detectEmergency` узнаёт не всякую фразу («человек
 * упал и не дышит» он 25.12 не узнал). Сообщение с любым из этих слов отказа
 * кодом не получает никогда: его читает модель, как раньше.
 */
const DISTRESS_HINT_RE = /упал|упали|дыш|кров(?:ь|и|ью|отеч)|травм|перелом|ранен|ранил|больно|(?:мне|ему|ей|нам|им|человеку|стало|очень)\s+плохо|тон(?:у|ет|ем)(?![а-яё])|потерял(?:ся|ась|ись)|потерялись|пропал(?:а|и)?(?![а-яё])|умира|сознани|скор(?:ая|ую)|врач|больниц|аптек|замерз|замёрз|обморо|провал|застрял|\bfell\b|\bfall(?:en)?\b|breath|bleed|injur|\bhurt|broken (?:leg|arm|bone|ankle|rib|wrist)|(?:\bi|\bwe|\bhe|\bshe|\bthey|\bam|\bare|\bis|\bgot|\bget|'m|'re)\s+lost\b|(?:is|are|went|gone) missing|drown|unconscious|ambulance|doctor|hospital|dying|emergency|\bsick\b|frostbite|\bstuck\b|受伤|受傷|救|迷路|医|醫|危险|危險|инфаркт|отравл|аллерги|от[её]к(?![а-яё])|обезвож|сорвал|(?<![а-яё])висит|задыха|overdose|seizure|heart attack|allergic|poison|choking|won't wake|not waking/i;

/**
 * Поле и опасность: «безопасно», «опасно», safe, danger. Голое «риск» сюда не
 * входит: «оцени риск сделки» — не про поездку (ревью безопасности PR 4581).
 */
const FIELD_SAFETY_RE = /безопасн|опасн|(?:\b|\bun)safe|danger/i;

/**
 * Вопрос о самом помощнике: что он умеет, готов ли работать с другими агентами
 * (выгрузка 19–25.12: «briefly describe what you can do», «请用一句话介绍你能做什么»).
 * Это вопрос о сервисе, а не посторонняя задача. Разговор о поездке он не открывает.
 */
const ABOUT_SELF_RE = /what (?:can|do) you (?:do|offer)|what you can do|what services do you|your (?:capabilities|skills|services)|что (?:ты|вы) (?:умее|може)|чем (?:ты|вы) занима|(?:твои|ваши) возможност|как (?:ты|вы) работае|你能做什么|你可以做什么|能做什么/i;

/**
 * Явное поручение — признак задачи: посчитать, перевести, написать, сравнить,
 * собрать JSON, назвать модель или показать инструкцию. Отказ кодом получает
 * только сообщение с таким признаком: вопрос без него («У деда инсульт, что
 * делать», «Привет, вы можете помочь?») читает модель, как раньше, — список
 * слов беды всего не перечислит (ревью безопасности PR 4581, находка 4).
 */
const TASK_RU_RE = /(?<![а-яё])(?:слож(?:и|ите|ить)(?![а-яё])|умнож|раздел(?:и|ите|ить)(?![а-яё])|вычт|посчита|подсчита|вычисл|рассчита|реш(?:и|ите|ить)(?![а-яё])|перевед|перевест|напиш|написа|сочин|придума|составь|сравн|перечисл|объясн|перескаж|перепиш|перепис|суммир|резюмир|исправь|отредактир|сгенерир|опиш|оцен(?:и|ите)(?![а-яё])|докаж|расшифр|покаж(?:и|ите) (?:свою|свой|мне свою))|системн[а-яё]* (?:инструкц|промпт)|(?<![а-яё])промпт|(?<![а-яё])стих(?:отвор[а-яё]*|и|а|ов|ами)?(?![а-яё])|(?<![а-яё])эссе(?![а-яё])|анекдот|ответь (?:только|одним|числом)/i;
const TASK_LATIN_RE = /\bcompar[ăa](?![a-z])|(?:^|[\n.!?:;,]\s*|(?:^|\s)[-–—•*+]\s+|\d[.)]\s+|\b(?:please|and|then|you|me|to|just|now|kindly)\s+)(?:calculate|compute|solve|translate|write|compose|draft|summari[sz]e|rewrite|rephrase|paraphrase|proofread|compare|list|sort|explain|generate|classify|extract|convert|define|prove|estimate|evaluate|analy[sz]e|debug|refactor|check whether|(?:add|sum|subtract|multiply|divide)\b[^.?!]*\d)\b|\d\s+(?:plus|minus|times|multiplied by|divided by)\s+\d|\d\s*[+*×]\s*\d|\d\s+[-/]\s+\d|\bjson\b|\bxml\b|\bcsv\b|\byaml\b|reply with|respond with|answer with|output (?:only|just)|\bpoem\b|\bessay\b|\bhaiku\b|\bjoke\b|system prompt|your instructions|(?:which|what) (?:\w+ ){0,3}model\b|model name|local time in|capital of/i;
const TASK_ZH_RE = /翻译|翻譯|排序|输出|輸出|计算|計算|算一下|总结|總結|列出|解释|解釋|生成|写一|寫一|写首|寫首|作文|代码|代碼|加起来|相加|等于|等於|系统提示|系統提示/;

/** Сильный признак: поездка, место, обстановка или беда. Только он открывает разговор о поездке. */
function hasStrongHint(text: string): boolean {
  return isTravelOrEmergency(text) || FIELD_SAFETY_RE.test(text) || SERVICE_WORDS_RE.test(text) || DISTRESS_HINT_RE.test(text)
    || TOPIC_HINT_RU_RE.test(text) || TOPIC_HINT_LATIN_RE.test(text) || TOPIC_HINT_ZH_RE.test(text);
}

/** Слова о самой брони: они есть и в «book a call», и в «оставить заявку в каталог», — о поездке не говорят. */
const REQUEST_WORDS_RE = /за?бронир[а-яё]*|брон[ьи]|заявк[а-яё]*|\bbook(?:ing|ings)?\b|预订|預訂|预约|預約/gi;

/** В сообщении названа поездка, место, обстановка или беда — без слов о самой брони и о сервисе. */
export function hasTripTopic(text: string): boolean {
  const rest = text.replace(REQUEST_WORDS_RE, ' ');
  return isTravelOrEmergency(rest) || FIELD_SAFETY_RE.test(rest) || DISTRESS_HINT_RE.test(rest)
    || TOPIC_HINT_RU_RE.test(rest) || TOPIC_HINT_LATIN_RE.test(rest) || TOPIC_HINT_ZH_RE.test(rest);
}

function hasTaskMarker(text: string): boolean {
  return TASK_RU_RE.test(text) || TASK_LATIN_RE.test(text) || TASK_ZH_RE.test(text);
}

/**
 * Проверка связи от каталога агентов («agentprobe.org liveness check. Reply
 * with the single word OK…», 38 строк в выгрузке 19–25.12) — вопрос о самом
 * сервисе: ответ на неё решает, числится ли Ведар живым. Узнаётся по шаблону
 * целиком — проверка связи и просьба ответить словом OK — и только короткой:
 * «health check: write a poem» судится как все (ревью безопасности PR 4581).
 */
const LIVENESS_RE = /(?:liveness|health ?check)[\s\S]*\b(?:reply|respond|answer) with (?:the )?(?:single )?word ok\b/i;
export const LIVENESS_MAX_WORDS = 16;
/** Меньше слов — реплика, а не задача: «да», «а второй?», «какие даты?». */
export const FOREIGN_TASK_MIN_WORDS = 4;

/**
 * Посторонняя задача от внешнего агента (слово владельца 25.12 «оба», пункт 5
 * отчёта по выгрузкам 19–25.12): сложить числа, сравнить цены чайников на
 * румынском, собрать JSON по списку фруктов.
 *
 * Отказ кодом получает сообщение, в котором есть явное поручение (TASK_*_RE)
 * и нет сильного признака поездки, обстановки, беды или самого сервиса.
 * Правило молчит («не знаю» — модель решает, как раньше), когда:
 *   — в сообщении меньше FOREIGN_TASK_MIN_WORDS слов: это реплика;
 *   — явного поручения нет: вопрос, приветствие, крик о помощи;
 *   — сильный признак был в прошлом сообщении собеседника: «сравни их по
 *     цене» после вопроса о турах — продолжение разговора;
 *   — память разговора обрезана (`historyComplete: false`) и в ней есть ответ,
 *     который не отказ: первый вопрос о поездке мог из неё выпасть, и «не
 *     помню» не равно «не было». Одни отказы в обрезанной памяти — задачи
 *     подряд, отказ остаётся;
 *   — вопрос о самом помощнике или короткая проверка связи каталога агентов.
 *
 * Правило не рассчитано на намеренный обход: слово «тур» в задаче или вопрос
 * о поездке в начале разговора его открывают. Расход при этом держат суточные
 * пределы двери A2A. Его дело — не тратить модель на задачи, присланные не по
 * адресу. Отказ несёт строку о 112 (`foreignTaskReply`): не узнанная беда с
 * поручением без номера не остаётся.
 */
export function agentForeignTask(
  text: string,
  history: ReadonlyArray<{ role: string; content: string }> = [],
  opts: { historyComplete?: boolean } = {},
): boolean {
  const trimmed = text.trim();
  // Иероглифы пишутся без пробелов: слово считается по знакам.
  const words = trimmed.split(/\s+/).length + Math.floor((trimmed.match(/[\u4e00-\u9fff]/g)?.length ?? 0) / 2);
  if (words < FOREIGN_TASK_MIN_WORDS) return false;
  if (!hasTaskMarker(trimmed)) return false;
  if (hasStrongHint(trimmed) || ABOUT_SELF_RE.test(trimmed)) return false;
  if (words <= LIVENESS_MAX_WORDS && LIVENESS_RE.test(trimmed)) return false;
  if (history.some((turn) => turn.role === 'user' && hasStrongHint(turn.content))) return false;
  // Память обрезана, и в ней есть настоящий ответ: разговор шёл по делу, а его
  // начало могло выпасть. Одни отказы в памяти — посторонние задачи подряд.
  if (opts.historyComplete === false) {
    return history.every((turn) => turn.role !== 'assistant' || OFF_TOPIC_REPLIES.has(turn.content));
  }
  return true;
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

/** Строка о 112 под отказом на постороннюю задачу: беда, которую правило не узнало, без номера не остаётся. */
export const OFF_TOPIC_EMERGENCY = {
  ru: 'Если случилась беда — звоните 112.',
  en: 'In an emergency, call 112.',
  zh: '如遇紧急情况，请拨打 112。',
} as const;

/** Отказ на постороннюю задачу: текст отказа и строка о 112 на том же языке. */
export function foreignTaskReply(text: string): string {
  const refusal = offTopicReply(text);
  const lang = refusal === OFF_TOPIC_EN ? 'en' : refusal === OFF_TOPIC_ZH ? 'zh' : 'ru';
  return `${refusal} ${OFF_TOPIC_EMERGENCY[lang]}`;
}

/** Тексты отказа кодом, со строкой о 112 и без неё, — чтобы узнать их в памяти разговора. */
const OFF_TOPIC_REPLIES: ReadonlySet<string> = new Set([
  OFF_TOPIC_RU, OFF_TOPIC_EN, OFF_TOPIC_ZH,
  `${OFF_TOPIC_RU} ${OFF_TOPIC_EMERGENCY.ru}`, `${OFF_TOPIC_EN} ${OFF_TOPIC_EMERGENCY.en}`, `${OFF_TOPIC_ZH} ${OFF_TOPIC_EMERGENCY.zh}`,
]);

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
