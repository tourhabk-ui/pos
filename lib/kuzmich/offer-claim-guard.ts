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
import { offerScope, sentencePieces, type OfferTour } from '@/lib/kuzmich/offer-scope';

export const OFFER_HONEST_LINE = 'не подтверждаю, данных нет — уточнит оператор';

/** Фразы, где мы уже честно отказываемся подтверждать — их не трогаем. */
const ALREADY_HONEST =
  /не подтверждаю|подтвердит оператор|подтверждает оператор|уточнит оператор|заявку подтверждает человек|цены? нет в данных|мест не подтвержда/i;

const PRICE_RE =
  /(\d(?:[\s\u00a0]?\d){0,8}(?:[.,]\d+)?)\s*(?:₽|руб(?:л[а-яё]*)?|yuan|cny|usd|eur|¥|\$|€)(?![а-яё])/gi;
// «от 5 лет», «от 7 дней», «от 2 человек» — не цена (тест 21.11): без
// инструмента такое предложение затиралось целиком.
const NOT_MONEY_AFTER = '(?![\\d\\s\\u00a0]*(?:лет|год|дн|день|недел|час|ч(?![а-яё])|км|м(?![а-яё])|чел|человек|мест|°|%|раз|ночей|ноч|сут))';
const PRICE_VERB_RE = new RegExp(`(?<![а-яё])(цена(?![а-яё])|(?:стоит|стоят)\\s+\\d${NOT_MONEY_AFTER}|от\\s+\\d${NOT_MONEY_AFTER})`, 'i');

/** Слова о местах. Что именно сказано — «есть» или «нет», — решает `seatClaims`. */
const SEATS_WORDS = String.raw`(?<![а-яё])(?:`
  + String.raw`(?<no>нет\s+(?:свободн[а-яё]*\s+)?мест(?![а-яё])|мест\s+не\s+(?:будет|останется|осталось|хватит)(?![а-яё])|мест\s+(?:(?:уже|пока|больше|сейчас|сегодня|завтра)\s+|(?:на|с|в)\s+(?:эт|выходн|\d)[^\n|,;:—]{0,40}?\s)?нет(?![а-яё])|(?:свободные\s+)?места\s*(?:[:—–-]\s*(?:нет|0)(?![а-яё\d])|\s*законч[а-яё]*)|группа\s+набрана)`
  + String.raw`|(?<yes>есть\s+(?:свободн[а-яё]*\s+)?места|(?:много|немного|несколько|достаточно|[1-9]\d{0,2})\s+свободн[а-яё]*\s+мест[а-яё]*|свободные\s+места|набор\s+открыт|остал(?:ось|ись)\s+\d+[^\n.]{0,20}мест[а-яё]*)`
  + String.raw`|(?<free>свободн[а-яё]*\s+мест[а-яё]*))`;
const AVAIL_RE = new RegExp(SEATS_WORDS, 'i');

/**
 * Число мест, а не дата. Узнаётся по тому, что стоит ПОСЛЕ него: конец, знак
 * препинания, «мест», «чел.», «на …», «из …». Всё прочее — «26 декабря»,
 * «26-го», «26/12», «26 дек» — числом мест не считается (ревью #4531).
 */
const SEATS_COUNT = String.raw`[1-9]\d{0,2}(?=[ \t\u00a0]*(?:$|[\n,;!?)(|»]|\.(?!\d)|[—–-]\s(?!\s*\d)|(?:свободн|мест|чел|на\s|из\s)))`;
const COUNT_NEXT_RE = new RegExp(String.raw`^\s*[:—–-]?\s*${SEATS_COUNT}`, 'i');

/** «Мест нет» после слов о местах; ноль — отдельное число, а не «10» и не «10 000». */
const DENIAL_RE = /(?<![а-яё])(?:нет|не\s+(?:будет|останется|осталось)|законч[а-яё]*|ноль)(?![а-яё])|(?<![\d.,])(?<!\d\s)0(?!\d|[.,]\d)/i;
/** Любое отрицание: что именно оно отрицает, по словам не решить. */
const ANY_NEGATION_RE = /(?<![а-яё])(?:не\s+[а-яё]+|ни\s+[а-яё]+|без\s+[а-яё]+|нет|раскуп[а-яё]*|разобра[а-яё]*)(?![а-яё])/i;
/** После запятой — всё ещё о местах: «…, увы, закончились», «…, но их не хватит». */
const LATER_DENIAL_RE = /законч|раскуп|разобра|(?<![а-яё])не\s+(?:остал|остан|буд|хват)|[,;:—–-]\s*нет(?![а-яё])/i;

/**
 * Что сказано о местах. Третий исход — «не понял»: неизвестный оборот не
 * считается ни «есть», ни «нет» и потому не подтверждается ничем (§4.0). До
 * этого неузнанное отрицание («мест не предвидится») сходило за «есть»
 * (ревью безопасности #4531).
 */
type SeatsSaid = 'yes' | 'no' | 'unclear';
interface SeatClaim { start: number; end: number; says: SeatsSaid }

/**
 * Утверждения о местах в предложении. «Есть места» и «набор открыт» ясны сами.
 * Прочее решает остаток предложения до следующих слов о местах: число — «есть»,
 * «нет» и «закончились» — «нет», другое отрицание — «не понял». У «свободные
 * места» отрицание после запятой обычно о другом: «…, трансфера нет».
 */
function seatClaims(sentence: string): SeatClaim[] {
  const found = [...sentence.matchAll(new RegExp(SEATS_WORDS, 'gi'))];
  return found.map((m, i): SeatClaim => {
    const start = m.index ?? 0;
    const end = start + m[0].length;
    if (m.groups?.no !== undefined) return { start, end, says: 'no' };
    if (/^(?:есть|набор|остал)/i.test(m[0])) return { start, end, says: 'yes' };
    const rest = sentence.slice(end, found[i + 1]?.index ?? sentence.length);
    if (COUNT_NEXT_RE.test(rest)) return { start, end, says: 'yes' };
    const about = m.groups?.yes !== undefined ? rest.split(/[,;]/)[0] : rest;
    const denial = DENIAL_RE.exec(about);
    const near = denial ?? ANY_NEGATION_RE.exec(about);
    const later = near ? null : LATER_DENIAL_RE.exec(rest.slice(about.length));
    const hit = near ?? later;
    if (!hit) return { start, end, says: 'yes' };
    const until = end + (later ? about.length : 0) + hit.index + hit[0].length;
    return { start, end: until, says: denial ? 'no' : 'unclear' };
  });
}

const ROUTE_STATUS_RE =
  /(?<![а-яё])((?:маршрут|перевал|трасса|дорога)[а-яё]*\s+(?:открыт[а-яё]*|закрыт[а-яё]*))/i;

function splitSentences(paragraph: string): string[] {
  return paragraph.split(/(?<=[.!?])\s+/).filter((s) => s.trim() !== '');
}

function normalizeAmount(raw: string): string {
  // «60000.00» в выводе и «60 000» в ответе — одна сумма (тест 21.11: копейки
  // из базы давали ложное «не подтверждаю» при цене из инструмента).
  return raw.replace(/[\s\u00a0]/g, '').replace(',', '.').replace(/\.0+$/, '');
}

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
  while ((m = re.exec(text))) found.push(normalizeAmount(m[1]));
  return found;
}

function priceBacked(sentence: string, evidence: string): boolean {
  const claimed = amountsIn(sentence);
  if (claimed.length === 0) return !PRICE_VERB_RE.test(sentence) || amountsIn(evidence).length > 0;
  if (!evidence) return false;
  const have = new Set(amountsIn(evidence));
  return claimed.every((n) => have.has(n));
}

/**
 * Чем подтверждается «места есть»: число мест или прямое «есть». Одно слово
 * «свободн» — не опора: «нет свободных», «все даты свободны для заявки»,
 * «свободных дат нет» стоят в данных как раз там, где мест никто не обещал.
 */
const HAS_SEATS_EVIDENCE = new RegExp(String.raw`(?<![а-яё])(?:есть\s+(?:свободн[а-яё]*\s+)?мест|мест[а-яё]*\s+(?:ещ[её]\s+)?есть(?![а-яё])|мест\s+хватит|свободно:?\s+${SEATS_COUNT}|мест[а-яё]*:?\s+${SEATS_COUNT}|мест\s+на\s+[^\n|;:]{1,40}:\s*${SEATS_COUNT}|свободная\s+дата|набор\s+открыт)|(?<![\d.,-])(?<!до\s)[1-9]\d*\s+(?:свободн[а-яё]*\s+)?мест`, 'i');
/** Чем подтверждается «мест нет»: сказано именно о местах, а не «нет» где-то рядом. */
const SOLD_OUT_EVIDENCE = new RegExp(String.raw`(?<![а-яё])(?:мест:\s*(?:нет|0)(?![\dа-яё])|нет\s+(?:свободн[а-яё]*\s+)?мест(?![а-яё])|мест\s+нет(?![а-яё])|свободн[а-яё]*\s+(?:мест|дат)(?!\s*[:—–-]?\s*${SEATS_COUNT})[^\n|,;:—]{0,60}?\s+нет(?![а-яё])|места\s+законч|группа\s+набрана)`, 'i');

const seatsBacked = (claim: SeatClaim, evidence: string): boolean =>
  claim.says !== 'unclear' && (claim.says === 'no' ? SOLD_OUT_EVIDENCE : HAS_SEATS_EVIDENCE).test(evidence);

/** Каждое утверждение о местах — со своей опорой: «26-го есть места, 27-го мест нет» — это два. */
function availBacked(sentence: string, evidence: string): boolean {
  return seatClaims(sentence).every((claim) => seatsBacked(claim, evidence));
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

function sentenceNeedsOffer(sentence: string): boolean {
  if (ALREADY_HONEST.test(sentence)) return false;
  PRICE_RE.lastIndex = 0;
  return PRICE_RE.test(sentence) || PRICE_VERB_RE.test(sentence) || AVAIL_RE.test(sentence) || ROUTE_STATUS_RE.test(sentence);
}

function sentenceBacked(sentence: string, evidence: string): boolean {
  if (PRICE_RE.test(sentence) || PRICE_VERB_RE.test(sentence)) {
    if (!priceBacked(sentence, evidence)) return false;
  }
  if (AVAIL_RE.test(sentence) && !availBacked(sentence, evidence)) return false;
  if (ROUTE_STATUS_RE.test(sentence) && !routeStatusBacked(sentence, evidence)) return false;
  return true;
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
const OFFER_ROUTE_LINE = `Статус маршрута ${OFFER_HONEST_LINE}.`;
const OFFER_PRICE_SENTENCE = `Цену ${OFFER_HONEST_LINE}.`;

/** Цена вместе со своими словами: «от», «около», «стоит», единица после. */
const PRICE_PHRASE_RE = new RegExp(
  `(?:(?:стоит|стоят|стоимость|цена|по\\s+цене)[\\s:—–-]*)?(?:(?:от|около|примерно|~|≈)\\s*)?${PRICE_RE.source}`
  + `(?:\\s*(?:\\/\\s*)?(?:за|с|на)?\\s*(?:чел(?:овека|\\.)?|человек|группу|группа|день|сутки|ночь|тур|персону)(?![а-яё]))?(?:\\s*(?:в|за)\\s+(?:день|сутки))?`,
  'gi',
);

function replaceUnbackedPrices(sentence: string, evidence: string): string {
  const have = new Set(amountsIn(evidence));
  return sentence.replace(PRICE_PHRASE_RE, (full: string, raw: string, offset: number) => {
    if (have.has(normalizeAmount(raw))) return full;
    // «Тур стоит 28 000 ₽» → «Тур — цену не подтверждаю…»: после слова — тире.
    const before = sentence.slice(0, offset);
    return /[\p{L}\d»"]\s*$/u.test(before) ? `— ${OFFER_PRICE_LINE}` : OFFER_PRICE_LINE;
  });
}

function replaceUnbackedSeats(sentence: string, evidence: string): string {
  let out = sentence;
  for (const claim of seatClaims(sentence).reverse()) {
    if (!seatsBacked(claim, evidence)) out = out.slice(0, claim.start) + OFFER_SEATS_LINE + out.slice(claim.end);
  }
  return out;
}

function redactSentence(sentence: string, evidence: string): { text: string; removed: boolean } {
  if (!sentenceNeedsOffer(sentence)) return { text: sentence, removed: false };
  PRICE_RE.lastIndex = 0;
  if (sentenceBacked(sentence, evidence)) return { text: sentence, removed: false };

  // Статус маршрута без опоры — предложение целиком: он и есть его суть, а
  // причина рядом («из-за снега») без статуса тоже утверждение. Строка
  // называет, что не подтверждено.
  if (ROUTE_STATUS_RE.test(sentence) && !routeStatusBacked(sentence, evidence)) {
    return { text: OFFER_ROUTE_LINE, removed: true };
  }

  let out = sentence;
  if (amountsIn(out).length > 0) out = replaceUnbackedPrices(out, evidence);
  PRICE_RE.lastIndex = 0;
  if (AVAIL_RE.test(out) && !availBacked(out, evidence)) out = replaceUnbackedSeats(out, evidence);
  PRICE_RE.lastIndex = 0;
  // Цена словами без цифры («цена ниже, чем у…») без опоры — предложение
  // целиком, но со словом «цену»: понятно, что именно не подтверждено.
  if (amountsIn(sentence).length === 0 && (PRICE_VERB_RE.test(out)) && !priceBacked(out, evidence)) {
    return { text: OFFER_PRICE_SENTENCE, removed: true };
  }
  // Повторы строки подряд («… цену не подтверждаю … цену не подтверждаю») — одна.
  const twice = new RegExp(`(${OFFER_PRICE_LINE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})(?:[\\s,;и–—-]+\\1)+`, 'g');
  out = out.replace(twice, '$1');
  // Предложение начиналось с заглавной — и после замены тоже.
  if (/^\p{Lu}/u.test(sentence.trimStart()) && /^\p{Ll}/u.test(out.trimStart())) {
    const lead = out.length - out.trimStart().length;
    out = out.slice(0, lead) + out.charAt(lead).toUpperCase() + out.slice(lead + 1);
  }
  return { text: out, removed: out !== sentence };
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
  answer: string,
  toolRuns: readonly ToolRun[] | null,
  tours: readonly OfferTour[] | null = null,
): OfferGuardResult {
  // Журнал инструментов есть — опора он. Нет, но туры ответа известны, — у
  // каждого места своя опора: строка каталога тура, о котором там речь.
  const scope = toolRuns === null && tours ? offerScope(answer, tours) : null;
  const evidence = evidenceFromTools(toolRuns);
  const removed: string[] = [];
  const lines = answer.split('\n').map((line, at) => {
    if (!line.trim()) return line;
    let offset = 0;
    return sentencePieces(line).map((piece, i) => {
      const start = offset;
      offset += piece.length;
      if (i % 2 === 1) return piece; // разделитель
      return splitAt(piece, scope ? scope.cuts(at).map((cut) => cut - start) : []).map((part) => {
        const out = redactSentence(part.text, scope ? scope.evidenceAt(at, start + part.at) : evidence);
        if (out.removed) removed.push(part.text);
        return out.text;
      }).join('');
    }).join('');
  });
  return { text: lines.join('\n'), removed };
}

/** Кусок строки, порезанный в местах, где начинается речь о другом туре. */
function splitAt(piece: string, cuts: readonly number[]): Array<{ text: string; at: number }> {
  const starts = [0, ...cuts.filter((c) => c > 0 && c < piece.length)];
  return starts.map((at, i) => ({ text: piece.slice(at, starts[i + 1]), at }));
}
