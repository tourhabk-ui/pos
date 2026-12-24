/**
 * Места, цена и дорога на английском и китайском — русскими словами.
 *
 * Виджет и ответ чужому агенту говорят на языке собеседника, а проверка
 * (offer-claim-guard, seat-claims) знает только русские обороты: «5 seats left»
 * уходило неподтверждённым (ревью безопасности 23.12). Второй копии правил нет:
 * слова о местах, деньгах и датах заменяются русскими, и судит та же проверка.
 * Это не перевод для человека: наружу такой текст не идёт.
 */

export type ClaimLang = 'ru' | 'en' | 'zh';
export interface RussianClaim { text: string; lang: ClaimLang }

type Rule = readonly [RegExp, string | ((...m: string[]) => string)];

const MONTHS_EN = ['jan(?:uary)?', 'feb(?:ruary)?', 'mar(?:ch)?', 'apr(?:il)?', 'may', 'june?', 'july?', 'aug(?:ust)?', 'sept?(?:ember)?', 'oct(?:ober)?', 'nov(?:ember)?', 'dec(?:ember)?'];
const MONTHS_OF = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const MONTHS_IN = ['январе', 'феврале', 'марте', 'апреле', 'мае', 'июне', 'июле', 'августе', 'сентябре', 'октябре', 'ноябре', 'декабре'];
const MONTH_EN = `(${MONTHS_EN.join('|')})\\b\\.?`;
const monthEn = (word: string): number => MONTHS_EN.findIndex((re) => new RegExp(`^(?:${re})$`, 'i').test(word));
const DAYS_EN = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const DAYS_ON = ['понедельник', 'вторник', 'среду', 'четверг', 'пятницу', 'субботу', 'воскресенье'];
const DAYS_ZH = '一二三四五六日';
const NUMBERS_EN = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];
const DIGITS_ZH = '零一二三四五六七八九十';
/** «两万», «九千五百», «五» — сумма китайскими числительными. */
const SUM_ZH = '(?<!\\d\\s*)(?<![零一二两三四五六七八九十百千万])[零一二两三四五六七八九十百千万]+';
/** Слова о цене, которые дальше читаются как «цена». */
const PRICE_ZH = '(?:价格|费用|售价|票价|团费|价钱)';
const PRICE_ZH_RE = new RegExp(PRICE_ZH);
/** Слова той же фразы перед местом `at`: до знака препинания, не дальше сорока знаков. */
const clauseBefore = (said: string, at: number): string => /[^，。,；;！？!?]*$/.exec(said.slice(Math.max(0, at - 40), at))![0];
/** Где кончается сумма без валюты: «价格百分百», «价格一样» — не деньги. «九千一位», «1.5万块不含机票», «1.5万块优惠» — сумма. */
const SUM_ENDS_ZH = '(?=\\s*(?:$|[^\\u4e00-\\u9fff\\s]|[块起每的到至整含包余]|左右|上下|一个?[人位]|不[含包]|优惠|打折|以[上下内]))';
/**
 * Названия валют. «美金», «块», «英镑», «日元» — тоже деньги, и не рубли: без них «1.5万美金» читалось как 15 000 ₽
 * и подтверждалось рублёвой ценой из вывода (ревью безопасности 24.12). «一万块美金», «15000块人民币» — «块» перед названием.
 */
const CURRENCY_ZH = '块?(?:[卢盧]布|[美欧日韩港澳加新台](?:元(?!旦)|币)|新西兰元|人民币|美金|美刀|刀(?!具)|大洋|英?镑|泰铢|(?:瑞士)?法郎|瑞郎|卢比|比索|披索|坚戈|越南盾|印尼盾|克朗|里拉'
  + '|第纳尔|迪拉姆|兹罗提|福林|列伊|格里夫纳|索姆|苏姆|图格里克|雷亚尔|兰特|谢克尔|林吉特|令吉|比尔|里亚尔|里尔|克瓦查|列克|塔卡|基普|奈拉|瑞尔|塞地|先令|円)';
/**
 * «15000加拿大元», «1.5万以色列谢克尔», «15000日圆», «15000澳门币» — перед названием валюты названа страна, или слово за суммой
 * кончается знаком денег. Такая сумма не рубли, с какого бы знака слово ни начиналось (ревью безопасности 24.12: «加» и «日»
 * стоят среди слов, которыми продолжают о цене, и «1.5万加拿大元» читалось рублями). «15000名游客», «2741米» — счёт и мера.
 * «80加拿大元», «80円» — сумма любой длины (ревью безопасности 24.12).
 */
const NAMED_MONEY_ZH = `(?![名位人只头条年天次个张份吨岁米公千小])[\\u4e00-\\u9fff]{1,5}?(?:${CURRENCY_ZH}|元(?!旦)|币|圆)`;
/**
 * Слова, которые кончаются знаком денег, а деньгами не бывают: «300单元» — корпуса и блоки, «300金币», «500枚纪念币» — монеты
 * в подарок и в игре (замечание бота 24.12: счёт таких вещей читался чужой валютой, и верная цена рядом затиралась).
 * Сразу после слова о цене такое число остаётся суммой: «价格15000金币».
 */
const NOT_MONEY_ZH = '[个枚]?(?:单元|[金银铜硬古]币|纪念币|游戏币)';
/** Коды и знаки валют: «USD1.5万», «1.5万$», «15000 GBP» — валюта названа не словом (ревью безопасности 24.12). */
/** Коды валют ISO 4217, которые проверка знает по имени. */
export const ISO_MONEY = '(?:USD|EUR|CNY|RMB|RUB|RUR|GBP|JPY|KRW|HKD|TWD|THB|AUD|CAD|CHF|SGD|NZD|KZT|VND|INR|TRY|AED|MNT|BYN|UAH|UZS|KGS|PLN|CZK|SEK|NOK|DKK|ILS|MYR|IDR|PHP|BRL|MXN|ZAR)(?![A-Za-z])';
const MONEY_MARK = '[₽$€¥£₩₸]';
const MONEY_ZH = `(?:${CURRENCY_ZH}|块钱?|元(?!旦))`;
/** «5块石头», «2万块砖» — счёт кусков: после числа «块» — деньги, только когда на нём сумма кончается. */
const MONEY_AFTER_ZH = MONEY_ZH.replace('块钱?', `块(?:钱|${SUM_ENDS_ZH})`);
/**
 * За суммой — не валюта: конец суммы, счётные слова, меры, связки и слова, которыми продолжают о цене («成人», «两人同行»,
 * «团费含午餐», «全包» — замечание бота 24.12). Иное слово сразу за суммой — название валюты, которой проверка не знает
 * («15000塔卡», «1.5万基普»): такая сумма не рубли (ревью безопасности 24.12).
 */
/**
 * С этих слов начинаются названия стран, краёв и валют: «不丹努尔特鲁姆», «中非西法», «可兑换马克», «以太坊». Их первый знак стоит
 * среди слов, которыми продолжают о цене («不含», «中包含», «可以»), и сумма в валюте, названия которой проверка не знает,
 * читалась рублями (ревью безопасности 24.12). Список собран перебором названий стран и краёв: в нём те, что начинаются с
 * такого знака. Валюту с известным названием («也门里亚尔», «加拿大元») читает и правило о стране перед валютой; список нужен
 * для названия в написании, которого проверка не знает («也门利亚尔», «老挝吉普»). «多哥» и «多布拉» читает правило о «多» после суммы.
 * Так же и сами валюты: «便士», «便尼», «比塞塔», «几尼» начинаются со знака слов «便宜», «比», «几个» (ревью безопасности
 * 24.12: «价格15000便士» читалось рублями). Список — перебор названий валют мира в китайской записи. Счётное слово перед
 * валютой её не прячет: «15000个比特币», «15000张美元»; «枚» читает правило о названии валюты.
 */
const COUNTRY_ZH = '不丹|不列颠|中非|中国|中华|中东|中亚|中美|加拿大|加纳|加蓬|加勒比|也门|老挝|以色列|以太|几内亚|所罗门|比利时|比特|日本|台湾|太平洋'
  + '|根西|高丽|高棉|多米尼|外汇|可兑换|非洲|便士|便尼|比塞塔|几尼'
  + `|[个张][\\u4e00-\\u9fff]{0,5}?(?:${CURRENCY_ZH}|元(?!旦)|币|圆)`;
const NOT_CURRENCY_ZH = `(?!${COUNTRY_ZH})` + '[块起每的到至整含包余左上以一人位名只头条尾年天次步米家户间种座辆个张份吨岁棵公千小月日号很是也都还而和或且但比不已仅并及与就可即在给从对优打吧呢啊哦嘛了呀啦'
  + '多来几两二三四五六七八九十半第之些成团全儿孩老学需要另加外才便太挺较更最非相算划值贵高低少下中后前时内共总合净税费价钱定押订预付收退交买卖售等这那我你您他它们请能会将为被把让向往去出进回过看走住吃玩游客参报同跟如若因所故则再又'
  // счётные слова: «200顶帐篷», «300篇游记», «500艘船», «300级台阶» — счёт, а не валюта (слово о цене теперь ищется во всём предложении).
  // Знаков, с которых начинаются названия стран и валют («克罗地亚», «瓦努阿图», «所罗门»), здесь нет.
  + '顶艘架匹栋篇级阶处层度斤升秒站台件场页株颗朵本把根支枚群批]';
/**
 * Знак, с которого может начаться название валюты: иероглиф, буква каны или хангыль («15000ユーロ», «15000원»). Точка «・» и
 * знак долготы «ー» названия не начинают: «价格15000・含午餐» (замечание бота 24.12: блок каны брался целиком, со знаками).
 */
const NAME_SIGN_ZH = '[\\u3041-\\u3096\\u30a1-\\u30fa\\u4e00-\\u9fff\\uac00-\\ud7af]';
/** «15000多塔卡», «1.5万余基普» — «с лишним» перед названием валюты: слово о приблизительности валюту не прячет. */
const UNKNOWN_MONEY_RE = new RegExp(`^\\s*[多余]?\\s*(?!${NOT_CURRENCY_ZH})${NAME_SIGN_ZH}`);
/** Знак валюты по её названию; рубль — без названия и со словом «卢布». Незнакомая валюта — не рубль. */
const signZh = (money: string | undefined): string =>
  !money || /^块?(?:俄罗斯|俄)?[卢盧]布$|₽|^RU[BR]$/i.test(money) ? '₽' : /美|^刀$|\$|^USD$/i.test(money) ? '$' : /欧|€|^EUR$/i.test(money) ? '€' : /^(?:元|块钱?|¥)$|人民币|大洋|^(?:CNY|RMB)$/i.test(money) ? '¥' : '£';

/** «Seats» — о местах в туре; «spots» и «places» — только со словом «свободны»: «beautiful places» — о карте. */
const SEAT = '(?:seats?|slots?|vacanc(?:y|ies))';
const SPOT = '(?:spots?|places?|openings?|spaces?|tickets?)';
const OPEN = '(?:free|available|open|vacant|remaining|remains?(?=\\s*(?:$|[^\\sa-z]|(?:for|on|until|this|at)\\b))|left|unsold|spare)';
const BE = '(?:(?:is|are|’s|\'s|\'re|’re)\\s+)?(?:(?:still|currently|now|also|only|just)\\s+)*';
const MANY = '(?:(?:some|(?:a\\s+)?few|a\\s+couple\\s+of|several|plenty\\s+of|enough|many|(?:a\\s+)?lots?\\s+of|more|just|only|still|the|all)\\s+)*';
/** «A few open spaces» — места в туре, «the open spaces of the tundra» — простор. */
const A_FEW = '(?:(?:a\\s+)?few|plenty\\s+of|several|a\\s+couple\\s+of|enough|some|many|lots?\\s+of)';
const COUNT = '(\\d{1,4})(?:\\s*(?:-|–|to|of|out\\s+of)\\s*\\d{1,4})?';
/** День русскими словами: даты к этому времени уже заменены. */
const DAY = '(?:на\\s(?:\\d|выходные)|(?:после)?завтра|сегодня|в\\s(?:любую\\s)?(?:[а-яё]+[уеик]|четверг)\\s)';
const DAY_NEXT = `(?=\\s*${DAY})`;
/** «The bus has 17 seats», «巴士有17个座位» — вместимость; «The jeep tour on December 27: 5 seats» — места в туре. */
const VEHICLE_RE = /(?:\b(?:bus|minibus|van|minivan|car|vehicle|boat|helicopter|jeep|suv|cabin|seater|truck|capacity)\b(?!\s+(?:tour|trip|ride|excursion))|(?:巴士|大巴|中巴|车|直升机|船|艇|载客|容量)(?!游|团|之旅))(?:[^.;,。，；]|\.(?=\d))*$/i;
/** «Leaves the hotel by 10.10», «departs from 9.05 to 10.10» — часы, а не 10 октября. «Runs from 10.05 to 20.05» — и часы, и сезон: спорное считается датой. */
const HOUR_AFTER = '(?<!\\b(?:leav|depart|arriv|return|pick)[a-z]*\\s+(?:up\\s+)?(?:from|by|till|until|(?:from\\s+)?(?:the|our|your)\\s+[a-z]+\\s+by)\\s+(?:\\d{1,2}\\.\\d{2}\\s*(?:to|до|till|until|–|-)\\s*)?)';
/** «27.12» — дата, а «10.30» и «12.50» — время и размер: день не больше 31, месяц не больше 12, рядом нет «at» и единицы. */
const DAY_RE = new RegExp(`\\s${DAY}|(?<![\\d.,]|\\bat\\s+)(?:2[4-9]|3[01]|${HOUR_AFTER}(?:0?[1-9]|1\\d|2[0-3]))\\.(?:0[1-9]|1[0-2])(?!\\d|\\s*(?:kg|h|hours?|am|pm|км|метров|公里|米|出发)(?![a-zа-яё]))`, 'i');
/** «We visit 5 places on December 27» — места на карте. */
const NOT_VISITED = '(?<!\\b(?:visit|see|explore|show|cover|photo|stop)[a-z]*\\b[^.;,]{0,30})';
/** «Until 27.12», «after the 27th», «next week» — срок, а не местность. */
const PERIOD = `(?:\\s+(?:(?:until|till|from|through|throughout|before|by|after|since|starting|during|in|this|next|all|on|for|the|and|to|of|end|middle|beginning)\\s+)*(?:\\d[\\d.–-]*(?:st|nd|rd|th)?|[а-яё]+|${MONTHS_EN.join('|')}|week|month|season|winter|spring|summer|autumn|fall|year|holidays?|christmas)(?![a-zа-яё\\d]))+`;
/** Фраза кончилась или началась другая: после срока о самой местности ничего не сказано. */
const PHRASE_ENDS = '(?=\\s*(?:$|[,;:!?)—–-]|\\.(?!\\d)|(?:and|but|so|if|only|still|now|book|reserve|hurry)\\b))';
const NONE = ' мест нет ';
const SOME = ' есть свободные места ';

/** «2026-12-27», «on 27/12», «on 12/27», «on 27.12» — днём и месяцем через точку: так даты читает русская проверка. */
const NUMERIC_DATES: readonly Rule[] = [
  [/(?<!\d)20\d\d-(\d{2})-(\d{2})(?!\d)/g, ' на $2.$1 '],
  [/\b(?:on|for)\s+(\d{1,2})\/(\d{1,2})(?:\/\d{2,4})?(?!\d)/gi, (_, a, b) => ` на ${Number(b) > 12 ? `${b}.${a!.padStart(2, '0')}` : `${a}.${b!.padStart(2, '0')}`} `],
  [/\b(?:on|for)\s+(\d{1,2}\.\d{2})(?!\d)(?:\.\d{2,4})?/gi, ' на $1 '],
];

const ENGLISH: readonly Rule[] = [
  ...NUMERIC_DATES,
  [/(\d),(?=\d{3}(?!\d))/g, '$1 '],
  [new RegExp(`\\b(${NUMBERS_EN.join('|')})\\b(?=\\s+(?:(?:more|${OPEN})\\s+)*(?:${SEAT}|${SPOT}|${OPEN})\\b)`, 'gi'), (_, w) => String(NUMBERS_EN.indexOf(w!.toLowerCase()))],
  // Даты: «December 27–28», «27th of December», «in December»
  [new RegExp(`\\b(?:on\\s+|for\\s+)?${MONTH_EN}\\s*(\\d{1,2})(?:st|nd|rd|th)?\\s*(-|–|to|and|,)\\s*(\\d{1,2})(?:st|nd|rd|th)?\\b(?!\\s*(?:more\\s+)?(?:${OPEN}|${SEAT}|${SPOT})\\b)(?:,?\\s*20\\d\\d)?`, 'gi'),
    (_, m, a, joint, b) => ` на ${a}${/and|,/i.test(joint!) ? ' и ' : '–'}${b} ${MONTHS_OF[monthEn(m!)]} `],
  [new RegExp(`\\b(?:on\\s+|for\\s+)?${MONTH_EN}\\s*(\\d{1,2})(?:st|nd|rd|th)?\\b(?:,?\\s*20\\d\\d)?`, 'gi'), (_, m, d) => ` на ${d} ${MONTHS_OF[monthEn(m!)]} `],
  [new RegExp(`\\b(?:on\\s+|for\\s+)?(?:the\\s+)?(\\d{1,2}(?:\\s*(?:-|–|to|and)\\s*\\d{1,2})?)(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH_EN}`, 'gi'),
    (_, d, m) => ` на ${d!.replace(/\s*(?:-|–|to)\s*/i, '–').replace(/\s+and\s+/i, ' и ')} ${MONTHS_OF[monthEn(m!)]} `],
  [new RegExp(`\\b(?:in|for|throughout)\\s+${MONTH_EN}`, 'gi'), (_, m) => ` в ${MONTHS_IN[monthEn(m!)]} `],
  [/\bday\s+after\s+tomorrow\b/gi, ' послезавтра '], [/\btomorrow\b/gi, ' завтра '], [/\b(?:today|tonight)\b/gi, ' сегодня '],
  [/\b(?:on\s+|for\s+|at\s+|over\s+)?(?:the\s+|this\s+)?weekends?\b/gi, ' на выходные '],
  [new RegExp(`\\b(?:(every|any|each)\\s+|on\\s+|for\\s+|this\\s+)?(${DAYS_EN.join('|')})s?\\b`, 'gi'),
    (_, every, d) => ` ${every ? 'в любую' : 'в'} ${DAYS_ON[DAYS_EN.indexOf(d!.toLowerCase())]} `],
  // «Avoid open spaces until 27.12», «storm wind in open spaces» — предупреждение, какой бы срок ни стоял рядом
  [/\b(avoid|leave|cross(?:ing)?|beware\s+of|(?:away|stay|keep)\s+(?:from|out\s+of|off)|in|into|across|over)\s+((?:(?:the|all|any|these|those|such)\s+)*)open\s+(?:spaces?|places?)\b/gi, '$1 $2 простор '],
  // «Leave open spaces during a thunderstorm», «open spaces in winter are covered in snow» — о местности; «open spaces until 27.12» и точка — обещание мест
  [new RegExp(`(?<!\\b(?:have|has|got|are|is|no|\\d+)\\s+(?:[a-z]+\\s+)?)(?<!\\b${A_FEW}\\s+)\\bopen\\s+(?:spaces?|places?)\\b(?!\\s*${DAY}|\\s+(?:for|on|left|available|remain(?:s|ing)?)\\b|\\s*[:=]\\s*\\d|${PERIOD}${PHRASE_ENDS})`, 'gi'), ' простор '],
  // «Open spaces on the plateau remain dangerous» — предупреждение при любых словах между
  [new RegExp(`\\bopen\\s+(?:spaces?|places?)(?=(?:\\s+(?!(?:and|but|while|when|if|because|so)\\b)[^\\s,;:!?]+){0,8}?\\s+(?:remains?|are|is|stay)\\s+(?:closed|shut|off|dangerous|restricted|unsafe)\\b)`, 'gi'), ' простор '],
  [/\b(?:places?|spots?)\s+left\s+(?:to\s+(?:see|visit|explore)|(?:on|in)\s+(?:our|the|your|this)\s+(?:list|route|map|trip|plan|itinerary))\b|\bslot\s+canyons?\b/gi, ' точка '],
  // «Some places are unavailable due to snow», «these spots are open all year» — точки на карте, пока не назван день
  [new RegExp(`(?<!\\b(?:all|the|more|no|\\d+)\\s+)\\b(?:places?|spots?)\\s+(?:are|is)\\s+(?:(?:not|still|also|currently|now)\\s+)*(?:open|closed|unavailable|full)\\b(?!\\s*${DAY})`, 'gi'), ' точка '],
  [new RegExp(`\\b(?:some|these|those|other|such)\\s+(?:[a-z]+\\s+)?(?:places?|spots?)\\s+(?:are|is)\\s+(?:not\\s+)?(?:available|accessible|open|closed|unavailable|full)\\b(?!\\s*${DAY})`, 'gi'), ' точка '],
  // Кто подтверждает и условие
  [/\b(?:the\s+)?(?:tour\s+)?operators?\s+(?:will|can|must|should|needs?\s+to|has\s+to|have\s+to)\s+(?:be\s+able\s+to\s+)?(?:confirm|check|verify|clarify)\b/gi, ' подтвердит оператор '],
  [/\b(?:(?:to\s+be\s+|is\s+|are\s+|will\s+be\s+)?(?:confirmed|verified)\s+by|(?:confirm|check|clarify|verify)(?:\s+(?:it|this|them|that))?\s+with|ask|contact)\s+(?:the\s+)?(?:tour\s+)?operators?\b/gi, ' подтвердит оператор '],
  [/\b(?:if|whether|unless)\b/gi, ' если '],
  // Мест нет
  [new RegExp(`\\b(?:there\\s+(?:is|are)\\s+)?(?:no|not\\s+any|zero|0)\\s+(?:more\\s+|longer\\s+any\\s+)?(?:${OPEN}\\s+)?(?:${SEAT}\\b(?:\\s+${BE}${OPEN}\\b)?|${SPOT}\\s+${BE}${OPEN}\\b)`, 'gi'), NONE],
  [new RegExp(`\\bno\\s+(?:${OPEN})\\s+${SPOT}\\b|\\bno\\s+availability\\b|\\b(?:sold\\s+out|fully\\s+booked|booked\\s+(?:up|out|solid))\\b`, 'gi'), NONE],
  [new RegExp(`\\b(?:are|is|do|does)(?:\\s+not|n['’]t)\\s+(?:have\\s+)?any\\s+(?:more\\s+)?(?:${OPEN}\\s+)?(?:${SEAT}|${SPOT})\\b(?:\\s+${BE}${OPEN}\\b)?`, 'gi'), NONE],
  [new RegExp(`\\b(?:${SEAT}|${SPOT})\\s+(?:are|is)(?:\\s+(?:not|no\\s+longer)|n['’]t)\\s+(?:any\\s+more\\s+)?${OPEN}\\b`, 'gi'), NONE], // audit-ignore: «any more» — английские слова в правиле, не тип
  [new RegExp(`\\b(?:all\\s+)?(?:${SEAT}|${SPOT})\\s+(?:are\\s+|is\\s+|have\\s+been\\s+)?(?:all\\s+|already\\s+|currently\\s+)*(?:taken|gone|booked|sold|unavailable|full(?!\\s+of\\b))\\b`, 'gi'), NONE],
  [new RegExp(`\\b(?:ran|run|running|are|is|’re|'re)\\s+out\\s+of\\s+(?:${SEAT}|${SPOT})\\b|\\bnone\\s+(?:are\\s+)?(?:left|available|remaining)\\b|\\b(?:tour|trip|group|date|departure|excursion)\\s+is\\s+(?:already\\s+|now\\s+)?(?:full|booked)\\b`, 'gi'), NONE],
  // Сколько мест
  [new RegExp(`\\b(?:${OPEN}\\s+(?:${SEAT}|${SPOT})|${SEAT}(?:\\s+${OPEN})?|${SPOT}\\s+${OPEN})\\s*(?:[:=—–-]|\\bis\\b|\\bare\\b)\\s*${COUNT}(?!\\d|\\.\\d)`, 'gi'), ' свободных мест: $1 '],
  [new RegExp(`\\b${COUNT}\\s+(?:more\\s+)?(?:${OPEN}\\s+(?:${SEAT}|${SPOT})|(?:${SEAT}|${SPOT})\\s+${BE}${OPEN})\\b`, 'gi'), ' $1 свободных мест '],
  [new RegExp(`\\b${COUNT}\\s+${SEAT}\\b`, 'gi'), '$1 seats '],
  // «5 spots for December 27», «Spots: 5»
  [new RegExp(`${NOT_VISITED}\\b${COUNT}\\s+(?:more\\s+)?${SPOT}\\b${DAY_NEXT}(?![^.;,:]*\\b(?:are|is)\\s+(?!${OPEN}))`, 'gi'), ' $1 свободных мест '],
  // «There are 5 spots.», «We have 5 tickets» — и больше ничего: «5 spots to visit», «the route visits just 5 spots» — о карте
  [new RegExp(`(?:\\b(?:there\\s+are|we\\s+(?:still\\s+)?have|have\\s+got)|(?:^|\\b(?:hurry(?:\\s+up)?|yes|sorry|book\\s+now)\\s*[,!:—–-])\\s*(?:only|just|still))\\s+(?:(?:only|just|still|about)\\s+)*${COUNT}\\s+(?:more\\s+)?(?:spots?|tickets?|openings?|spaces)(?=\\s*(?:[.!?,;)"'»”]|$|[:—–-]\\s*(?:book|reserve|hurry|order|call|sign|grab)))`, 'gi'), ' $1 свободных мест '],
  [new RegExp(`\\b${SPOT}\\s*[:=]\\s*${COUNT}(?!\\d|\\.\\d)`, 'gi'), ' свободных мест: $1 '],
  [new RegExp(`\\b${COUNT}\\s+(?:more\\s+)?(?:left|remaining|available)\\b`, 'gi'), ' свободно $1 '],
  // «There's room for 5 more people»
  [/\b(?:room|space)\s+for\s+(\d{1,4})(?:\s+(?:more|people|persons?|guests?))*\b/gi, ' $1 свободных мест '],
  // Места есть
  [new RegExp(`\\b(?:there\\s+(?:is|are)\\s+|(?:has|have|got|with)\\s+)?${MANY}(?:${OPEN}\\s+(?:${SEAT}|${SPOT})|(?:${SEAT}|${SPOT})\\s+${BE}${OPEN})\\b`, 'gi'), SOME],
  [new RegExp(`\\b(?:there\\s+(?:is|are)|(?:has|have|got))\\s+${MANY}(?:${SEAT}|availability|${SPOT}(?=\\b${DAY_NEXT}))\\b`, 'gi'), SOME],
  [/\b(?:(?:seat|tour|date)\s+)?availability\b/gi, ' наличие мест '],
  // Деньги
  [/\b(?:rub|rur)\s*(?=\d)|(?<![\w])₽\s*(?=\d)/gi, ' рублей '],
  [/ рублей (\d{1,3}(?:\s\d{3})+(?!\d)|\d+)/g, ' $1 ₽ '], [/(?<!\d\s?)\b(?:usd|dollars?)\s*(?=\d)/gi, ' $$ '], [/(?<!\d\s?)\b(?:eur|euros?)\s*(?=\d)/gi, ' € '], [/(?<!\d\s?)\b(?:cny|rmb|yuan)\s*(?=\d)/gi, ' ¥ '],
  [/(?<!\d\s?)([$€¥])\s*(\d{1,3}(?:\s\d{3})+(?!\d)|\d+)/g, ' $2 $1 '],
  [/(\d)\s*(?:roubles?|rubles?|rub|rur)\b/gi, '$1 ₽ '], [/(\d)\s*k\b/gi, '$1 тысяч '], [/\b(?:million|mln)\b/gi, ' млн '], [/\bthousand\b/gi, ' тысяч '], [/\b(?:roubles?|rubles?|rub)\b/gi, ' рублей '],
  [/\b(?:(?:starting|starts?)\s+(?:at|from)|from)\s+(?=\d)(?!\d{1,2}(?:[.:]\d{2}(?!\d)|\s*(?:[ap]\.?m\b|o['’]clock)))/gi, ' от '], [/(\d(?:\s*(?:₽|тысяч))?)\s+to\s+(?=\d)/gi, '$1 до '],
  [/\b(?:about|around|approximately)\s+(?=\d)/gi, ' около '],
  [/\b(?:prices?|costs?|fees?|rates?)\s+(?:is|are|will\s+be)?\s*(?:lower|cheaper)\b|\bcheaper\b(?!\s+way)/gi, ' цена ниже '],
  [/\b(?:prices?|fees?(?=[^.;]{0,30}\d)|(?:the|total)\s+cost)\b(?:\s+(?:is|are|will\s+be)\b)?/gi, ' цена '],
  // «the tour cost is about 8000» — «cost» здесь существительное: «цена», а не «стоит» (ревью безопасности 24.12)
  [/\bcosts?\s+(?:is|are|was|were|will\s+be|would\s+be|comes?\s+to|came\s+to)\b/gi, ' цена '], [/\b(?:costs?|priced\s+at)\b/gi, ' стоит '],
  [/(?:\/|\bper\s+|\ba\s+|\beach\s+)(?:person|pax|adult|guest)\b|\b(?:each|pp|p\.p\.)(?=\W|$)/gi, ' за человека '], [/(?:\/|\bper\s+)group\b/gi, ' за группу '],
  [/\bfor\s+(?:a\s+)?(?=(?:children|kids|child|adults?)\b)/gi, ' для '], [/\b(?:children|kids|child)\b/gi, ' детям '], [/\badults?\b/gi, ' взрослым '],
  [/(\d)\s*(?:metres?|meters?|m)\b/gi, '$1 метров '], [/(\d)\s*(?:km|kilomet(?:re|er)s?)\b/gi, '$1 км '], [/(\d)[\s-]*(?:years?|yrs?)\b/gi, '$1 лет '],
  [/(\d)[\s-]*days?\b/gi, '$1 дней '], [/(\d)[\s-]*(?:hours?|hrs?|h)\b/gi, '$1 часов '], [/(\d)\s*(?:people|persons?|guests?|tourists?|pax)\b/gi, '$1 человек '],
  // Дорога
  [/\b(road|highway|pass|trail|route)\s+(?:is|are)\s+(?:(?:now|currently|still|fully|again)\s+)*(open|closed)\b/gi,
    (_, what, state) => ` ${/pass/i.test(what!) ? 'перевал' : /trail|route/i.test(what!) ? 'маршрут' : 'дорога'} ${/open/i.test(state!) ? 'открыт' : 'закрыт'}${/road|highway/i.test(what!) ? 'а' : ''} `],
];

const SEAT_ZH = '(?:名额|空位|余位|座位|位子|席位|空席)';
/** Эти слова — только о свободных местах; 座位 — и о креслах автобуса. */
const FREE_ZH = '(?:名额|空位|余位|空席)';
const NUM_ZH = `(\\d{1,4}|[${DIGITS_ZH}两]{1,3})`;
/** «十二» — 12, «两» — 2, «九千五百» — 9500, «两万» — 20000; «九千五» — тоже 9500, а «一千零五» — 1005. */
const numberZh = (word: string): string => {
  if (/\d/.test(word)) return word;
  let total = 0; let part = 0; let digit = 0; let last = 10;
  for (const c of word) {
    const unit = c === '十' ? 10 : c === '百' ? 100 : c === '千' ? 1000 : c === '万' ? 10_000 : 0;
    if (unit === 0) { digit = c === '两' ? 2 : DIGITS_ZH.indexOf(c); if (digit === 0) last = 10; continue; }
    if (unit < 10_000) part += (digit || 1) * unit; else { total = (part + digit || 1) * unit; part = 0; }
    digit = 0; last = unit;
  }
  return String(total + part + digit * last / 10);
};

/** «一万五» — «1.5万», «九千» — «9000», «二十万» — «20万»: дальше такую сумму читают те же правила, что и число цифрами. «九千一位» — 9000 за человека, а не 9100; «二十多万» — «с лишним» внутри числа не мешает его прочесть. */
const MAGNITUDE_ZH_RE = /(?<![\d零一二两三四五六七八九十百千万])[一二两三四五六七八九十][零一二两三四五六七八九十百]*[多余]?[千万](?:(?!一个?[人位团])[零一二两三四五六七八九十百千万])*/g;
const arabicZh = (sum: string): string => { const n = Number(numberZh(sum.replace(/[多余]/, ''))); return n >= 10_000 && n % 1000 === 0 ? `${n / 10_000}万` : String(n); };

/** Счётное слово и то, что им считают: «只海鸟», «位客人». Без этого «1.5万只含交通» и «1.5万位置靠窗» — цена. */
const COUNTED_BY: Readonly<Record<string, string>> = {
  名位: '客游居访外学旅朋', 只头条尾: '海鸟熊鱼鲑鹿狐鹰鲸狼羊狗野候棕红', 年: '前来的历', 天: '前的', 次: '地喷飞航', 步: '路', 米: '高深长的',
  家: '店酒旅餐公', 户: '居农牧人', 间: '房客木', 种: '植动鸟鱼野', 座: '火山房帐木岛湖', 辆: '车汽', 个: '帐湖火景理游小月星地岛',
  张: '票门船机车', 份: '套午晚早',
};
/** «20万人», «1万多公里», «10万到20万只海鸟» — после числа названо, что считают. */
const COUNTED_RE = new RegExp(`^\\s*(?:[到至–-]\\s*\\d+(?:\\.\\d+)?\\s*万?\\s*)?[多余]?\\s*(?:人(?![均民数工])|[名位](?![额于置])[\\u4e00-\\u9fff]{0,4}(?:游客|旅客|客人|居民|朋友)|[吨岁棵]|块(?:石|砖|垃圾|冰|岩|木|瓦)|游客|居民|公里|千米|平[方米]|公顷|小时|${
  Object.entries(COUNTED_BY).map(([by, what]) => `[${by}](?:\\s*(?:$|[^\\u4e00-\\u9fff\\s])|左右|以[上下]|[${what}])`).join('|')})`);
/** «人口约30万», «每年20万» — считают не деньги. */
const COUNTING_RE = /每年|年均|人口|人数|人次|面积|接待|(?:游客|访客|居民)(?:数量?|总数|量)?(?:约|达|超|近|有|为|共)/;
const MONEY_SIGN_RE = /价|(?<!免)费|钱|预算|人均|每[人位]|币|[卢盧]布|元(?!旦)|美金|[定押订]金|[₽$€¥]/;
/**
 * После числа названо, за что платят: «每年1.5万的团», «每年1.5万含午餐», «年均1.5万起» — цена, хотя рядом «每年»
 * (ревью безопасности 24.12). «每年20万的游客», «每年20万的增长» — счёт. Слова, которыми продолжают и счёт
 * («就», «可以», «每年», «/年»), ценой число не делают: правдивое «人口约30万每年略有增长» уходило бы оговоркой.
 * «每年1.5万到2万的团», «每年1.5万以内的团» — между числом и тем, за что платят, верхняя граница или «не больше».
 * «每年1.5万/团», «每年1.5万每车», «每年1.5万/晚» — платят за группу, машину, ночь; «/年» и «每年» остаются счётом.
 */
const PRICE_TAIL_RE = /^\s*(?:[到至–-]\s*\d+(?:\.\d+)?\s*万?\s*)?(?:左右|上下|以[上下内]|封顶)?\s*(?:的(?![\u4e00-\u9fff]{0,4}?(?:游客|旅客|客人|访客|居民|朋友|人(?![均民数工])|客流|流量|规模|数量|增[长幅加]|接待量|访问量|水平))|不?[含包]|[起整]|每个?[人位团组队车船晚趟]|每一[人位]|\/\s*[人位团组队车船晚天趟]|一个?[人位团]|优惠|打折)/;
/**
 * «门票每年1.5万», «每年门票1.5万», «年均套餐1.5万» — перед числом названо, за что платят в год, с какой бы стороны
 * от «每年» оно ни стояло (замечание бота 24.12). «门票每年销量20万», «每年售出门票20万», «旅行团每年接待约20万» —
 * названо, что считают: проданное, гостей.
 */
const PAID_ITEM_RE = /票|套餐|团|行程|线路|路线|项目/;
const SOLD_COUNT_RE = /售|卖|销|量|数|接待|人次|游客|访客|旅客|客流|居民|人口|发放|回收|搬|增[长幅加]|吸引|迎来|来访|参观/;
const pricedPerYear = (head: string): boolean => PAID_ITEM_RE.test(head) && !SOLD_COUNT_RE.test(head);
const PRICE_IS_RE = /(?:价格?|(?<!免)费用?|钱|预算|人均)(?:[是为约从：:]|大约|\s)*$/;
/** В предложении говорят о цене — до правил перевода и после них. */
const PRICE_TALK_RE = /价格|价钱|售价|票价|团费|(?<!免)费用|预算|人均/;
/** Перед числом названо, что им мерят: «海拔1200起步的徒步», «海拔从1200起», «路线长度约1200的行程» — высота и длина, а не цена «от» (замечание бота 24.12). */
const MEASURED_ZH_RE = /(?:海拔|高度|落差|全长|全程|总长|长度|距离|里程|路程)(?:[\s:：]*(?![价费钱])[\u4e00-\u9fff]){0,4}[\s:：]*$/;
/**
 * После суммы цифрами названо, за что платят: «的团», «的套餐», «起», «含午餐», «全包». «2741的高度», «起飞» — нет.
 * «8000的远道而来的客人参加了行程» — счёт гостей: слово о гостях стоит между «的» и туром, как бы далеко от числа (замечание бота 24.12).
 */
const PAID_TAIL_ZH = '\\s*(?:左右|上下|以[上下内])?\\s*(?:的(?:(?!游客|旅客|客人|访客|居民|朋友)[\\u4e00-\\u9fff]){0,12}?(?:团|套餐|行程|线路|路线|项目|门票|票价)|起(?![来飞床点身程初源])|不含|含[\\u4e00-\\u9fff]|包[含括餐车]|全包)';
/** Число с 万 — цена, пока рядом не сказано, что считают другое: пропущенная цена хуже лишней оговорки. */
const sumInWan = (...m: string[]): string => {
  const [whole, before, n, after] = m;
  const said = m[m.length - 1]!; const at = Number(m[m.length - 2]);
  const money = after ?? before;
  const head = clauseBefore(said, at);
  const tail = /^[^，。,；;！？!?]*/.exec(said.slice(at + whole!.length, at + whole!.length + 40))![0];
  if (!money && !PRICE_IS_RE.test(head)) {
    if (COUNTED_RE.test(tail) || (COUNTING_RE.test(head) && !MONEY_SIGN_RE.test(head + tail) && !PRICE_TAIL_RE.test(tail) && !pricedPerYear(head))) return whole!;
  }
  return ` ${Math.round(Number(n) * 10_000)} ${!money && UNKNOWN_MONEY_RE.test(tail) ? '£' : signZh(money)} `;
};

const CHINESE: readonly Rule[] = [
  ...NUMERIC_DATES,
  [/(\d),(?=\d{3}(?!\d))/g, '$1 '],
  [/(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]?\s*(-|–|—|至|到|和|、)\s*(\d{1,2})\s*[日号]/g, (_, m, a, joint, b) => ` на ${a}${/[和、]/.test(joint!) ? ' и ' : '–'}${b} ${MONTHS_OF[Number(m) - 1] ?? ''} `],
  [/(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]?/g, (_, m, d) => ` на ${d} ${MONTHS_OF[Number(m) - 1] ?? ''} `],
  [/(\d{1,2})\s*月(?:份)?/g, (_, m) => ` в ${MONTHS_IN[Number(m) - 1] ?? ''} `],
  [/后天/g, ' послезавтра '], [/明天/g, ' завтра '], [/今天/g, ' сегодня '], [/周末/g, ' на выходные '],
  [/(每个?)?(?:周|星期|礼拜)([一二三四五六日天])/g, (_, every, d) => ` ${every ? 'в любую' : 'в'} ${DAYS_ON[DAYS_ZH.indexOf(d === '天' ? '日' : d!)]} `],
  // «一万五的团», «九千每人», «每年1.5万到两万的团» — числительное с разрядом читается так же, как число цифрами (ревью безопасности 24.12)
  [MAGNITUDE_ZH_RE, (sum) => arabicZh(sum)],
  // «九千多», «二十多万» — «с лишним»: сумму читаем без этого слова
  [new RegExp(`([\\d零一二两三四五六七八九十百千万])\\s*[多余]\\s*(?=[万千]|${MONEY_ZH}|${SUM_ENDS_ZH})`, 'g'), '$1'],
  // «8千卢布», «价格8千5», «8千5百», «1.5千», «8k», «8百» — цифра с разрядом читается так же, как число цифрами (проба 24.12: такая сумма
  // не читалась вовсе, и неверная цена проходила). «8千克», «8千瓦», «3千卡» — килограммы, киловатты и килокалории
  [/(\d+(?:\.\d+)?)\s*(?:千(?![克瓦卡])|k(?![a-z]))(?:(\d)百?(?![\d.]))?/gi, (_, n, hundreds) => `${Math.round(Number(n) * 1000) + Number(hundreds ?? 0) * 100} `],
  [/(\d)百/g, (_, n) => `${n}00 `],
  // После дней недели: «星期六五千元» — суббота и 5000. «价格百分百», «价格一样» — не сумма
  [new RegExp(`${SUM_ZH}(?=\\s*${MONEY_ZH})|(?<=${PRICE_ZH}(?:[是为约：:]|大约|\\s)*)${SUM_ZH}${SUM_ENDS_ZH}`, 'g'), (sum) => numberZh(sum)],
  // «价格九千就可以», «团费每位九千很划算» — в словах о цене числительное с разрядом читается суммой, чем бы ни продолжалось
  [new RegExp(SUM_ZH, 'g'), (...m) => (/^[一二两三四五六七八九十][十百千万]/.test(m[0]!) && PRICE_ZH_RE.test(clauseBefore(m[m.length - 1]!, Number(m[m.length - 2]))) ? numberZh(m[0]!) : m[0]!)],
  [/(?:由|需|须|请|向|以|与)?(?:当地)?运营商[^，。,；;]{0,4}(?:确认|核实|答复|咨询)(?:为准)?/g, ' подтвердит оператор '], [/如果|若|是否/g, ' если '],
  [new RegExp(`(?:没有|暂无|已无|无|没)(?:任何|剩余|可用|空余|更多|多余|的)*${SEAT_ZH}(?:了)?|${SEAT_ZH}(?:都)?(?:已经?|全部)*(?:被)?(?:没有了?|没了|不足|不够|满|售罄|售完|用完|订满|约满|订完|抢光)(?:了)?|满员|已满|售罄|订满|约满`, 'g'), NONE],
  [new RegExp(`${SEAT_ZH}(?:数量?)?\\s*(?:还剩|剩余|仅剩|只剩|还有|剩)\\s*[:：]?\\s*${NUM_ZH}|${FREE_ZH}(?:数量?)?\\s*(?:有|为)?\\s*[:：]?\\s*${NUM_ZH}`, 'g'), (_, a, b) => ` свободных мест: ${numberZh(a ?? b!)} `],
  [new RegExp(`(?:还剩|还有|仅剩|只剩|剩余|尚有|剩)\\s*${NUM_ZH}\\s*(?:个|位)?\\s*的?\\s*${SEAT_ZH}|${NUM_ZH}\\s*(?:个|位)?\\s*(?:(?:空余|剩余|可用|可预订|空)的?\\s*${SEAT_ZH}|${FREE_ZH})`, 'g'), (_, a, b) => ` ${numberZh(a ?? b!)} свободных мест `],
  [new RegExp(`${NUM_ZH}\\s*(?:个|位)?\\s*${SEAT_ZH}`, 'g'), (_, n) => ` ${numberZh(n!)} seats `],
  [new RegExp(`${SEAT_ZH}(?:数量?)?\\s*(?:有|为)?\\s*[:：]?\\s*${NUM_ZH}`, 'g'), (_, n) => ` ${numberZh(n!)} seats `],
  [new RegExp(`(?:还剩|仅剩|只剩|剩余|剩下|剩)\\s*${NUM_ZH}\\s*(?:个|位|席)`, 'g'), (_, n) => ` свободно ${numberZh(n!)} `],
  [new RegExp(`(?:还有|尚有|仍有|有)(?:一些|几个|少量|充足|足够|空余|剩余|可用|的)*${SEAT_ZH}|${SEAT_ZH}(?:很|还)?(?:充足|足够|充裕|可预订|很多)`, 'g'), SOME],
  [new RegExp(SEAT_ZH, 'g'), ' наличие мест '],
  // «共300单元», «可得3万金币» — счёт вещей, а не сумма: число дальше не читается. «价格15000金币» — после слова о цене остаётся суммой
  [new RegExp(`\\d+\\s*万?\\s*${NOT_MONEY_ZH}`, 'g'),
    (...m) => (PRICE_IS_RE.test(clauseBefore(m[m.length - 1]!, Number(m[m.length - 2]))) ? m[0]! : ' несколько штук ')],
  [new RegExp(`(?:(?<![\\d万]\\s*)(${CURRENCY_ZH}|${ISO_MONEY}|${MONEY_MARK})\\s*)?(?<!\\d)(\\d+(?:\\.\\d+)?)\\s*万(?:\\s*(${MONEY_MARK}|${ISO_MONEY}|${MONEY_AFTER_ZH}|${NAMED_MONEY_ZH}))?`, 'gi'), sumInWan],
  // «英镑15000», «USD 15000», «$15000» — валюта перед суммой цифрами
  [new RegExp(`(?<![\\d万]\\s*)(${CURRENCY_ZH}|${ISO_MONEY}|${MONEY_MARK})\\s*(\\d{1,3}(?:[ ,]\\d{3})+|\\d+)(?![\\d.]|\\s*(?:万|${MONEY_MARK}|${MONEY_AFTER_ZH}))`, 'gi'), (_, money, n) => ` ${n} ${signZh(money)} `],
  [new RegExp(`(\\d)\\s*(${MONEY_AFTER_ZH}|${ISO_MONEY})`, 'gi'), (_, d, money) => `${d} ${signZh(money)} `],
  // «15000加拿大元», «15000以色列谢克尔» — страна перед названием валюты или слово, которое кончается знаком денег: не рубли
  [new RegExp(`(\\d+)\\s*(${NAMED_MONEY_ZH})`, 'g'), (_, n, money) => `${n} ${signZh(money)} `],
  // «价格15000塔卡», «价格只有15000基普», «价格方面，15000塔卡», «15000塔卡的价格» — в предложении говорят о цене, а за суммой
  // незнакомое название: не рубли. Где стоит слово о цене, не важно: иначе чужая валюта сошла бы за рубли (замечание бота 24.12).
  [new RegExp(`(?<![\\d.])(\\d{3,}|\\d{1,3}(?:[ ,]\\d{3})+)(?=\\s*[多余]?\\s*(?!${NOT_CURRENCY_ZH})${NAME_SIGN_ZH})`, 'g'),
    (...m) => {
      const said = m[m.length - 1]!; const at = Number(m[m.length - 2]);
      const tail = said.slice(at + m[0]!.length, at + m[0]!.length + 12);
      return PRICE_TALK_RE.test(said) && !COUNTED_RE.test(tail) && !MEASURED_ZH_RE.test(clauseBefore(said, at)) ? `${m[0]} £ ` : m[0]!;
    }],
  // «9000的团», «9000起», «9000含午餐» — цена без слова о цене и без валюты: названо, за что платят (ревью безопасности 24.12)
  [new RegExp(`(?<![\\d.,])(?!20[1-9]\\d(?!\\d))(\\d{3,}|\\d{1,3}(?:[ ,]\\d{3})+)(?=${PAID_TAIL_ZH})`, 'g'),
    (...m) => (MEASURED_ZH_RE.test(clauseBefore(m[m.length - 1]!, Number(m[m.length - 2]))) ? m[0]! : `${m[0]} ₽ `)],
  [/(?:价格|费用|售价|票价|团费|价钱)(?:是|为)?/g, ' цена '], [/(?:大约|大概|约)(?=\s*\d)/g, ' около '], [/每个?[人位]|每一[人位]|\/\s*[人位]|一个?人|(?<=\d\s*)一位/g, ' за человека '], [/每个?团|\/\s*团/g, ' за группу '], [/儿童|孩子|小孩/g, ' детям '], [/成人|大人/g, ' взрослым '],
  [/(\d)\s*(?:公里|千米)/g, '$1 км '], [/(\d)\s*米/g, '$1 метров '], [/(\d)\s*岁/g, '$1 лет '], [/(\d)\s*天/g, '$1 дней '], [/(\d)\s*(?:个)?小时/g, '$1 часов '], [/(\d)\s*(?:人|位)/g, '$1 человек '],
  // «票价上涨后每年仍有200000游客» — счёт гостей, а не сумма за словом о цене
  [/(\d)\s*名?(?:游客|旅客|访客|客人|居民)/g, '$1 человек '],
  [/(道路|公路|垭口|山口|路线)[^，。,；;]{0,4}?(开放|通行|通车|关闭|封闭)/g,
    (_, what, state) => ` ${/口/.test(what!) ? 'перевал' : what === '路线' ? 'маршрут' : 'дорога'} ${/关|封/.test(state!) ? 'закрыт' : 'открыт'}${/路$/.test(what!) ? 'а' : ''} `],
  [/：/g, ':'], [/，|、/g, ', '], [/。/g, '. '],
];

/** Есть ли в предложении слова о местах, цене или дороге на этом языке. */
const SPEAKS: ReadonlyArray<readonly [ClaimLang, RegExp, readonly Rule[]]> = [
  // Коды и знаки валют есть и в русском, и в английском ответе: по-китайски сказано, только если в предложении есть иероглиф
  ['zh', new RegExp(`^(?=[^]*[\\u4e00-\\u9fff])[^]*?(?:${SEAT_ZH}|满员|已满|售罄|订满|约满|剩|${MAGNITUDE_ZH_RE.source}|\\d{3}${PAID_TAIL_ZH}|\\d{3}\\s*(?:每个?[人位团]|每一[人位]|\\/\\s*[人位团]|一个?[人位])|${CURRENCY_ZH}|(?:${ISO_MONEY}|${MONEY_MARK})\\s*\\d|\\d\\s*(?:${ISO_MONEY}|${MONEY_MARK})|[卢盧]布|\\d\\s*(?:元|万)|[一二两三四五六七八九十百千万]\\s*多?(?:元|${CURRENCY_ZH})|[十百千万]\\s*多?块(?:钱|${SUM_ENDS_ZH})|价格|费用|售价|票价|团费|价钱|美元|欧元|人民币|\\d\\s*${MONEY_AFTER_ZH}|\\d\\s*${NAMED_MONEY_ZH}|\\d\\s*[千百]|(?:路|口|路线)[^，。]{0,4}(?:开放|通行|通车|关闭|封闭))`, 'i'), CHINESE],
  ['en', new RegExp(`\\b(?:${SEAT}|${SPOT}\\s+(?:${BE}|(?:are|is)(?:\\s+not|n['’]t|\\s+no\\s+longer)\\s+)${OPEN}|${OPEN}\\s+${SPOT}|${SPOT}\\s+(?:are\\s+)?(?:all\\s+)?(?:taken|gone|sold|unavailable)|none\\s+(?:are\\s+)?(?:left|available|remaining)|(?:tour|trip|group|date|departure|excursion)\\s+is\\s+(?:already\\s+|now\\s+)?full|${SPOT}|sold\\s+out|(?:fully\\s+)?booked|availability|\\d+\\s+(?:more\\s+)?(?:left|remaining|available)|usd|eur|cny|rmb|dollars?|euros?|yuan|prices?|priced|costs?|fees?|rates?|cheaper|r(?:o)?ubles?|rub|rur|per\\s+(?:person|adult|group))\\b|\\d\\s*(?:rub|roubles?|rubles?)\\b|\\b(?:room|space)\\s+for\\s+\\d|(?<!\\d\\s?)[₽$€¥]\\s*\\d|\\b(?:road|highway|pass|trail|route)\\s+(?:is|are)\\s`, 'i'), ENGLISH],
];

/** Традиционное письмо — те же слова: «一萬盧布», «價格», «名額» (ревью безопасности 24.12). Знак на знак, длина та же. */
const TRADITIONAL = '萬万與与兩两個个箇个為为爲为買买於于亞亚億亿僅仅從从們们價价優优會会餘余兒儿圓元剋克蘭兰關关茲兹內内農农凈净淨净準准幾几齣出劃划則则動动韆千昇升陞升賣卖盧卢卽即厤历曆历歷历參参蔘参發发髮发隻只檯台臺台颱台號号喫吃閤合衕同後后嚮向曏向噸吨員员'
  + '週周諮咨噴喷迴回團团糰团圖图場场塊块堅坚埡垭處处復复複复夠够頭头學学實实傢家對对將将爾尔層层嵗岁歲岁島岛巖岩幣币佈布帳帐蓆席並并併并牀床開开張张噹当當当態态總总戶户纔才摺折搶抢報报據据數数無无時时暫暂機机條条來来査查棟栋覈核歐欧沒没遊游滿满'
  + '點点狀状翫玩磚砖確确禮礼離离種种積积稅税紅红約约級级納纳綫线線线組组經经給给羅罗羣群囌苏甦苏蘇苏營营觀观規规訂订認认讓让訪访証证證证詢询該该請请謝谢貴贵費费車车載载較较輛辆達达過过運运還还這这進进裏里裡里錢钱銖铢銷销鎊镑長长門门閉闭問问間间'
  + '隊队階阶麪面麫面麵面韓韩頁页頂顶頃顷項项須须鬚须預预顆颗額额飛飞魚鱼鮭鲑鯨鲸鳥鸟鷹鹰'
  + '兌兑唸念單单戲戏換换撾挝紀纪衹只銀银銅铜匯汇國国彙汇東东枱台滙汇灣湾華华顛颠麗丽';
const SIMPLE_OF: ReadonlyMap<string, string> = new Map(Array.from({ length: [...TRADITIONAL].length / 2 }, (_, i) => [[...TRADITIONAL][i * 2]!, [...TRADITIONAL][i * 2 + 1]!]));
const TRADITIONAL_RE = new RegExp(`[${[...SIMPLE_OF.keys()].join('')}]`, 'g');

/** Адрес ссылки — не речь: «?from=5000» цены не называет. */
const ADDRESS_RE = /\]\([^)\s]*\)|<\/?a(?:\s[^<>]*)?>|https?:\/\/[^\s)\]]+|(?<![\w/])\/[\w/.-]*\?[^\s)\]"'<>]+/g;

/** Предложение, в котором слова о местах, цене и дороге стали русскими; их нет — `null`. */
export function claimInRussian(sentence: string): RussianClaim | null {
  const said = sentence.replace(ADDRESS_RE, ' ').replace(TRADITIONAL_RE, (sign) => SIMPLE_OF.get(sign)!);
  // «价格9000卢布, 5 seats left» — два языка в одном предложении: нужны оба словаря.
  const found = SPEAKS.filter(([, speaks]) => speaks.test(said));
  if (found.length === 0) return null;
  const lang = found[0]![0];
  let text = said;
  for (const [re, to] of found.flatMap(([, , rules]) => rules)) text = typeof to === 'string' ? text.replace(re, to) : text.replace(re, to);
  // «The bus has 17 seats» — вместимость, «5 seats on 27 December» — места в туре.
  text = text.replace(/(\d{1,4}) seats /g, (whole, n: string, at: number, all: string) => {
    const before = all.slice(Math.max(0, at - 80), at);
    const clause = `${/[^,;:—(]*$/.exec(before)![0]} ${/^[^,;:—)]*/.exec(all.slice(at + whole.length))![0]} `;
    return VEHICLE_RE.test(before) && !DAY_RE.test(clause) && !DAY_RE.test(VEHICLE_RE.exec(before)![0]) ? ` ${n} сидений ` : ` ${n} свободных мест `;
  })
    .replace(/\b(?:seats?|slots?)\b/gi, ' места ')
    // «Seats in December are available»: между словами — дата.
    .replace(/места ([^.;!?]{1,40}?)\s(?:are|is)\s+(?:(?:not|no\s+longer)\s+(?:available|free|left|open)|unavailable|full)\b/gi, 'мест $1 нет ')
    .replace(/(места [^.;!?]{1,40}?)\s(?:are|is)\s+(?:still\s+|also\s+)?(?:available|free|left|open)\b/gi, '$1 есть ');
  const letters = (re: RegExp): number => said.replace(/["«“][^"»”]*["»”]|\[[^\]]*\]|\b(?:usd|eur|cny|rmb|yuan|rub)\b/gi, ' ').match(re)?.length ?? 0;
  const mostlyRussian = letters(/[а-яё]/gi) > letters(/[a-z\u4e00-\u9fff]/gi);
  return { text: text.replace(/\s{2,}/g, ' ').trim(), lang: mostlyRussian ? 'ru' : lang };
}

/** Слова вокруг суммы, которые о ней ничего не меняют: «the tour is only 9 000 ₽». Незнакомое слово остаётся, и сумма ценой тура не признаётся. */
const FILLER_RE = /\b(?:the|an?|this|our|it|tour|trip|excursion|is|are|of|only|just|about|around|approximately)\b|这个|该|团队游|行程|只需|约/gi;
export const priceWords = (text: string, title: string): string => text.replace(title, ' ').replace(/["«“»”]/g, ' ').replace(FILLER_RE, ' ');

export interface Unbacked { price: boolean; seats: boolean; road: boolean }
const NAMES: Readonly<Record<ClaimLang, Readonly<Record<keyof Unbacked, string>>>> = {
  ru: { price: 'цену', seats: 'наличие мест', road: 'статус маршрута' },
  en: { price: 'price', seats: 'seat availability', road: 'route status' },
  zh: { price: '价格', seats: '余位', road: '路线状态' },
};
const JOINT: Readonly<Record<ClaimLang, string>> = { ru: ' и ', en: ' and ', zh: '和' };
/** Строка «есть ли места, подтвердит оператор» на языке ответа. */
export const SEATS_NOTE: Readonly<Record<ClaimLang, string>> = {
  ru: 'Есть ли свободные места, подтвердит оператор.', en: 'The operator will confirm whether seats are available.', zh: '是否有余位，请以运营商确认为准。',
};
/** Начало предложения, которое остаётся: знак списка и название тура со ссылкой. */
const LEAD_RE = /^(\s*(?:[-•*]\s+|\d{1,2}[.)]\s+)?)(\[[^\]\n]*\]\([^)\s]*\)|<a\s[^<>]*>[^<\n]*<\/a>|"[^"\n]*"|«[^»\n]*»|“[^”\n]*”)?/;

/** Неподтверждённое предложение: название остаётся, а о цене и местах сказано честно. */
export function honestForeignLine(sentence: string, lang: ClaimLang, bad: Unbacked, harmless: (name: string) => boolean): string {
  // «"5 seats left" — book now»: в кавычках стоит само обещание — его не оставляем.
  const [whole, mark = '', name = ''] = LEAD_RE.exec(sentence)!;
  const lead = (name === '' || harmless(name.replace(ADDRESS_RE, ' ')) ? whole : mark).trimEnd();
  const names = (['price', 'seats', 'road'] as const).filter((k) => bad[k]).map((k) => NAMES[lang][k]).join(JOINT[lang]);
  const line = lang === 'ru' ? `${names} не подтверждаю, данных нет — уточнит оператор.`
    : lang === 'en' ? `${names} not confirmed by our data, the operator will confirm.` : `${names}暂无数据证实，请以运营商确认为准。`;
  const named = /[\])"»”>]$/.test(lead);
  return named ? `${lead} — ${line}` : `${lead}${lead ? ' ' : ''}${line.charAt(0).toUpperCase()}${line.slice(1)}`;
}
