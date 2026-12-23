/**
 * Слова ответа о свободных местах — против того, что о местах сказали
 * инструменты этого хода (lib/kuzmich/offer-claim-guard).
 *
 * До 23.12 «есть места» подтверждало любое «свободн» в выводе. Оно стоит там
 * всегда: в подписи порядка туров («сначала туры со свободными местами»), в
 * «Мест: нет свободных», в «все даты свободны для заявки». Проверка пропускала
 * любое обещание мест и любое их число. Теперь подтверждают только сами
 * сведения о местах, а число мест обязано совпасть с числом из вывода.
 *
 * «Места» — ещё и места на карте: «у этого места есть предупреждение», «вот 5
 * мест рядом». Поэтому слова, где нет ни «свободно», ни «осталось», — о турах,
 * только если рядом дата, тур или группа либо кроме них в части фразы ничего нет.
 *
 * К какому туру относится число, модуль не судит.
 */

export interface SeatClaim {
  start: number;
  end: number;
  text: string;
}

const NUM = '\\d{1,3}(?!\\d)';
/** Место числа в списке — само число: «осталось два места». */
const NUM_WORDS = ['ноль', 'одно', 'два', 'три', 'четыре', 'пять', 'шесть', 'семь', 'восемь', 'девять', 'десять', 'одиннадцать', 'двенадцать'];
const ONE_NUM = `(?:${NUM}|(?:${NUM_WORDS.join('|')})(?![а-яё]))`;
const COUNT = `${ONE_NUM}(?:(?:\\s+из\\s+|\\s*[–-]\\s*)${ONE_NUM})?`;
const MONTH = '(?:январ|феврал|март|апрел|ма(?:[йя](?![а-яё])|йск)|июн|июл|август|сентябр|октябр|ноябр|декабр)';
/** «Места: 27 декабря», «27.12», «27-го», «27, 28 и 29» — это даты, а не число мест. */
const NOT_DATE = `(?!\\s*${MONTH}|\\.\\d|\\s*,\\s*\\d{1,2}(?!\\d|\\.\\d)|\\s*[–-]\\s*(?:\\d|о?го(?![а-яё])|о?е(?![а-яё]))|\\s+и\\s+\\d)`;
/** «мест», «места», «место», «местами» — но не «к месту» и не «местного». */
const SEATS = 'мест(?:а|о|ом|ами?|ах)?(?![а-яё])';
const FREE = '(?:свободн|доступн(?!ост)|последн)[а-яё]*';
const SOME = '(?:(?:всего|только|лишь|ещ[её]|пока|уже|больше|сейчас|несколько|пар[аыу]|много|достаточно)\\s+){0,2}';
const HAVE = '(?:есть|имеются|остал(?:ось|ись)|оста[её]тся|остаются|свободн[оы]|доступн[оы]|в\\s+наличии)(?![а-яё])';
/** «мест нет», «мест на 27.12 нет», «свободных мест с 27.12 по 03.01 нет», «Мест: нет». */
const GAP = '(?:[^\\n.,;:|—]|\\.(?=\\d)){0,60}';
const NO_SEATS = `(?:свободн[а-яё]*\\s+${SEATS}${GAP}|мест(?![а-яё])(?:\\s+(?:на|в|с|больше|уже|пока|сейчас)(?![а-яё])${GAP})?):?\\s+нет(?![а-яё])`;
/** «У этого места есть…», «до места 5 км» — о месте на карте. */
const NOT_ONE_PLACE = '(?<!(?<![а-яё])(?:у|для|от|до|около|возле|с|из|это|[а-яё]+[ео](?:го|е))\\s+)';

const CLAIM_RE = new RegExp(
  '(?<![а-яё\\d])(?:'
    + [
      `нет\\s+${SOME}(?:${FREE}\\s+${SEATS}|места?(?![а-яё]))`,
      NO_SEATS,
      `остал(?:ось|ись)\\s+${SOME}${COUNT}\\s+(?:[а-яё]+\\s+){0,2}${SEATS}`,
      `${HAVE}\\s+${SOME}(?:${COUNT}\\s+)?(?:${FREE}\\s+)?мест[ао]?(?![а-яё])`,
      `${COUNT}\\s+(?:${FREE}\\s+)?${SEATS}(?:\\s+${SOME}${HAVE})?`,
      `${FREE}\\s+${SEATS}(?:\\s+${SOME}${HAVE}|\\s*[:—-]?\\s*${COUNT}${NOT_DATE})?`,
      `${NOT_ONE_PLACE}мест[ао]\\s+(?:${SOME}${HAVE}|законч[а-яё]*|разобран[а-яё]*)`,
      `(?<!(?:ых|их)\\s)мест:\\s*${COUNT}${NOT_DATE}`,
      'мест\\s+(?:(?:уже|больше)\\s+)?не\\s+осталось',
      `свободно\\s+${SOME}${NUM}${NOT_DATE}(?!\\s*(?!(?:на|в|из)(?![а-яё]))[а-яё%]|[.,]\\d)`,
      'набор\\s+открыт',
      'группа\\s+набрана',
    ].join('|')
    + ')',
  'gi',
);

/** Здесь слово «места» само говорит о турах. */
const SURE_RE = /свободн|остал|оста[её]тся|остаются|законч|разобран|набор|набрана|^мест:/i;
const NONE_WORD_RE = /(?<![а-яё])(?:нет|не)(?![а-яё])|законч|разобран|набрана/i;
/** Рядом дата, тур или группа. */
const ABOUT_TOUR_RE = new RegExp(
  `(?<![а-яё])(?:тур(?!ист)|дат[аеуы]|групп|выезд|заезд|брон[ьие]|сегодня|завтра|выходн|праздник|каникул|недел|двоих|троих|четверых|${MONTH})|(?<![\\d.,])\\d{1,2}\\.\\d{2}(?!\\d|\\s*(?:км|м|ч)(?![а-яё]))`, 'i');
/** В части фразы, кроме слов о местах, ничего нет: «Да, места есть», «У оператора мест нет». */
const ALONE_RE = /^(?:[^а-яёa-z\d]|(?:да|но|и|а|там|тут|здесь|сейчас|пока|ещ[её]|уже|увы|у|них|него|не[её]|нас|оператора|компании)(?![а-яё]))*$/i;
/** «Есть место сбора», «места есть разные»: дальше сказано, какое это место, — оно на карте. */
const NAMED_RE = /место|^мест/i;
const SEAT_AFTER_RE = /^\s*(?:$|[^а-яё\s]|(?:на|в|у|и|для|только|сегодня|завтра)(?![а-яё]))/i;
const PLACE_AFTER_RE = /^\s*,?\s*(?:(?:в|на|с|из|от|до|к)\s+)?(?:где|куда|откуда|котор)/i;
/** «5 мест» без «есть» и «свободно» — о турах сразу за датой: «на 27 декабря 5 мест», «27 декабря — 5 мест». «Ford Transit, 17 мест» — вместимость. */
const BARE_COUNT_RE = new RegExp(`^${COUNT}\\s+${SEATS}$`, 'i');
const ON_DATE_BEFORE_RE = /(?<![а-яё])(?:на|в)\s+(?:\d|тур|эт|дат|завтра|сегодня|выходн|групп|выезд|заезд)/i;
const DATE_JUST_BEFORE_RE = new RegExp(`(?:${MONTH}[а-яё]*|\\d{1,2}\\.\\d{2}|сегодня|завтра|выходн[а-яё]*)\\s*[:—–-]?\\s*$`, 'i');
const CAPACITY_BEFORE_RE = /(?<![а-яё])(?:на|до|из|по)\s+$/i;
const VISIT_RE = /посмотр|посет|объе[дх]|увид|успе|побыва|заед|интересн|красив/i;

const CONDITION_RE = /(?<![а-яё])(?:если|когда|ли)(?![а-яё])/i;
const BARE_FREE_RE = new RegExp(`^${FREE}\\s+${SEATS}$`, 'i');
/** «Свободные места уточните у оператора», «сначала туры со свободными местами» — не обещание. */
const ADVICE_RE = /(?<![а-яё])(?:уточн(?!и?л|ён|ен)|провер(?!и?л|ен)|узна(?!л)|подтверд(?:ит|ят)|завис|спрос|посмотр(?!ел)|мо(?:жет|гут)(?![а-яё])|сначала|первыми)/i;

function isClaim(sentence: string, { start, end, text }: SeatClaim): boolean {
  const before = sentence.slice(0, start);
  const after = sentence.slice(end);
  const clauseBefore = /[^,;:—(]*$/.exec(before)![0];
  const clauseAfter = /^[^,;:—)]*/.exec(after)![0];
  if (CONDITION_RE.test(clauseBefore) || /\sили\s+нет/i.test(clauseAfter)) return false;
  if (BARE_FREE_RE.test(text) && ADVICE_RE.test(`${clauseBefore} ${/^[^,;:)]*/.exec(after)![0]}`)) return false;
  if (SURE_RE.test(text)) return true;
  if (NAMED_RE.test(text) && !NONE_WORD_RE.test(text) && !SEAT_AFTER_RE.test(after)) return false;
  const about = ABOUT_TOUR_RE.test(`${before} ${after}`);
  if (BARE_COUNT_RE.test(text)) {
    if (CAPACITY_BEFORE_RE.test(before) || VISIT_RE.test(clauseBefore + clauseAfter)) return false;
    if (!about) return ALONE_RE.test(before) && /^\s*[.!]?\s*$/.test(after);
    return ON_DATE_BEFORE_RE.test(clauseBefore) || (DATE_JUST_BEFORE_RE.test(before) && /^\s*(?:$|[.!?;|)]|,\s*\d)/.test(after));
  }
  return about || (ALONE_RE.test(clauseBefore + clauseAfter) && !PLACE_AFTER_RE.test(after));
}

/** Где в предложении сказано о местах в туре: обещание, число или «мест нет». */
export function seatClaims(sentence: string): SeatClaim[] {
  return [...sentence.matchAll(CLAIM_RE)]
    .map((m) => ({ start: m.index, end: m.index + m[0].length, text: m[0] }))
    .filter((claim) => isClaim(sentence, claim));
}

/** Подпись порядка, указание модели и слова в кавычках — не сведения о местах. */
const NOT_FACT_RE = /сначала[^\n.;]*?(?:свободными\s+местами|есть\s+(?:свободные\s+)?места)|не\s+(?:говори|утверждай|обещай|называй)[^\n.]*|«[^«»\n]*»/gi;

/** Число мест в выводе: «Мест: 5», «свободно 5», «5 свободных мест», «осталось 5». */
const COUNT_RES = [
  new RegExp(`(?<!\\d)(${NUM})\\s+свободн[а-яё]*\\s+${SEATS}`, 'gi'),
  new RegExp(`(?<![а-яё])мест\\s*[:—-]?\\s*(${NUM})${NOT_DATE}`, 'gi'),
  new RegExp(`свободно\\s+(${NUM})${NOT_DATE}`, 'gi'),
  new RegExp(`остал(?:ось|ись)\\s+(?:[а-яё]+\\s+)?(${NUM})\\s+мест`, 'gi'),
];
/** «5 мест» у машины в прокате: подтверждает только такое же число без даты. */
const BARE_IN_OUTPUT_RE = new RegExp(`(?<!\\d)(${NUM})\\s+${SEATS}`, 'gi');
/** «Дата со свободными местами — …», «на эту дату есть места», «ближайшая свободная дата — 27.12». */
const OPEN_RE = /свободными\s+местами\s+—|дату\s+есть\s+места|(?:—|что|календаре)\s+места\s+есть|ближайш[а-яё]*\s+свободн[а-яё]*(?:\s+дат[а-яё]*)?[^\n.;]{0,30}?\d|набор\s+открыт|мест\s+хватит/;
const NONE_RE = new RegExp(`(?<!числа\\s)(?<![а-яё])${NO_SEATS}|нет\\s+(?:свободн[а-яё]*\\s+)?мест(?![а-яё])|мест\\s+не\\s+осталось|места\\s+законч|группа\\s+набрана`);

/** Числа утверждения: цифрами и словами. */
const numbersIn = (text: string): number[] =>
  (text.toLowerCase().match(/\d+|[а-яё]+/g) ?? []).map((w) => (/\d/.test(w) ? Number(w) : NUM_WORDS.indexOf(w))).filter((n) => n >= 0);

/** Что сказано о местах и не подтверждено выводом инструментов этого хода. */
export function unbackedSeats(sentence: string, evidence: string): SeatClaim[] {
  const claims = seatClaims(sentence);
  if (claims.length === 0) return [];
  const facts = evidence.toLowerCase().replace(NOT_FACT_RE, '…');
  const found = (re: RegExp): number[] => [...facts.matchAll(re)].map((m) => Number(m[1]));
  const known = new Set(COUNT_RES.flatMap(found));
  const open = OPEN_RE.test(facts) || [...known].some((n) => n > 0);
  return claims.filter(({ text }) => {
    if (NONE_WORD_RE.test(text)) return !NONE_RE.test(facts);
    const counts = numbersIn(text);
    if (counts.length === 0) return !open;
    const undated = BARE_COUNT_RE.test(text) && !ABOUT_TOUR_RE.test(sentence) ? found(BARE_IN_OUTPUT_RE) : [];
    return !counts.every((n) => known.has(n) || undated.includes(n));
  });
}
