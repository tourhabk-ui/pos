/**
 * Fail-closed для цены, наличия мест и статуса маршрута в ответе Кузьмича.
 *
 * Эти факты допустимы только если в ЭТОМ ходе инструмент вернул данные,
 * в которых то же утверждение есть. Контекст промпта (каталог, сводка) сюда
 * не считается: задача — не повторять цифру из подсказки, а опереться на
 * результат своего инструмента. Нет журнала инструментов или инструмент
 * не принёс данных — «не смог проверить», утверждение заменяется.
 */

import type { ToolRun } from '@/lib/agents/eval/grounding';
import { claimInRussian, honestForeignLine, ISO_MONEY, priceWords, SEATS_NOTE, type ClaimLang, type RussianClaim } from '@/lib/kuzmich/foreign-claims';
import { offerScope, sentencePieces, type OfferTour, type SumCheck } from '@/lib/kuzmich/offer-scope';
import { seatClaims, seatHint, unbackedSeats } from '@/lib/kuzmich/seat-claims';
import { sumAtStart, tourPriceBacks } from '@/lib/kuzmich/tour-price';

export const OFFER_HONEST_LINE = 'не подтверждаю, данных нет — уточнит оператор';

/**
 * Честный отказ подтверждать. Снимает проверку только с того, о чём он сам:
 * «цена — уточнит оператор» — с цены словами, но не с суммы, мест и дороги рядом
 * (ревью безопасности 23.12: «есть места, дату уточнит оператор» проходило).
 */
const ALREADY_HONEST =
  /не подтверждаю|подтвердит оператор|подтверждает оператор|уточнит оператор|заявку подтверждает человек|цены? нет в данных|мест не подтвержда/i;

/**
 * Валюта после суммы. «Баксов», «фунтов», «тугриков», «pounds», «bucks», «GBP» — тоже деньги, и не рубли: без них сумма
 * читалась числом без валюты и подтверждалась рублёвой ценой из вывода.
 */
const SAYS_WEIGHT = '(?<![a-zа-яё])(?:вес(?:[аеу]|ом|ит|ят|ил[аио]?)?(?![а-яё])|улов|груз|багаж|тяж[её]л|weigh|luggage|baggage)';
/** Слово о цене началом слова. «Центр», «не стоит брать», «feet» — не о цене. */
const COST_WORD = 'цен(?!т)|стоимост|(?<!не\\s)стоит|(?<!не\\s)стоят';
/** «Плата», «платить», «платят», «оплата», «доплата», «заплатят», «оплачивается». «Плато», «платформа», «платина» — не об оплате. */
const PAY_WORD = '(?:до|о|предо|за|у|вы|пере)пла[тч]|плат(?:[аыуея]|ой|и(?!н)|ёж|н)';
/** Английское слово об оплате — целиком: «rated», «payload», «farewell» — не о цене (замечание бота 24.12). */
const FEE_WORD = '(?:fees?|fares?|rates?|(?:pre)?pa(?:y(?:s|ing|ments?|able)?|id))(?![a-z])';
const SAYS_PRICE = `(?<![a-zа-яё])(?:${COST_WORD}|${PAY_WORD}|за\\s+(?:человека|группу|взрослого|реб[её]нка)|с\\s+человека|${FEE_WORD})`;
// «от 5 лет», «от 7 дней», «от 2 человек» — не цена (тест 21.11): без
// инструмента такое предложение затиралось целиком. Фунты читает правило валюты: они либо деньги, либо вес.
const NOT_MONEY_AFTER = '(?![\\d\\s\\u00a0]*(?:(?:до|[–—-])[\\d\\s\\u00a0]+)?(?:лет|год|дн|день|недел|час|мин|сек|ч(?![а-яё])|км|килом|м(?![а-яё])|метр|шаг|кг|литр|градус|г(?![а-яё])|чел|человек|турист|гост|участник|мест|°|%|раз|ночей|ноч|сут'
  + '|фунт|pounds?(?![a-z])))';
const RUBLE_NAME = '₽|руб(?:л[а-яё]*)?|(?<=\\d{3}[\\s\\u00a0]?)р';
const FOREIGN_NAME = 'евро|долл(?:ар[а-яё]*|\\.)?|бакс[а-яё]*|у\\.\\s?е\\.?|юан[а-яё]*|тенге|[ий]ен[а-яё]?|тугрик[а-яё]*|франк[а-яё]*|рупи[а-яё]|динар[а-яё]*'
  + '|лари|шекел[а-яё]*|манат[а-яё]*|риал[а-яё]*|форинт[а-яё]*|грив(?:н[а-яё]*|ен)|дирхам[а-яё]*|злот[а-яё]*|донг[а-яё]*|лир[аы]?|крон[аы]?|бат(?:а|ов)?|песо|yuan|cny|rmb|usd|dollars?|eur|euros?|(?:gbp|jpy|krw|kzt|bucks?|yen|quid)(?![a-z])';
const MONEY_NAME = `${RUBLE_NAME}|${FOREIGN_NAME}|£|₩|₸|¥|\\$|€`;
const IN_SENTENCE = '[^.!?\\n]*';
/** Фраза — до запятой: «цена тура 9 000 ₽, багаж до 40 фунтов» — о цене говорит другая фраза. */
const IN_PHRASE = '[^.!?\\n,;]*';
/**
 * Другая сумма в предложении — число со знаком или названием валюты. Число без валюты цену не называет: им бывает высота,
 * номер тура, телефон, счёт мест (замечание бота 24.12: «оплата на месте, багаж 90 фунтов, код тура 1234» проходило).
 */
const OTHER_SUM = `\\d\\s*(?:тыс[а-яё.]*\\s*)?(?:${MONEY_NAME})`;
/**
 * Фунт — и деньги, и вес. Весом он считается, когда перед ним в предложении прямо назван вес, улов, груз или багаж, в его
 * фразе нет слова о цене, а цена, о которой говорят в другой фразе, названа своей суммой с валютой: «рюкзак весит 40 фунтов»,
 * «цена тура 9 000 ₽, багаж до 40 фунтов» (замечание бота 24.12: верная цена рядом с весом багажа затиралась). Иначе это валюта:
 * «багаж: цена 90 фунтов», «доплата за багаж 90 фунтов», «luggage: 90 pounds, fees included» — пропущенная цена хуже лишней
 * оговорки. Слова «рыба», «рюкзак», «fishing» весом фунт не делают: «fishing tour — 9000 pounds» — цена.
 */
const POUND_WORD = '(?:фунт[а-яё]*|pounds?(?![a-z]))';
const WEIGHED = `(?<=${SAYS_WEIGHT}${IN_SENTENCE})(?<!${SAYS_PRICE}${IN_PHRASE})(?!${IN_PHRASE}${SAYS_PRICE})`
  + `(?:(?<!${SAYS_PRICE}${IN_SENTENCE})(?!${IN_SENTENCE}${SAYS_PRICE})|(?<=${OTHER_SUM}${IN_SENTENCE})|(?=${IN_SENTENCE}${OTHER_SUM}))`;
// Слово сверяется первым: условия о весе и цене читают всё предложение, и считать их на каждой позиции текста дорого.
const POUNDS = `(?=${POUND_WORD})(?!${WEIGHED})${POUND_WORD}`;
const CURRENCY = `(?:${MONEY_NAME}|${POUNDS})(?![а-яё])`;
const PRICE_RE = new RegExp(`(\\d(?:[\\s\\u00a0]?\\d){0,8}(?:[.,]\\d+)?)\\s*${CURRENCY}`, 'gi');
const TO = '\\s*(?:до(?![а-яё])|[–—-])\\s*';
const UP_TO_999 = '\\d{1,3}(?:[.,]\\d)?';
/** «15 тысяч», «от 10 до 15 тысяч». */
const IN_THOUSANDS = `(?:${UP_TO_999}${TO})?${UP_TO_999}\\s*тыс(?:яч[а-яё]*|\\.)?(?![а-яё])`;
/**
 * Сумма, которой не узнаёт PRICE_RE: «цена 9000», «от 9 000», «15 тысяч рублей».
 * Без знака рубля — от трёх знаков, иначе это дата или счёт дней («цена 27 декабря», «стоимость 3 дня»).
 */
const ONE_BARE = '(?:\\d{1,3}(?:[\\s\\u00a0]\\d{3})+|\\d{3,})(?!\\d)';
/** «9 000», «от 9 000 до 15 000». */
const BARE_SUM = `${ONE_BARE}(?:${TO}(?:${UP_TO_999}\\s*тыс(?:яч[а-яё]*|\\.)?(?![а-яё])|${ONE_BARE}))?`;
/** «Для детей 3 000», «трансфер — 2 500»: о деньгах говорит слово, если после числа ничего не названо. */
const PAYS = '(?:дет(?:и|ям|ей|ский)|реб[её]н(?:ок|ка|ку)|взросл(?:ый|ые|ым|ых|ому)|школьник(?:и|ам|ов)|пенсионер(?:ы|ам|ов)|трансфер|доплата|предоплата|депозит|билет|аренда)';
const PER = '(?:(?:за|с|на)\\s+(?:чел(?:овека|\\.|(?![а-яё]))|группу|персону|взрослого|реб[её]нка|двоих|троих|тур|день|сутки|ночь|машину)|в\\s+(?:день|сутки))(?![а-яё])';
const SUM_ALONE = '(?!-[а-яё])(?=\\s*(?:$|[^\\s\\dа-яё]|(?:за|с|на|и|а|или|но)(?![а-яё])))';
const PLAIN_PRICE_RE = new RegExp(
  `(?<![а-яё])(?:цена|стоимость|стоит|стоят|от)\\s*[:—–-]?\\s*(?:(?:от|около|примерно)\\s+)?`
  + `(?:${IN_THOUSANDS}${NOT_MONEY_AFTER}(?:\\s*${CURRENCY})?|${BARE_SUM}${NOT_MONEY_AFTER}(?![\\d\\s\\u00a0]*${CURRENCY}))`
  + `|(?<![\\d.,])(?:${IN_THOUSANDS}\\s*${CURRENCY}|(?:${IN_THOUSANDS}|(?<!\\d[\\s\\u00a0])${BARE_SUM})\\s*${PER})`
  + `|(?<![\\d.,])(?:${IN_THOUSANDS}|(?<!\\d[\\s\\u00a0])${BARE_SUM})\\s*(?:[—–-]\\s*)?(?:(?:для|за|с)\\s+(?:дет|реб[её]н|взросл|школьник|пенсионер)|(?:детям|взрослым|школьникам|пенсионерам)(?![а-яё]))`
  + `|(?<=(?<![а-яё])${PAYS}\\s*[:—–-]?\\s*)(?:${IN_THOUSANDS}|${BARE_SUM}(?![\\d\\s\\u00a0]*${CURRENCY}))${SUM_ALONE}`, 'gi');
const PRICE_VERB_RE = new RegExp(`(?<![а-яё])(цена(?![а-яё])|(?:стоит|стоят)\\s+\\d${NOT_MONEY_AFTER}|от\\s+\\d${NOT_MONEY_AFTER})`, 'i');

/** «2 млн ₽», «девять тысяч рублей», «15к», «15k», «15 т.р.»: сумма названа, а числа проверка не прочла. */
const MONEY_WORDS_RE = new RegExp(`(?<![а-яё])(?:млн|миллион[а-яё]*|млрд|миллиард[а-яё]*|(?<!\\d\\s*)(?:тысяч[аиу]?|сто|двести|триста|четыреста|[а-яё]+сот|сотен))\\.?\\s*${CURRENCY}|\\d(?:[кk](?![a-z])|\\s*(?:т\\.?\\s?р|тыр))(?![а-яё])`, 'i');
/** Слово о цене в любом падеже и числе: «цена», «ценой», «по ценам», «диапазон цен», «стоимостью». */
const PRICE_NOUN = 'цен(?:[аыуе]|ой|ою|ам|ами|ах)?|стоимост(?:ь|и|ью)';
/**
 * «Цена — пять тысяч», «тур ценой пять тысяч», «стоит 90»; «цена в евро не указана» — не сумма. Сумму короче трёх знаков
 * («цена 80», «цена 80加拿大元», «цена тура 80 сомов», ревью безопасности 24.12) читают свои правила ниже.
 */
const PRICED_RE = new RegExp(`(?<![а-яё])(?:${PRICE_NOUN}|стоит|стоят)(?![а-яё]).*(?:(?<![а-яё])(?:тысяч[а-яё]*|млн|миллион[а-яё]*|млрд|миллиард[а-яё]*)${NOT_MONEY_AFTER}|(?<!(?<![а-яё])в\\s)(?<![а-яё])(?:рублей|евро|доллар|юан))|(?<![а-яё])(?:стоит|стоят)\\s+\\d${NOT_MONEY_AFTER}`, 'i');
/**
 * Что считают числом короче трёх знаков: день месяца, срок, людей, билеты. Слово целиком и из известных: «цена 80 минимум»,
 * «цена 80 местных», «цена 80 сомов» — не счёт (ревью безопасности 24.12: любое русское слово после числа снимало с него
 * подозрение, и валюта вне списка проходила). Незнакомое слово даёт лишнюю оговорку, а не пропущенную цену.
 */
const MONTH_OF = ['январ', 'феврал', 'март', 'апрел', 'ма', 'июн', 'июл', 'август', 'сентябр', 'октябр', 'ноябр', 'декабр'];
const COUNTED_WORDS = ['лет', 'год(?:а|ов)?', 'дн(?:я|ей)', 'день', 'недел[иьюе]', 'час(?:а|ов)?', 'минут[аы]?', 'сут(?:ки|ок)', 'ноч(?:ь|и|ей)', 'км', 'кг', 'чел', 'человека?', 'гост(?:я|ей)',
  'туристов', 'участник(?:а|ов)', 'взросл(?:ых|ого)', 'детей', 'реб[её]нка', 'персон[ыу]?', 'мест[ао]?', 'билет(?:а|ов)?', 'тур(?:а|ов)', 'экскурси[ийю]', 'раза?', 'утра', 'вечера', 'сезон(?:а|ов)?'];
/** «2 дополнительных дня», «3 взрослых билета» — прилагательное перед известным словом. */
const COUNTED = `(?:[а-яё]+[ыи]х\\s+)?(?:(?:${MONTH_OF.join('|')})[ая]|${COUNTED_WORDS.join('|')})(?![а-яё])`;
/** Верхняя граница и следующее число перечня: «5–7 дней», «с 1 по 5 января», «2 и 3 января». */
const NEXT_NUMBER = '(?:\\s?(?:[—–-]|до|по|и|или)\\s?\\d(?:[\\s\\u00a0]?\\d)*)';
/**
 * Число короче трёх знаков, которое нечем объяснить. Объяснено оно датой, временем и долей («27.12», «10:30», «24/7», «50%»),
 * счётом дней и номером пункта («3-дневного», «1)»), известным счётом после него или после перечня («27 декабря», «5–7 дней»,
 * «с 1 по 5 января»), а с валютой и словом «тыс.» его читает правило суммы. «15к», «15 т.р.», «2 млн» — сумма словами: её
 * проверка не читает и без этого правила.
 */
const SHORT_NUMBER = `\\d{1,2}(?![.,/:]\\d|[\\s\\u00a0]?\\d)(?![-‑][а-яёa-z]|\\))(?!\\s*${CURRENCY})(?!${NEXT_NUMBER}*\\s*(?:%|тыс|${COUNTED}))`;
/** «Около», «до», «не более», «всего» — между словом о цене и суммой. */
const ABOUT_SUM = '(?:(?:где-то|примерно|приблизительно|ориентировочно|около|порядка|всего|только|лишь|максимум|минимум|не\\s+(?:более|больше|менее|меньше|дороже|дешевле)|до|от|~|≈'
  + '|roughly|approx(?:imately|\\.)?|circa|about|around|just|only)\\s*){0,3}';
/** «Стоит 80», «стоит около 80», «стоит в сомах не более 80» — глагол о цене: сумма стоит сразу за ним. «Стоит взять 2 термоса» — совет. */
const COSTS = `(?:стоит|стоят)\\s+(?:в\\s+(?:[а-яё]+[ыи]х\\s+)?[a-zа-яё]+\\s+)?${ABOUT_SUM}(?=\\d)`;
/**
 * «В цену 80 входит обед», «в цену: 80», «в стоимость от 80», «цена-80» — сумма короче трёх знаков сразу за словом о цене.
 * Правило о числе в части предложения таких не видит: слово о цене после «в» оно читает составом, а число сразу за дефисом —
 * номером («Ми-8»). Слово о цене — в любом падеже: «в стоимости 80 обед не учтён» (ревью безопасности 24.12: правило знало
 * четыре формы).
 */
const SHORT_PRICE_RE = new RegExp(`(?<![а-яё])(?:${PRICE_NOUN})\\s*[:—–-]?\\s*(?:от\\s+)?${SHORT_NUMBER}`, 'i');
/**
 * Слово о цене, за которым ждут сумму: существительное в любом падеже или глагол с числом. «В цену входят 2 обеда»,
 * «в стоимости тура 3 экскурсии» — о составе.
 */
const PRICE_SUBJECT_RE = new RegExp(`(?<![а-яё])(?:(?<!(?<![а-яё])в\\s+)(?:${PRICE_NOUN})(?![а-яё])|${COSTS})`, 'gi');
/**
 * Число короче трёх знаков где угодно в части предложения: «цена тура 80 сомов», «стоимость экскурсии — 80», «цена тура:80».
 * Не в счёт номер после «ID» и «№», часть большего числа, даты, времени и телефона и число вплотную к слову.
 */
const STRAY_SHORT_RE = new RegExp(`(?<![\\d.,/#-]|\\d:|[a-zа-яё]|\\d[\\s\\u00a0]|(?<![a-zа-яё])id\\s*[:#]?\\s*|№\\s*)${SHORT_NUMBER}`, 'gi');
/** О цене сказано, какая она: «цена ниже, чем у…», «цена — выгодная». */
const PRICE_JUDGED_RE = /(?<![а-яё])цена(?![а-яё]),?[^,;(]*(?<![а-яё])(?:ниже|выше|меньше|больше|дешевле|дороже|лучш|выгодн|низк|высок|доступн|приемлем|хорош|минимальн|фиксир|не\s+меня|включ|та\s+же)|(?<![а-яё])(?:низк|выгодн|доступн|дешев|деш[её]в|недорог|дорог|хорош|отличн|лучш|приемлем|высок|минимальн|фиксирован|небольш)[а-яё]*\s+(?:[а-яё]+\s+)?цена(?![а-яё])|(?<![а-яё])(?:стоит|стоят)\s+\d/i;

/** «Дорога открыта или нет» — вопрос, а не утверждение. */
const ROUTE_STATUS_RE =
  /(?<![а-яё])((?:маршрут|перевал|трасса|дорога)[а-яё]*\s+(?:открыт[а-яё]*|закрыт[а-яё]*))(?![а-яё]|\s+(?:[а-яё\d.]+\s+){0,3}(?:ли(?![а-яё])|или\s+нет)|\s+или\s+(?:открыт|закрыт))/i;

function normalizeAmount(raw: string): string {
  // «60000.00» в выводе и «60 000» в ответе — одна сумма (тест 21.11: копейки
  // из базы давали ложное «не подтверждаю» при цене из инструмента).
  return raw.replace(/[\s\u00a0]/g, '').replace(',', '.').replace(/\.0+$/, '');
}

/** Сумма с валютой: «9 000 $» ценой «9 000 ₽» не подтверждается. Рубли — без пометки, как и сумма без знака. */
const CURRENCIES: ReadonlyArray<readonly [string, RegExp]> = [['usd', /\$|usd|dollar|долл|бакс|bucks?|у\.\s?е/i], ['eur', /€|eur|евро/i], ['cny', /¥|yuan|cny|rmb|юан/i],
  ['other', /£|₩|₸|тенге|[ий]ен|фунт|лари(?![а-яё])|шекел|манат|риал|форинт|грив(?:н|ен)|тугрик|франк|рупи|динар|дирхам|злот|донг|лир[аы]?(?![а-яё])|крон[аы]?(?![а-яё])|бат(?:а|ов)?(?![а-яё])|песо|gbp|jpy|krw|kzt|pounds?|yen|quid/i]];
const moneyOf = (raw: string, phrase: string): string => normalizeAmount(raw) + (CURRENCIES.find(([, re]) => re.test(phrase))?.[0] ?? '');

function evidenceFromTools(toolRuns: readonly ToolRun[] | null): string {
  return (toolRuns ?? [])
    .filter((r) => r.producedData && r.output)
    .map((r) => r.output)
    .join('\n');
}

function amountsIn(text: string): string[] {
  const found: string[] = [];
  const re = new RegExp(PRICE_RE.source, PRICE_RE.flags);
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) found.push(moneyOf(m[1]!, m[0]));
  return found;
}

/** Сумма и место фразы, которую она займёт: у диапазона фраза на обе границы одна. */
interface SaidSum { start: number; end: number; at: number; amount: string }

const FIRST_OF_RANGE_RE = new RegExp(`^(${UP_TO_999})(?=${TO}${UP_TO_999}\\s*тыс)`, 'i');
const TO_RE = new RegExp(`^${TO}`, 'i');

/** «5 000–9 000 ₽», «с 5 000 до 9 000 ₽»: знак рубля стоит только у верхней границы. «Лето 2027 — 9 000 ₽» — не диапазон. */
const RUBLE_RANGE_RE = new RegExp(
  `(?<![а-яё\\d.,])(?:(?:цена|стоимость|стоит|стоят)\\s*[:—–-]?\\s*)?(?:(?:от|с)\\s+)?(?!20[2-9]\\d\\s)(${ONE_BARE})${TO}\\d(?:[\\s\\u00a0]?\\d){0,8}(?:[.,]\\d+)?\\s*${CURRENCY}`, 'gi');
const lowerSumsIn = (text: string): SaidSum[] =>
  [...text.matchAll(RUBLE_RANGE_RE)].map((m) => ({
    start: m.index, end: m.index + m[0].length, at: m.index + m[0].indexOf(m[1]!), amount: moneyOf(m[1]!, m[0]),
  }));

/** Суммы, у которых нет своего знака рубля: «цена 9000», «от 10 до 15 тысяч» — две, «5 000–9 000 ₽» — нижняя. */
const plainSumsIn = (text: string): SaidSum[] =>
  [...lowerSumsIn(text), ...[...text.matchAll(PLAIN_PRICE_RE)].flatMap((m) => {
    const end = m.index + m[0].length;
    const first = m.index + m[0].search(/\d/);
    const low = FIRST_OF_RANGE_RE.exec(text.slice(first, end));
    const sum = low ? { amount: Math.round(Number(low[1]!.replace(',', '.')) * 1000), length: low[0].length } : sumAtStart(text.slice(first, end));
    if (!sum) return [];
    const joint = TO_RE.exec(text.slice(first + sum.length, end));
    const second = first + sum.length + (joint?.[0].length ?? 0);
    const high = joint ? sumAtStart(text.slice(second, end)) : null;
    return [{ at: first, amount: sum.amount }, ...(high ? [{ at: second, amount: high.amount }] : [])]
      .map(({ at, amount }) => ({ start: m.index, end, at, amount: String(amount) }));
  })];

/**
 * Слово о цене в любом падеже: «цена», «ценой», «по ценам», «стоимостью» (ревью безопасности 24.12). В предложении с
 * таким словом число — сумма, каким бы словом её ни ввели и где бы оно ни стояло.
 * «Стоит» бывает и советом («не стоит идти выше 2000»): за глаголом сумма — только сразу, после слов о приблизительности
 * или после названной валюты («стоит в рублях 9000», «стоит в сомах 15000»).
 */
const PRICE_WORD_RE = new RegExp(`(?<![а-яё])(?:(${PRICE_NOUN})(?![а-яё])|${COSTS})`, 'gi');
/** Число, похожее на сумму: от трёх знаков, не год, не номер, не 112 и не счёт дней, людей и метров. Вплотную к слову — только к «RUB»: «RUB15000». */
const LOOSE_SUM_RE = new RegExp(
  `(?<!(?<!(?<![a-zа-яё\\d])ru(?=b))\\w|[а-яё№#+.,/:]|\\d[\\s\\u00a0])(?!20[2-9]\\d(?!\\d))(?!112(?!\\d))(?:${UP_TO_999}\\s*тыс(?:яч[а-яё]*|\\.)?(?![а-яё])|${ONE_BARE})(?!-[а-яё])${NOT_MONEY_AFTER}`, 'gi');
/** Номер после «ID» и «№» — не сумма: «цена тура ID 1234: 9 000 ₽». Слова «номер» и «код» число со сверки не снимают: «цена номера 8000» — цена. */
const ID_BEFORE_RE = /(?:(?<![a-zа-яё])id|№)\s*[:#]?\s*$/i;
const PAID = `(?:${COST_WORD}|${PAY_WORD}|взнос|обойд[её]тся|${FEE_WORD}|charge)`;
/** Слово между мерой и числом: «высота вулкана составляет почти 2741», «the height of the volcano is 2741», «海拔达2741» (замечание бота 24.12). */
const MEASURE_WORD = `(?:[\\s:—–-]*(?:(?!${PAID})[a-zа-яё]+|(?![价费钱])[\\u4e00-\\u9fff]))`;
/** Перед числом названо, что им мерят: «высота вулкана — 2741», «на вершину 2741», «the summit is at 2741», «海拔2741». */
const MEASURED_BEFORE_RE = new RegExp('(?<![a-zа-яё])(?:высот[а-яё]*|отметк[а-яё]*|вершин[а-яё]*|длин[а-яё]*|протяж[её]нност[а-яё]*|расстояни[а-яё]*|глубин[а-яё]*|перепад[а-яё]*'
  + `|altitude|elevation|height|summit|海拔|高度)${MEASURE_WORD}{0,4}[\\s:—–-]*$`, 'i');
const PAID_WORD_RE = new RegExp(`(?<![a-zа-яё])${PAID}|[价费钱]`, 'gi');
/** Слово об оплате и слово о мере — в одной фразе: между ними нет запятой. */
const ONE_PHRASE_RE = /^[^,;]*$/;
/**
 * Число после слова о мере — не сумма, только когда сошлись два условия. Первое: это число назвал вывод инструментов этого
 * хода («Высота: 2741 м»). Решают данные, а не слова ответа: «цена тура 9 000 ₽, за подъём на вершину платят 8000», «…а подъём
 * на вершину 8000» — вторая цена, каким бы словом её ни ввели, и в выводе такого числа нет (ревью безопасности 24.12).
 * Второе: цена в предложении названа другой суммой: «цена 9 000 ₽, высота вулкана — 2741», «высота вулкана 2741, цена 9000».
 * Суммой считается то, что проверка сама читает суммой и сверяет: год, номер и число людей цену не называют («цена тура на
 * 2026 год за подъём на вершину 8000» — замечание бота 24.12). Слово об оплате в одной фразе с мерой ждёт сумму между ними:
 * «цена 9000, взнос за подъём на вершину 8000» — вторая цена. Пока такой суммы нет, число и есть цена: «цена за восхождение
 * на вершину 8000», «на вершину 8000 — такова цена».
 * `line` — строка ответа, `measure` — где в ней слово о мере, `sums` — где в ней суммы.
 */
const namedBySum = (line: string, measure: number, sums: readonly number[]): boolean => {
  const paid = [...line.slice(0, measure).matchAll(PAID_WORD_RE)].filter((word) => ONE_PHRASE_RE.test(line.slice(word.index, measure))).pop();
  return paid ? sums.some((at) => at > paid.index && at < measure) : sums.length > 0;
};
/**
 * Число в предложении со словом о цене, которого не прочли ни PRICE_RE, ни PLAIN_PRICE_RE: «цена ~8000», «цена тура 8000»,
 * «цена тура, включая трансфер, — 8000», «цена (за человека) 8000», «тур стоимостью 8000», «costs roughly 8000»
 * (ревью безопасности 24.12). Без него предложение со словом «цена» считалось подтверждённым, если в выводе была хоть
 * какая-то сумма. Читается в пределах строки и ячейки таблицы и только в словах ответа: суммы вывода инструментов
 * по-прежнему читает строгое правило.
 */
/** Числа от трёх знаков, которые назвал вывод инструментов. Номер после «ID» и «№» — не в счёт. */
const numbersGiven = (evidence: string): Set<number> => new Set(
  [...evidence.replace(/(?:id|№)\s*[:#]?\s*\d+/gi, ' ').matchAll(/(?<![\wа-яё.,])(?:\d{1,3}(?:[\s\u00a0]\d{3})+|\d{3,})(?![.,]?\d)/gi)]
    .map((m) => Number(m[0].replace(/\D/g, ''))));
function looseSumsIn(text: string, read: readonly SaidSum[], evidence: string): SaidSum[] {
  const priced = [...text.matchAll(new RegExp(PRICE_RE.source, PRICE_RE.flags))];
  const taken = [...read.map((s) => [s.start, s.end] as const), ...priced.map((m) => [m.index, m.index + m[0].length] as const)];
  const sure = [...read.map((s) => s.at), ...priced.map((m) => m.index)];
  const found = new Map<number, SaidSum>();
  const free = (at: number, from: number): boolean => !taken.some(([start, end]) => at >= start && at < end) && !ID_BEFORE_RE.test(text.slice(from, at));
  const put = (at: number): void => {
    const sum = sumAtStart(text.slice(at));
    if (sum) found.set(at, { start: at, end: at + sum.length, at, amount: String(sum.amount) });
  };
  let given: Set<number> | null = null;
  const fromTools = (at: number): boolean => {
    const sum = evidence === '' ? null : sumAtStart(text.slice(at));
    if (!sum) return false;
    given ??= numbersGiven(evidence);
    return given.has(sum.amount);
  };
  for (const word of text.matchAll(PRICE_WORD_RE)) {
    const after = word.index + word[0].length;
    if (!word[1]) {
      for (const m of text.slice(after).matchAll(LOOSE_SUM_RE)) { if (m.index === 0 && free(after, after)) put(after); break; }
      continue;
    }
    const from = Math.max(text.lastIndexOf('\n', word.index), text.lastIndexOf('|', word.index)) + 1;
    const rest = /[|\n]/.exec(text.slice(after));
    const to = rest ? after + rest.index : text.length;
    const line = text.slice(from, to);
    const sums = [...line.matchAll(LOOSE_SUM_RE)].map((m) => m.index).filter((at) => free(from + at, from));
    const measures = new Map(sums.map((at) => [at, MEASURED_BEFORE_RE.exec(line.slice(0, at))?.index ?? -1]));
    // Цену называет сумма со знаком валюты, сумма по строгому правилу или число, перед которым нет слова о мере.
    const named = [...sure.filter((at) => at >= from && at < to).map((at) => at - from), ...sums.filter((at) => measures.get(at)! < 0)];
    for (const at of sums) {
      const measure = measures.get(at)!;
      if (measure < 0 || !fromTools(from + at) || !namedBySum(line, measure, named)) put(from + at);
    }
  }
  return [...found.values()];
}
/**
 * Слово сразу за суммой без знака рубля, после которого она остаётся рублёвой: предлог, союз, глагол («составляет»,
 * «уточняется»), «включая», «взрослым». Любое другое слово — название валюты, которой проверка не знает: «цена 15000 лари»,
 * «15000 белорусских рублей», «15000 US dollars», «15000 baht». Такая сумма не рубли и рублёвой ценой из вывода не
 * подтверждается (ревью безопасности 24.12: список валют был разрешающим, и валюта вне списка читалась рублями).
 * Список — того, что известно и безопасно: незнакомое слово даёт лишнюю оговорку, а не пропущенную цену.
 */
const RUBLES_NEXT_RE = new RegExp('^(?:[а-яё]{3,}(?:тся|лась)|[а-яё]{4,}[аеёияую]т'
  + '|и|а|в|во|с|со|к|у|о|об|на|за|до|от|по|из|не|но|же|ли|бы|то|или|для|при|без|под|про|это[а-яё]*|если|когда|что|чтобы|как|так|уже|ещ[её]|только|лишь|всего|итого|плюс|либо|вместе|сверху'
  + '|дополнительно|отдельно|включ[а-яё]*|кажд[а-яё]*|взросл[а-яё]*|дет(?:и|ям|ей|ск[а-яё]*)|реб[её]н[а-яё]*|школьник[а-яё]*|пенсионер[а-яё]*|студент[а-яё]*|наличн[а-яё]*|уточн[а-яё]*'
  + '|оператор[а-яё]*|подтвер[а-яё]*|тур(?:[аеуы]|ом|ов)?|трансфер[а-яё]*|доплат[а-яё]*|предоплат[а-яё]*|скидк[а-яё]*|выше|ниже|больше|меньше|дороже|дешевле|есть|был[аои]?|будет|сейчас'
  + '|сегодня|завтра|летом|зимой|весной|осенью|вместо|через|после|кроме|хотя|однако|тоже|также|цен[аыу]|стоимость|стоит|стоят|вход[а-яё]*|оплат[а-яё]*|рубл[а-яё]*|руб'
  + '|указан[аоы]?|рассчитан[аоы]?|установлен[аоы]?|назначен[аоы]?|актуальн[а-яё]*|примерно|приблизительно|ориентировочно|окончательн[а-яё]*|минимум|максимум|можно|нужно|надо|там|тут|здесь'
  + '|a|an|at|by|in|of|on|or|to|is|as|if|so|it|we|and|but|for|per|the|with|without|includ[a-z]*|exclud[a-z]*|plus|total|each|only|now|today|adults?|child(?:ren)?|kids?|persons?|people|group|tour'
  + '|trip|which|that|this|when|while|unless|are|was|will|would|can|may|not|you|your|our|here|there|from|until|till|during|before|after|instead|also|too|all|any|both|depending|covers?|appl(?:y|ies)'
  + '|remains?|stays?|rub(?:les?)?|roubles?)$', 'i');
/** Слово сразу за числом — вне известных продолжений: название валюты, которой проверка не знает. */
const unknownNext = (text: string, end: number): boolean => {
  const next = /^\s*\(?\s*([a-zа-яё]+)/i.exec(text.slice(end));
  return next !== null && !RUBLES_NEXT_RE.test(next[1]!);
};
const namedUnknown = (text: string, at: number): boolean => {
  const sum = sumAtStart(text.slice(at));
  return sum !== null && unknownNext(text, at + sum.length);
};

/**
 * Валюта названа перед суммой: «цена AMD 15000», «цена £15000», «цена в долларах — 15000», «the price in dollars is 15000».
 * Такая сумма не рубли и рублёвой ценой из вывода не подтверждается (ревью безопасности 24.12: слово читалось только после
 * суммы). Три заглавные латинские буквы перед числом — код валюты, пока это не рубль и не слово из известных: незнакомое
 * сокращение даёт лишнюю оговорку, а не пропущенную цену.
 */
const SAFE_CODE = 'RUB|VIP|SUP|GPS|ATV|SPA|SOS|MAX|PRO|ECO|SUV|PDF';
/** Между названием валюты и суммой: пробел, двоеточие, тире, «~». */
const GAP = '[\\s:—–~≈-]';
const CODE_BEFORE_RE = new RegExp(`(?<![A-Za-z])(?!${SAFE_CODE})[A-Z]{3}${GAP}*$`);
const SIGN_BEFORE_RE = /\p{Sc}\s*$/u;
/**
 * «Цена AMD15000», «цена usd15000» — код из трёх букв вплотную к числу, в любом регистре: суммой такое число не читается, и
 * сверить его не с чем (ревью безопасности 24.12: строчный код проходил). «RUB15000» читает правило суммы; «тариф MAXI15»,
 * «сектор ABC1» — название, а не код.
 */
const GLUED_CODE_RE = new RegExp(`(?<![A-Za-z])(?!${SAFE_CODE})[A-Za-z]{3}\\d{2}`, 'i');
/** «В иенах», «в рупиях», «в лирах», «в кронах», «в батах», «в валюте», «в крипте»: формы, которых нет среди названий валюты после суммы. */
const FOREIGN_IN = '[ий]енах|рупиях|лирах|кронах|батах|(?:крипто)?валюте|крипте';
/** Код валюты перед суммой в любом регистре: «цена kgs 15000». Заглавные три буквы вне этого списка читает правило кода выше. */
const NAME_BEFORE_RE = new RegExp(`(?<![a-zа-яё])(?:${FOREIGN_NAME}|${POUND_WORD}|${FOREIGN_IN}|(?!rub)${ISO_MONEY})(?:${GAP}+[a-zа-яё]+){0,3}${GAP}*$`, 'i');
/**
 * Валюту называет оборот между словом о цене и суммой: «цена в сомах 15000», «стоимость тура в новых киргизских сомах — 15000»,
 * «цена в kgs 15000», «the price in som is 15000». Рубли — «в рублях» и «в российских рублях»; известные обороты не о деньгах
 * («в пределах», «in total», «in the high season») сумму рублёвой оставляют. Любое другое слово во множественном числе, латиницей
 * после «в» или строчными после «in» — валюта, которой проверка не знает (ревью безопасности 24.12: список валют перед суммой
 * был разрешающим, и «в сомах», «в драмах», «in won» читались рублями). С заглавной после «in» — место или месяц: «in July».
 * Оборот ищется во всём тексте от первого слова о цене до суммы (замечание бота 24.12: искали не дальше двух слов от слова о
 * цене и трёх слов до суммы, и «цена в сомах за весь тур на двоих — 15000» читалось рублями). Чужая валюта, названная хоть
 * раз, решает: «цена в сомах в пределах 15000».
 */
const PRICE_FIRST_RE = /(?<![а-яё])(?:цен[а-яё]*|стоимост[а-яё]*|стоит|стоят)/i;
const IN_NAME_RE = /(?<![a-zа-яё])(?:в\s+((?:[а-яё]+[ыи]х\s+)*)([a-zа-яё]+)|in\s+([a-z]+))/gi;
/** «В евро», «в тенге», «в валюте» — известные названия, которые не кончаются на «-ах». */
const KNOWN_IN_RE = new RegExp(`^(?:${FOREIGN_NAME}|${FOREIGN_IN})$`, 'i');
const NOT_MONEY_IN_RE = /^(?:пределах|рамках|ценах|условиях|случаях|группах|турах|днях)$/i;
const NOT_MONEY_IN_EN_RE = /^(?:total|cash|advance|full|the|a|an|our|this|that|high|low|peak|summer|winter|spring|autumn)$/;
/** «В рублях» и «в российских рублях» — рубли; с любым другим определением («в белорусских», «в новых российских») — нет. */
const OUR_RUBLES_RE = /^(?:(?:российских|русских)\s+)?$/i;
const namedIn = (before: string): boolean => {
  const first = PRICE_FIRST_RE.exec(before);
  return first !== null && [...before.slice(first.index).matchAll(IN_NAME_RE)].some(([, kinds, name, english]) => {
    if (english !== undefined) return english === english.toLowerCase() && !NOT_MONEY_IN_EN_RE.test(english);
    if (/^рублях$/i.test(name!)) return !OUR_RUBLES_RE.test(kinds!);
    return KNOWN_IN_RE.test(name!) || (/(?:[ая]х|[a-z])$/i.test(name!) && !NOT_MONEY_IN_RE.test(name!));
  });
};
const foreignBefore = (text: string, at: number): boolean => {
  const before = text.slice(0, at);
  return CODE_BEFORE_RE.test(before) || SIGN_BEFORE_RE.test(before) || NAME_BEFORE_RE.test(before) || namedIn(before);
};

/**
 * Суммы без знака рубля в словах ответа: по строгому правилу и те, что стоят после слова о цене.
 * `evidence` — вывод инструментов хода: без него число после слова о мере — всегда сумма.
 */
const saidSumsIn = (text: string, evidence = ''): SaidSum[] => {
  const plain = plainSumsIn(text);
  return [...plain, ...looseSumsIn(text, plain, evidence)].map((sum) => (namedUnknown(text, sum.at) || foreignBefore(text, sum.at) ? { ...sum, amount: `${sum.amount}other` } : sum));
};

/** Суммы, которые назвали инструменты. */
const sumsOf = (evidence: string): Set<string> => new Set([
  ...amountsIn(evidence), ...plainSumsIn(evidence).map((s) => s.amount),
]);

/** Сумма, начинающаяся в этом месте предложения, — цена тура, о котором речь? (lib/kuzmich/offer-scope) */
type TourSum = (start: number) => SumCheck;

function priceBacked(sentence: string, evidence: string): boolean {
  // «Цена 9000» без знака рубля сверяется сама, а не тем, что в выводе есть какая-то сумма.
  const claimed = [...amountsIn(sentence), ...saidSumsIn(sentence, evidence).map((s) => s.amount)];
  const have = sumsOf(evidence);
  // «Цена ниже, чем у других» — сравнение: для него в выводе нужны хотя бы две суммы.
  if (claimed.length === 0) return !PRICE_VERB_RE.test(sentence) || have.size > (PRICE_JUDGED_RE.test(sentence) ? 1 : 0);
  return claimed.every((n) => have.has(n));
}

function routeStatusBacked(sentence: string, evidence: string): boolean {
  const claim = sentence.match(ROUTE_STATUS_RE);
  if (!claim) return true;
  if (!evidence) return false;
  const phrase = claim[1].toLowerCase().replace(/\s+/g, ' ');
  const ev = evidence.toLowerCase();
  if (ev.includes(phrase)) return true;
  const closed = /закрыт/.test(phrase);
  const kind = phrase.match(/маршрут|перевал|трасса|дорога/)?.[0];
  if (!kind) return false;
  const status = closed ? /закрыт/ : /открыт/;
  // То же состояние того же типа объекта — достаточно; имя могло быть рядом.
  const window = ev.match(new RegExp(`.{0,40}${kind}.{0,40}`, 'g')) ?? [];
  return window.some((w) => status.test(w));
}

/** Тире между словами: длинное, среднее и дефис с пробелами по сторонам. */
const DASH = '\\s[—–-]\\s';
const DASH_RE = new RegExp(`^${DASH}$`);
/** Границы частей предложения. Тире делит не всегда: своя ли цена справа от него, решает разбор предложения. */
const PART_RE = new RegExp(`,(?!\\d)|[;()|]|\\s(?:и|а|но)\\s|${DASH}`, 'g');
/**
 * Названа сумма, которую сверить не с чем: прочесть её не вышло. «Тур стоит 15 000 ₽, обед стоит 90» — каждая часть отвечает
 * за свою. Число короче трёх знаков без объяснения — сумма в той части, где цена подлежащим: «цена тура 80 сомов»,
 * «стоимость экскурсии — 80, с трансфером 9 000 ₽» (ревью безопасности 24.12: такое предложение подтверждала любая сумма
 * вывода). Условием, а не ценой его делает только сумма с валютой, уже названная между словом о цене и числом, и только
 * пока за числом не стоит незнакомое слово: «цена тура 9 000 ₽ при группе от 4» (замечание бота 24.12: число объясняла любая
 * сумма той же части, и «цена тура 80 сомов или 9 000 ₽» проходило). Число перед словом о цене объясняет сумма с валютой
 * в той же части: «при 4 участниках цена тура 9 000 ₽». «Группа от 4, цену уточнит оператор» — число в другой части.
 * Слово о цене — существительное в любом падеже или глагол с числом, и число судится по ближайшему такому слову перед ним:
 * «тур стоимостью 80 сомов», «тур стоит около 80», «цена тура 9 000 ₽ обед стоит около 80» (ревью безопасности 24.12:
 * правило знало четыре формы слова, а «стоит около 80» не читало ни одно). «80 сомов — цена тура» — одна часть.
 */
const sumUnread = (sentence: string): boolean => {
  if (MONEY_WORDS_RE.test(sentence) || SHORT_PRICE_RE.test(sentence)) return true;
  const priced = (text: string): boolean => PRICED_RE.test(text) || (GLUED_CODE_RE.test(text) && text.search(PRICE_WORD_RE) >= 0);
  const sumless = (text: string): boolean => amountsIn(text).length === 0 && saidSumsIn(text).length === 0;
  // «Цена, как всегда, пять тысяч» — слово о цене и сумма словами в разных частях: судится предложение целиком.
  if (priced(sentence) && sumless(sentence)) return true;
  // Числа ищутся в целом предложении: знак после числа («1)») остаётся при нём и после разбивки на части.
  const stray = [...sentence.matchAll(STRAY_SHORT_RE)].map((m) => ({ at: m.index, named: unknownNext(sentence, m.index + m[0].length) }));
  // Тире делит, когда справа своя цена словами: «… — цена обеда пять тысяч». «80 сомов — цена тура»: число слева и есть эта цена.
  // Свою сумму цифрами справа («… — обед стоит 90») читает правило о ближайшем слове о цене и без разбивки.
  const cuts = [...sentence.matchAll(PART_RE)].filter((cut, i, all) => {
    const right = sentence.slice(cut.index + cut[0].length, all[i + 1]?.index ?? sentence.length);
    return !DASH_RE.test(cut[0]) || priced(right);
  });
  const edges = [0, ...cuts.flatMap((cut) => [cut.index, cut.index + cut[0].length]), sentence.length];
  for (let i = 0; i < edges.length; i += 2) {
    const [from, to] = [edges[i]!, edges[i + 1]!];
    const part = sentence.slice(from, to);
    if (priced(part) && sumless(part)) return true;
    const subjects = [...part.matchAll(PRICE_SUBJECT_RE)].map((word) => from + word.index + word[0].length);
    if (subjects.length === 0) continue;
    const explained = ({ at, named }: { at: number; named: boolean }): boolean => {
      const said = subjects.filter((end) => end <= at).pop();
      return said === undefined ? amountsIn(part).length > 0 : !named && amountsIn(sentence.slice(said, at)).length > 0;
    };
    if (stray.some((number) => number.at >= from && number.at < to && !explained(number))) return true;
  }
  return false;
};

/** Цена словами, без суммы. При честном отказе рядом «цена и даты — уточнит оператор» — о чём он, а «цена ниже» — утверждение. */
const priceInWords = (sentence: string): boolean =>
  amountsIn(sentence).length === 0
  && (saidSumsIn(sentence).length > 0 || (PRICE_VERB_RE.test(sentence) && (!ALREADY_HONEST.test(sentence) || PRICE_JUDGED_RE.test(sentence))));

function sentenceNeedsOffer(sentence: string, evidence = ''): boolean {
  return amountsIn(sentence).length > 0 || sumUnread(sentence) || priceInWords(sentence) || seatClaims(sentence, evidence).length > 0 || ROUTE_STATUS_RE.test(sentence);
}

function sentenceBacked(sentence: string, evidence: string): boolean {
  if (sumUnread(sentence)) return false;
  if ((amountsIn(sentence).length > 0 || priceInWords(sentence)) && !priceBacked(sentence, evidence)) return false;
  if (unbackedSeats(sentence, evidence).length > 0) return false;
  return !ROUTE_STATUS_RE.test(sentence) || routeStatusBacked(sentence, evidence);
}

/** Журнал «своих данных хода»: витрина, собранная этим ходом без модели. */
export function catalogToolRuns(output: string): ToolRun[] {
  const text = output.trim();
  if (!text) return [];
  return [{ name: 'catalog', producedData: true, output: text }];
}

/**
 * Строка на месте неподтверждённой цифры (тест планировщика 21.11). До этого
 * предложение без «сути» после вырезания цены менялось на голую строку
 * OFFER_HONEST_LINE, и она висела первой строкой ответа без контекста: не
 * понять, какую цену не подтверждаем. Теперь строка встаёт на место самой
 * цифры, и рядом остаётся, о чём она: «Горелый — цену не подтверждаю, …».
 */
export const OFFER_PRICE_LINE = `цену ${OFFER_HONEST_LINE}`;
const OFFER_SEATS_LINE = `наличие мест ${OFFER_HONEST_LINE}`;
/** К ответу, где о местах сказано словами, которых проверка не знает: фраза остаётся, а чего мы не знаем — названо. */
export const OFFER_SEATS_NOTE = SEATS_NOTE.ru;
/** «Мест:» на одной строке, число на следующей — одно утверждение. */
const SEATS_LABEL_RE = /((?<![а-яё])(?:мест|свободн[а-яё]*\s+мест[ао]?)\s*:)[ \t]*\n\s*(?=\d{1,5}(?!\d|\)|\.[ \t]*\S))/gi;
/** «Мест: [4](адрес)», «[9 000](адрес) ₽» — число за ссылкой читатель видит, увидит и проверка. «[1](адрес)» в конце фразы — сноска. */
const LINKED = '(\\d[\\d\\s\\u00a0]{0,8}(?:\\s*(?:из|of|/)\\s*\\d{1,4})?|есть|нет|yes|no|available)';
const LINK = `(?:\\[\\s*${LINKED}\\s*\\]\\([^)\\n]*\\)|<a\\s[^<>]*>\\s*${LINKED}\\s*</a>)`;
const LINKED_FACT_RE = new RegExp(
  `(?<=(?:(?<![а-яё])(?:мест[ао]?|свободн[а-яё]*|осталось|цена|стоимость|стоит|от)|\\b(?:seats?|spots?|left|available|price|costs?|from)|名额|座位|空位|价格)\\s*[:：—–-]?\\s*)${LINK}`
  + `|${LINK}(?=\\s*(?:свободн|мест|₽|руб|тыс|[$€¥]|(?:more\\s+)?(?:seats?|spots?|free|available|usd|eur|rub)\\b|个|元|卢布))`, 'gi');
/** Ответ уже говорит, что места подтверждает оператор. О цене, дате или месте сбора — не считается. */
const SEATS_NAMED_RE = new RegExp(
  '(?:наличи|свободн|доступн|количеств|числ)[а-яё]*\\s+мест(?!о(?:й|м))'
  + '|(?<!(?<![а-яё])(?:до|от|у|к|с|из|около|возле|эт[а-яё]+|[а-яё]+(?:ые|ие|ых|их))\\s)(?<![а-яё])места?(?![а-яё])'
  + '(?!,?\\s+(?:(?:для\\s+)?(?:сбор|встреч|посадк|высадк|старт|стоянк|выезд|отправлени|прибыти|начал|ночл|проживани|назначени|проведени|отдых)[а-яё]*|(?:и|или)\\s+(?:врем|час|дат)[а-яё]*|на\\s+(?:карт|маршрут)[а-яё]*|где|куда|откуда)(?![а-яё]))'
  // «Место» в единственном числе — место встречи, пока не сказано, для кого оно или в чём.
  + '|(?<![а-яё])место\\s+(?:за\\s+вами|(?:на|для|в)\\s+(?:вас|\\d|одного|двоих|троих|тур|групп|экскурс|эт|машин|автобус|вертол))', 'i');
const seatsLeftToOperator = (sentence: string): boolean =>
  /оператор/i.test(sentence) && /подтвер|уточн/i.test(sentence) && SEATS_NAMED_RE.test(sentence);
const OFFER_ROUTE_LINE = `Статус маршрута ${OFFER_HONEST_LINE}.`;
const OFFER_PRICE_SENTENCE = `Цену ${OFFER_HONEST_LINE}.`;

/** Единица сразу за суммой. */
const SUM_UNIT = '(?:\\s*(?:\\/\\s*)?(?:за|с|на)?\\s*(?:чел(?:овека|\\.)?|человек|группу|группа|день|сутки|ночь|тур|персону)(?![а-яё]))?(?:\\s*(?:в|за)\\s+(?:день|сутки))?';
const SUM_UNIT_RE = new RegExp(`^(?=\\s*(?:\\/|(?:за|с|на)\\s))${SUM_UNIT}`, 'i');
/** Цена вместе со своими словами: «от», «около», «стоит», единица после. */
const PRICE_PHRASE_RE = new RegExp(
  `(?:(?:стоит|стоят|стоимость|цена|по\\s+цене)[\\s:—–-]*)?(?:(?:от|около|примерно|~|≈)\\s*)?${PRICE_RE.source}`
  + SUM_UNIT, 'gi',
);

/** Нижняя граница диапазона, верхнюю которого заменила строка о цене. */
const LOWER_LEFT_RE = new RegExp(`(?:(?<![а-яё])(?:цена|стоимость|стоит)\\s*[:—–-]?\\s*)?(?:(?<![а-яё])от\\s+)?(?<![\\d.,])\\d[\\d\\s\\u00a0]{0,12}(?:до\\s*|[–—-]\\s*)(?:—\\s*)?${OFFER_PRICE_LINE}`, 'gi');
const NOT_BACKED: SumCheck = { backed: false, own: null };
/** Слова сразу за суммой до знака, союза или названия: единица неверной суммы уходит вместе с ней. */
const AFTER_SUM = /^(?:(?!\s+(?:и|а|или|но|and|or|but)\s)[^,;.!?()|«—–])*/i;

function replaceUnbackedPrices(sentence: string, evidence: string, tourSum: TourSum | null): string {
  const have = sumsOf(evidence);
  // Фраза шире самой суммы: в ней и «от», и единица. Место суммы — внутри неё.
  const phrases = [...sentence.matchAll(PRICE_PHRASE_RE)].map((m): SaidSum => ({
    start: m.index, end: m.index + m[0].length, at: m.index + m[0].indexOf(m[1]!), amount: moneyOf(m[1]!, m[0]),
  }));
  const sums = [...phrases, ...saidSumsIn(sentence, evidence)].sort((a, b) => a.at - b.at).map(({ start, end, at: place, amount }) => {
    const check = tourSum?.(place) ?? NOT_BACKED;
    return { start, end, own: check.own, backed: check.backed || have.has(amount), same: amount === String(check.own?.amount) };
  });
  // Речь об одном туре (другой — в своей части: scope.cuts), и цена его звучит один
  // раз: верная сумма, иначе то же число с лишним словом рядом, иначе сумма сразу за
  // названием, иначе единственная. Прочие суммы — о другом («дети — 7 000 ₽»), а из
  // нескольких неверных какая была ценой тура, неизвестно: первой бывает и цена трансфера.
  const place = sums.find((s) => s.backed) ?? sums.find((s) => s.same) ?? sums.find((s) => s.own?.atName)
    ?? (sums.length === 1 ? sums[0] : undefined);
  let out = '';
  let at = 0;
  for (const sum of sums) {
    if (sum.backed || sum.start < at) continue;
    const words = sum === place ? sum.own?.words : null;
    out += sentence.slice(at, sum.start);
    at = sum.end;
    at += SUM_UNIT_RE.exec(sentence.slice(at))?.[0].length ?? 0;
    if (words) {
      at += AFTER_SUM.exec(sentence.slice(at))![0].trimEnd().length;
      out = out.replace(/(^|\s)(?:за|по|в)\s+$/i, '$1');
    }
    // «Тур стоит 28 000 ₽» → «Тур — цену не подтверждаю…»: после слова — тире.
    out += (/[\p{L}\d»"]\s*$/u.test(out) ? '— ' : '') + (words ?? OFFER_PRICE_LINE);
  }
  return out + sentence.slice(at);
}

function replaceUnbackedSeats(sentence: string, evidence: string): string {
  return unbackedSeats(sentence, evidence).reduceRight(
    (out, c) => out.slice(0, c.start) + OFFER_SEATS_LINE + out.slice(c.end), sentence);
}

/** Колонка мест в шапке: «Мест», «Количество мест», «Свободно», «Seats», «名额». «Места» и «Places» — о карте, «Всего мест» и «Мест в автобусе» — вместимость. */
const SEAT_WORDS_RE = /(?<![а-яё])мест(?![а-яё])|\bseats?\b|名额|空位|余位|座位|席位/i;
const NOT_SEAT_COLUMN_RE = /\d|(?<![а-яё])(?:нет|всего|вместим|автобус|машин|транспорт|вертол|описани|названи|красив|интересн)|\b(?:no|total|capacity|bus|van|vehicle|seater)\b|总|车|^[^剩余空可]*座位数/i;
const SEAT_COLUMN_RE = /^[\s*_]*(?:мест|(?:свободн[а-яё]*|остал[а-яё]*)\s+мест[ао]?|мест\s+(?:осталось|свободно)|свободно|осталось|(?:(?:free|available|open|remaining)\s+)?(?:seats?|slots?)(?:\s+(?:left|available|remaining))?|(?:spots?|places?|tickets?)\s+(?:left|available|remaining)|(?:剩余|空余|可用)?(?:名额|空位|余位|座位|席位))[\s*_]*$/i;
const CELL_TO_OPERATOR: Readonly<Record<ClaimLang, string>> = { ru: 'уточнит оператор', en: 'operator will confirm', zh: '以运营商确认为准' };
const CELL_CLAIMS: Readonly<Record<ClaimLang, readonly [(n: string) => string, string, string]>> = {
  ru: [(n) => `свободно ${n}`, 'есть свободные места', 'мест нет'],
  en: [(n) => `${n} seats left`, 'there are seats available', 'no seats left'],
  zh: [(n) => `剩${n}个名额`, '有名额', '没有名额'],
};
const TABLE_LINE_RE = /^[\s|:—–-]*-[\s|:—–-]*$/;
/** Номер колонки мест. «Есть места» — шапка, только если под ней черта: иначе это уже ответ. «Наличие» — о местах рядом с колонкой туров, а не палаток. */
const seatColumn = (cells: readonly string[], ruled: boolean): number => {
  const ofTours = cells.some((c) => /^[\s*_]*(?:тур|экскурси|выезд|дат[аы]|tours?|dates?)/i.test(c));
  return cells.findIndex((c) => SEAT_COLUMN_RE.test(c) || (SEAT_WORDS_RE.test(c) && !NOT_SEAT_COLUMN_RE.test(c))
    || (ruled && /^[\s*_]*есть\s+мест[ао][\s*_?]*$/i.test(c)) || (ofTours && /^[\s*_]*(?:наличие|доступно(?:сть)?|availability|available)[\s*_]*$/i.test(c)));
};
/** «4», «есть», «no» в колонке мест — обещанием: слово «мест» стоит в шапке, а не в строке. */
function seatCellClaim(cell: string, lang: ClaimLang): string | null {
  const [left, open, none] = CELL_CLAIMS[lang];
  const said = cell.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/<[^<>]*>/g, '').replace(/[*_~≈]/g, '').trim();
  const count = /^\d{1,4}(?![\d.,:/%])/.exec(said);
  if (count) return Number(count[0]) > 0 ? left(count[0]) : none;
  if (/^(?:есть|да|yes|available|有|✓|\+)$/i.test(said)) return open;
  return /^(?:нет|no|none|sold\s+out|无|没有|已满|-)$/i.test(said) ? none : null;
}

/** Числа мест в строках таблицы. `settled` — номера строк-шапок, под которыми подтвердилась каждая ячейка: о местах под ними сказано всё. */
function tableSeats(answer: string, evidence: string): { text: string; removed: string[]; settled: Set<number> } {
  const removed: string[] = [];
  const settled = new Set<number>();
  let head: { row: number; at: number; lang: ClaimLang } | null = null;
  const lines = answer.split('\n').map((line, row, all) => {
    const cells = line.split('|');
    if (cells.length < 2) { head = null; return line; }
    // Черта под строкой — новая шапка: вторая таблица без пустой строки чужую колонку не наследует.
    const ruled = all[row + 1]?.includes('|') === true && TABLE_LINE_RE.test(all[row + 1]!);
    if (!head || ruled) {
      head = null;
      const at = seatColumn(cells, ruled);
      const name = cells[at] ?? '';
      if (at >= 0) head = { row, at, lang: /[а-яё]/i.test(name) ? 'ru' : /[a-z]/i.test(name) ? 'en' : 'zh' };
      if (at >= 0) settled.add(row);
      return line;
    }
    if (/^[\s|:—–-]+$/.test(line)) return line;
    const cell = cells[head.at] ?? '';
    const claim = seatCellClaim(cell, head.lang);
    // День стоит в соседней ячейке: «| 27 декабря | 4 |», «| Dec 27 | 4 |».
    const said = `${cells.filter((_, i) => i !== head!.at).join(' ')} — ${claim}`;
    if (claim && unbackedSeats(claimInRussian(said)?.text ?? said, evidence).length === 0) return line;
    settled.delete(head.row);
    if (!claim) return line;
    removed.push(line);
    cells[head.at] = ` ${CELL_TO_OPERATOR[head.lang]} `;
    return cells.join('|');
  });
  return { text: lines.join('\n'), removed, settled };
}

/** Предложение на английском или китайском судится по своим русским словам, а неподтверждённое меняется целиком. */
function redactForeign(sentence: string, said: RussianClaim, evidence: string, tours: ReadonlyArray<OfferTour | null>): { text: string; removed: boolean } {
  // Цена тура, известная из базы, подтверждает и «9,000 RUB».
  const tour = tours.length === 1 ? tours[0] : null;
  const words = tour ? priceWords(said.text, tour.title) : '';
  const ofTour = [...words.matchAll(/(?<![\d.,])(?:\d{1,3}(?:\s\d{3})+|\d{3,})(?!\d)/g)].filter((m) => tourPriceBacks(tour?.price ?? null, words, m.index, 0, words.length));
  const known = [evidence, ...ofTour.map((m) => `${m[0]} ₽`)].join('\n');
  const price = sumUnread(said.text) || ((amountsIn(said.text).length > 0 || priceInWords(said.text)) && !priceBacked(said.text, known));
  const seats = unbackedSeats(said.text, evidence).length > 0;
  const road = ROUTE_STATUS_RE.test(said.text) && !routeStatusBacked(said.text, evidence);
  return price || seats || road ? { text: honestForeignLine(sentence, said.lang, { price, seats, road }, (lead) => !/\d/.test(lead) && !claimInRussian(lead) && !sentenceNeedsOffer(lead)), removed: true } : { text: sentence, removed: false };
}

/** `tourSum` подтверждает только сумму: мест и дороги цена тура не доказывает. */
function redactSentence(sentence: string, evidence: string, tourSum: TourSum | null, tours: ReadonlyArray<OfferTour | null>): { text: string; removed: boolean } {
  const foreign = claimInRussian(sentence);
  if (foreign) return redactForeign(sentence, foreign, evidence, tours);
  if (!sentenceNeedsOffer(sentence, evidence)) return { text: sentence, removed: false };
  if (sentenceBacked(sentence, evidence)) return { text: sentence, removed: false };

  // Статус маршрута без опоры — предложение целиком: он и есть его суть, а
  // причина рядом («из-за снега») без статуса тоже утверждение. Строка
  // называет, что не подтверждено.
  if (ROUTE_STATUS_RE.test(sentence) && !routeStatusBacked(sentence, evidence)) {
    return { text: OFFER_ROUTE_LINE, removed: true };
  }

  if (sumUnread(sentence)) return { text: OFFER_PRICE_SENTENCE, removed: true };

  let out = sentence;
  if (amountsIn(out).length > 0) out = replaceUnbackedPrices(out, evidence, tourSum);
  out = replaceUnbackedSeats(out, evidence);
  // Цена словами без цифры («цена ниже, чем у…») без опоры — предложение
  // целиком, но со словом «цену»: понятно, что именно не подтверждено.
  // Сверяется каждая сумма без знака рубля, и та, что стоит после слова о цене: «тур стоит 9000, стоимость трансфера 2500» —
  // верная первая сумма вторую не подтверждает.
  const bare = saidSumsIn(sentence);
  const known = bare.length > 0 ? sumsOf(evidence) : null;
  const ofTour = known !== null && bare.every((s) => known.has(s.amount) || tourSum?.(s.at).backed);
  if (priceInWords(sentence) && !ofTour && !priceBacked(out, evidence)) {
    return { text: OFFER_PRICE_SENTENCE, removed: true };
  }
  // Повторы строки подряд («… цену не подтверждаю … цену не подтверждаю») — одна.
  const twice = new RegExp(`(${OFFER_PRICE_LINE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})(?:(?:[\\s,;и–—-]|до)+\\1)+`, 'g');
  // «Цена от 15 000 до — цену не подтверждаю…»: от диапазона без верхней границы не остаётся ничего.
  out = out.replace(LOWER_LEFT_RE, OFFER_PRICE_LINE).replace(twice, '$1');
  // Предложение начиналось с заглавной — и после замены тоже.
  if (/^\p{Lu}/u.test(sentence.trimStart()) && /^\p{Ll}/u.test(out.trimStart())) {
    const lead = out.length - out.trimStart().length;
    out = out.slice(0, lead) + out.charAt(lead).toUpperCase() + out.slice(lead + 1);
  }
  return { text: out, removed: out !== sentence };
}

/**
 * Цену этого тура назвал инструмент: у даты она бывает своя
 * (`base_price_override`), и цена из каталога её не заменяет и не спорит с ней.
 */
function pricedByTool(tour: OfferTour, toolRuns: readonly ToolRun[] | null): boolean {
  const byId = new RegExp(`\\bID${tour.id}\\b`);
  return (toolRuns ?? []).some((run) => {
    const output = run.producedData ? run.output ?? '' : '';
    return (output.includes(tour.title) || byId.test(output)) && sumsOf(output).size > 0;
  });
}

export interface OfferGuardResult {
  text: string;
  removed: string[];
}

/**
 * Цена, места или статус маршрута без опоры в выводе инструментов этого хода
 * заменяются честной строкой на месте самого утверждения. Переводы строк
 * сохраняются: до 21.11 предложения абзаца склеивались пробелом, и список
 * «- пункт.\n- пункт» становился одной строкой «- пункт. - пункт».
 */
export function guardOfferClaims(
  raw: string,
  toolRuns: readonly ToolRun[] | null,
  tours: readonly OfferTour[] | null = null,
): OfferGuardResult {
  const evidence = evidenceFromTools(toolRuns);
  const table = tableSeats(raw.replace(LINKED_FACT_RE, (_, ...said: Array<string | undefined>) => said.slice(0, 4).find((s) => s !== undefined)!).replace(SEATS_LABEL_RE, '$1 '), evidence);
  const answer = table.text;
  // Туры ответа известны — верна и цена из базы того тура, о котором речь,
  // если инструмент о его цене не говорил. Места и дорогу она не подтверждает:
  // их судит только вывод инструментов.
  const scope = tours ? offerScope(answer, tours.map((t) => (pricedByTool(t, toolRuns) ? { ...t, price: null } : t))) : null;
  const removed = [...table.removed];
  const lines = answer.split('\n').map((line, at) => {
    if (!line.trim()) return line;
    let offset = 0;
    return sentencePieces(line).map((piece, i) => {
      const start = offset;
      offset += piece.length;
      if (i % 2 === 1) return piece; // разделитель
      return splitAt(piece, scope ? scope.cuts(at).map((cut) => cut - start) : []).map((part) => {
        const out = redactSentence(part.text, evidence, scope && ((sum) => scope.sumAt(at, start + part.at + sum)), scope?.toursAt(at, start + part.at) ?? []);
        if (out.removed) removed.push(part.text);
        return out.text;
      }).join('');
    }).join('');
  });
  const text = lines.join('\n');
  const sentences = lines.flatMap((line, at) => (table.settled.has(at) ? [] : sentencePieces(line).filter((piece) => piece.trim() !== '')));
  const foreign = sentences.map(claimInRussian);
  const said = sentences.map((s, i) => foreign[i]?.text ?? s);
  const silent = !said.some((s) => seatClaims(s, evidence).length > 0);
  // Не по-русски оборотов известно меньше: слово о местах без понятого утверждения — уже повод для строки.
  // Судим слова модели: наша строка «наличие мест не подтверждаю» об одном дне за «запись открыта» на другой не отвечает.
  const named = answer.split('\n').flatMap(sentencePieces).some((s) => seatsLeftToOperator(claimInRussian(s)?.text ?? s));
  const hint = named ? -1
    : said.findIndex((s, i) => !seatsLeftToOperator(s) && (seatHint(s, evidence, silent) || (foreign[i] && /(?<![а-яё])мест/i.test(s) && seatClaims(s).length === 0)));
  return { text: hint >= 0 ? `${text.trimEnd()}\n\n${SEATS_NOTE[foreign[hint]?.lang ?? 'ru']}` : text, removed };
}

/** Кусок строки, порезанный в местах, где начинается речь о другом туре. */
function splitAt(piece: string, cuts: readonly number[]): Array<{ text: string; at: number }> {
  const starts = [0, ...cuts.filter((c) => c > 0 && c < piece.length)];
  return starts.map((at, i) => ({ text: piece.slice(at, starts[i + 1]), at }));
}
