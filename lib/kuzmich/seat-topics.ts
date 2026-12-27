/**
 * Перечень возможностей — не обещание мест (#4720, журнал A2A 27.12).
 *
 * «Agents can check tours, free seats and volcano status» и «Спросите про туры,
 * свободные места и погоду» говорят, о чём Кузьмича можно спросить. Проверка
 * мест читала «free seats» как «есть свободные места», меняла всё предложение
 * на «Seat availability not confirmed…», и на вопрос «кто тебя сделал» агент
 * получал ответ не по теме.
 *
 * Правило — список разрешённого, а не запрещённого: слово о местах снимается с
 * проверки, только когда оно стоит в перечне вплотную к другой теме («туры»,
 * «погода», «safety»), а перечень зависит от глагола «спросить», «проверить», «ask about».
 * Число, день, слово «есть», второе «свободно», название или один тур в
 * предложении оставляют его под проверкой целиком. Не узнали — судим как раньше.
 *
 * Чистый модуль. Сторож: tests/unit/seat-topics.test.ts.
 */

const L = '(?<![а-яё])';
const R = '(?![а-яё])';

/** Другая тема перечня — во множественном числе или неисчисляемая: «тур» и «tour» темой не считаются. */
const TOPIC_RU = `${L}(?:тур(?:ы|ов|ам|ами|ах)|маршрут(?:ы|ов|ам|ами|ах)|мест(?:а|ах)\\s+Камчатки|дат(?:ы|ам|ами|ах)|цен(?:ы|ам|ами|ах)|погод(?:а|у|ы|е|ой)|безопасност(?:ь|и|ью)|предупреждени(?:я|й|ям|ях)|вулкан(?:ы|ов|ам|ах)|дорог(?:и|ам|ах)|жиль(?:ё|е|я|ю)|трансфер(?:ы|ов|ам|ах)|статус(?:ы|ов)?\\s+вулканов|обстановк(?:а|у|и|е))${R}`;
const TOPIC_EN = '\\b(?:tours|trips|excursions|routes|places|dates|prices|weather|forecasts?|safety|alerts|warnings|volcano(?:es)?|roads?|transfers|lodging|accommodation|hotels|operators)\\b';
const TOPIC_ZH = '(?:旅游线路|旅游路线|线路|路线|旅游团|行程|日期|价格|天气|安全|预警|火山|道路|住宿|接送|运营商)';

const SEAT_RU = `${L}(?:свободн(?:ые|ых|ым|ыми)\\s+мест(?:а|ах|ам|ами)?|наличи(?:е|я|и|ю|ем)\\s+(?:свободных\\s+)?мест)${R}`;
const SEAT_EN = '\\b(?:(?:free|available|open)\\s+(?:seats|spots|slots|places)|(?:(?:seat|tour|date|live)\\s+){0,2}availability|seats)\\b';
const SEAT_ZH = '(?:空位|余位|名额|座位)(?:情况|信息)?';

const SEP_RU = '\\s*(?:,\\s*(?:(?:и|или|а\\s+также)\\s+)?|\\s(?:и|или)\\s+)(?:о|об|про|на)?\\s*';
const SEP_EN = '\\s*(?:,\\s*(?:(?:and|or)\\s+)?|\\s(?:and|or)\\s+)(?:about\\s+)?';
const SEP_ZH = '\\s*(?:[、，,]\\s*(?:和|及|以及|或)?|和|及|以及|或)\\s*';

interface Words { seat: string; topic: string; sep: string; end: string; ask: string; bars: RegExp; neutral: string; adj: string; more: string; tail: string }

const RU: Words = {
  seat: SEAT_RU, topic: TOPIC_RU, sep: SEP_RU, end: '(?=\\s*(?:[,.;!?)]|$|(?:и|или)\\s))', adj: '',
  ask: `${L}(?:спроси(?:те|ть)?|спрашива(?:й|йте|ть|ют|ет)|узна(?:й|йте|ть|ют|ет)|провер(?:ить|ять|яют|яет)|посмотреть|смотреть|смотрят|увидеть|видеть|(?<=чтобы\\s+[а-яё-]{1,20}\\s+)видели|искать|ищут|ищет|найти|показыва(?:ю|ет|ть)|рассказыва(?:ю|ет|ть)|расскажу|подскаж(?:у|ет))${R}\\s+(?:(?:у\\s+)?(?:меня|нас|мне|вам|Кузьмича)\\s+)?(?:(?:про|о|об)\\s+)?(?:(?:[а-яё-]+\\s+){0,2}${TOPIC_RU}${SEP_RU}){0,6}`,
  bars: new RegExp(`${L}(?:есть|име(?:ю|е)тся|остал|остаётся|остается|ещ[её]|пока|сейчас|уже|сегодня|завтра|послезавтра|свободн|открыт|много|мало|нет|успе|брониру|заброниру|тур(?:е|а|у|ом)?${R}|январ|феврал|март|апрел|ма[йяе]${R}|июн|июл|август|сентябр|октябр|ноябр|декабр|понедельник|вторник|сред[ауы]${R}|четверг|пятниц|суббот|воскресен|выходн|недел|дв(?:а|е|ух|умя)${R}|тр(?:и|[её]х)${R}|четыр|пят(?:ь|и)${R}|нескольк|подтвержд|гарантир|готов|наш[ёе]?л|проверил|в\\s+порядке|успева|точно|на\\s+месте|хвата|доступн)`, 'i'),
  neutral: 'темы', more: '(?:\\s+(?:вулканов|дорог|маршрутов|МЧС|Камчатки))?', tail: '(?:\\s+(?:на|по)\\s+Камчатк[еи])?',
};
const EN: Words = {
  seat: SEAT_EN, topic: TOPIC_EN, sep: SEP_EN, end: '(?=\\s*(?:[,.;!?)]|$|(?:and|or)\\s))', adj: '(?:(?:live|current|local)\\s+)?',
  ask: `\\b(?:ask(?:ing)?|check(?:ing)?|look(?:ing)?\\s+up|find|search|query|browse|compare|learn|(?<=\\b(?:agents|assistants|people|travell?ers)\\s+(?:can\\s+)?)see)\\s+(?:(?:me|us|Kuzmich|Vedar)\\s+)?(?:(?:about|for)\\s+)?(?:(?:[a-z-]+\\s+){0,2}${TOPIC_EN}${SEP_EN}){0,6}(?:(?:live|current|local)\\s+)?`,
  bars: /\b(?:there|have|has|had|got|gets|still|left|remain\w*|now|currently|today|tonight|tomorrow|hurry|book|reserve|free|available|open|no|not|any|many|few|several|plenty|some|tour|trip|excursion|(?:mon|tues|wednes|thurs|fri|satur|sun)day|week(?:end)?|jan(?:uary)?|feb(?:ruary)?|march|april|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|one|two|three|four|five|six|seven|eight|nine|ten|a\s+couple|confirmed|guaranteed|ready|found|checked|waiting|enough)\b/i,
  neutral: 'topics', more: '(?:\\s+(?:status|alerts|warnings|closures|updates|info))?', tail: '(?:\\s+(?:without\\s+scraping|in\\s+(?:Kamchatka|real\\s+time)|on\\s+vedarai\\.ru))?',
};
const ZH: Words = {
  seat: SEAT_ZH, topic: TOPIC_ZH, sep: SEP_ZH, end: '(?=\\s*(?:[、，,。；;！!？?）)]|$|和|及|以及|或|等))', adj: '',
  ask: `(?:查询|查看|询问|了解|咨询|问我|提供)(?:关于)?(?:${TOPIC_ZH}${SEP_ZH}){0,6}`,
  bars: /[有剩还只仅零一二两三四五六七八九十]|今天|明天|后天|现在|目前|月|号|周|星期|预订|报名|空位多/,
  neutral: '信息', more: '(?:状态|情况|信息)?', tail: '等?',
};

/** Название сведения, а не само сведение. */
const MILD_RE = /^(?:(?:seat|tour|date|live)\s+){0,2}availability$|^наличи[а-яё]+\s+мест$/i;
/** Число в предложении — уже утверждение; «A2A» и «MCP2» числом не считаются. */
const NUMBER_RE = /(?<![a-zа-яё\d])\d/i;
/** Название в кавычках — речь о туре, а не о возможностях. */
const QUOTED_RE = /["«»“”„]/;

function neutralized(sentence: string, w: Words): string {
  const listed = new RegExp(
    `(${w.topic}${w.sep}${w.adj})${w.seat}${w.end}|(^|[\\s:：（(—–-])${w.seat}(?=${w.sep}${w.adj}${w.topic})`, 'gi');
  // «Seat availability», «наличие мест» сами по себе ничего не обещают; «free seats», «свободные места» — только рядом со словом «спросить».
  let promising = false;
  let after = -1;
  const said = sentence.replace(listed, (found: string, before: string | undefined, lead: string | undefined, at: number) => {
    const kept = before ?? lead ?? '';
    if (after < 0) after = at + kept.length + w.neutral.length;
    if (!MILD_RE.test(found.slice(kept.length))) promising = true;
    return `${kept}${w.neutral}`;
  });
  if (said === sentence || w.bars.test(said)) return sentence;
  // После слова о местах до конца предложения — только темы. Любое другое слово может говорить уже о самих местах:
  // «tours, free seats and dates are ready», «… look limited», «… await you» (ревью PR #4734).
  const only = new RegExp(`^(?:${w.sep}${w.adj}(?:${w.neutral}|${w.topic})${w.more}){0,8}${w.tail}\\s*[.!?。！？)）]*\\s*$`, 'i');
  if (!only.test(said.slice(after))) return sentence;
  return !promising || new RegExp(`${w.ask}${w.neutral}`, 'i').test(said) ? said : sentence;
}

/**
 * Предложение, в котором слова о местах из перечня возможностей заменены
 * нейтральным словом; ничего не заменилось — то же предложение. Наружу такой
 * текст не идёт: им только проверяется, осталось ли в предложении обещание.
 */
export function withoutSeatTopics(sentence: string): string {
  if (NUMBER_RE.test(sentence) || QUOTED_RE.test(sentence)) return sentence;
  return neutralized(neutralized(neutralized(sentence, RU), EN), ZH);
}

/** «The operator confirms seats.», «名额由运营商确认» — модель сама сказала, кто подтверждает места. Только правило целиком: хвост или «Yes» делают из него ответ о местах. */
export function foreignSeatsLeftToOperator(sentence: string): boolean {
  if (NUMBER_RE.test(sentence)) return false;
  if (/\byes\b|(?<![а-яё])да(?![а-яё])|是的/i.test(sentence)) return false;
  return /\boperators?\s+(?:will\s+)?confirms?\s+(?:the\s+)?(?:seats|availability|seat\s+availability)\s*[.!)]*\s*$/i.test(sentence)
    || /(?:名额|空位|座位)[^。，,]{0,6}由[^。，,]{0,6}运营商确认|运营商[^。，,]{0,4}确认(?:名额|空位|座位)/.test(sentence);
}
