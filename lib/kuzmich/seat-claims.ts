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
 * К какому туру относится число, модуль не судит.
 */

export interface SeatClaim {
  start: number;
  end: number;
  text: string;
}

const NUM = '\\d{1,3}(?!\\d)';
const MONTH = '(?:январ|феврал|март|апрел|ма[йя](?![а-яё])|июн|июл|август|сентябр|октябр|ноябр|декабр)';
/** «Места: 27 декабря», «27.12», «27, 28 и 29» — это даты, а не число мест. */
const NOT_DATE = `(?!\\s*${MONTH}|\\s*[,.–-]\\s*\\d|\\s+и\\s+\\d)`;
/** «мест», «места», «местами» — но не «к месту» и не «местного». */
const SEATS = 'мест(?:а|ами?|ах)?(?![а-яё])';
const FREE_SEATS = `свободн[а-яё]*\\s+${SEATS}`;
const NO = 'нет(?![а-яё])';
/** Слова между «мест» и «нет»: «с 27.12 по 03.01». */
const GAP = '(?:[^\\n.,;:|—]|\\.(?=\\d)){0,60}\\s';
const LEFT = `остал(?:ось|ись)\\s+(?:(?:всего|только|лишь|ещ[её])\\s+)?${NUM}(?:\\s+из\\s+\\d+)?\\s+(?:[а-яё]+\\s+){0,2}${SEATS}`;
const CLAIM_RE = new RegExp(
  '(?<![а-яё\\d])(?:'
    + [
      `нет\\s+(?:${FREE_SEATS}|мест(?![а-яё]))`,
      `(?:${NUM}\\s+)?${FREE_SEATS}(?:${GAP}${NO}|\\s*[:—-]?\\s*${NUM}${NOT_DATE})?`,
      `мест\\s+${NO}`,
      'места\\s+законч[а-яё]*',
      'есть\\s+места(?![а-яё])',
      'места\\s+есть(?![а-яё])',
      'набор\\s+открыт',
      'группа\\s+набрана',
      LEFT,
    ].join('|')
    + ')',
  'gi',
);

/** «Есть места, где видно медведей» — не о местах в туре. */
const TOUR_CONTEXT_RE = new RegExp(`(?<![а-яё])(?:тур|дат[аеуы]|групп|выезд|брон[ьие]|сегодня|завтра|${MONTH})|\\d`, 'i');
/** «Свободные места лучше уточнить» — совет, а не обещание. */
const DEFERRED_RE = /(?<![а-яё])(?:если|уточн(?!и?л|ён|ен)|провер(?!и?л|ен)|узна(?!л)|подтверд(?:ит|ят)|завис|спрос|посмотр(?!ел))/i;

/** Где в предложении сказано о местах в туре. */
export function seatClaims(sentence: string): SeatClaim[] {
  const about = TOUR_CONTEXT_RE.test(sentence) && !DEFERRED_RE.test(sentence);
  return [...sentence.matchAll(CLAIM_RE)]
    .map((m) => ({ start: m.index, end: m.index + m[0].length, text: m[0] }))
    .filter((c) => about || !/^места\s+есть$/i.test(c.text));
}

/** Подпись порядка, указание модели и слова в кавычках — не сведения о местах. */
const NOT_FACT_RE = /сначала[^\n.;]*?(?:свободными\s+местами|есть\s+(?:свободные\s+)?места)|не\s+(?:говори|утверждай|обещай|называй)[^\n.]*|«[^«»\n]*»/gi;

/** Число мест: «Мест: 5», «свободно 5», «5 мест», «осталось 5». */
const COUNT_RES = [
  new RegExp(`(?<!\\d)(${NUM})\\s+(?:свободн[а-яё]*\\s+)?${SEATS}`, 'gi'),
  new RegExp(`${SEATS}\\s*[:—-]?\\s*(${NUM})${NOT_DATE}`, 'gi'),
  new RegExp(`свободно\\s+(${NUM})`, 'gi'),
  new RegExp(`остал(?:ось|ись)\\s+(?:[а-яё]+\\s+)?(${NUM})`, 'gi'),
];
const OPEN_RE = /свободными\s+местами\s+—|есть\s+места(?![а-яё])|места\s+есть|набор\s+открыт|мест\s+хватит/;
const NONE_RE = new RegExp(`(?<!числа\\s)${SEATS}(?::\\s+|${GAP})${NO}|нет\\s+(?:свободн[а-яё]*\\s+)?${SEATS}|места\\s+законч|группа\\s+набрана`);

const countsIn = (text: string): number[] => COUNT_RES.flatMap((re) => [...text.matchAll(re)].map((m) => Number(m[1])));

/** Что сказано о местах и не подтверждено выводом инструментов этого хода. */
export function unbackedSeats(sentence: string, evidence: string): SeatClaim[] {
  const claims = seatClaims(sentence);
  if (claims.length === 0) return [];
  const raw = evidence.toLowerCase();
  const facts = raw.replace(NOT_FACT_RE, '…');
  const known = new Set(countsIn(facts));
  const open = OPEN_RE.test(facts) || [...known].some((n) => n > 0);
  const loose = DEFERRED_RE.test(sentence) || !TOUR_CONTEXT_RE.test(sentence);
  return claims.filter(({ text }) => {
    if (/нет|законч|набрана/i.test(text)) return !NONE_RE.test(facts);
    const counts = countsIn(text);
    if (counts.length > 0) return !counts.every((n) => known.has(n));
    // Совет и «есть места, где…» судятся мягко, как до 23.12: слово о местах в выводе есть.
    return !(open || (loose && /есть\s+места|свободн/.test(raw)));
  });
}
