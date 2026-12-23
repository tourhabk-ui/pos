/**
 * О каком туре идёт речь в этом месте ответа — чтобы цена, места и статус
 * сверялись со строкой каталога ЭТОГО тура (ревью безопасности #4531).
 *
 * У запасного ответа инструментов нет, опора — строки каталога названных в
 * нём туров. Склеенные вместе, они подтверждали друг друга: модель путала цены
 * двух туров, обе суммы в общей опоре находились, и человек читал чужую цену
 * как проверенную.
 *
 * Правило считается по предложению:
 *  - назван один тур — всё предложение о нём, в любом порядке слов;
 *  - названо несколько — от названия до ближайшего разделителя перед следующим
 *    названием; слова перед самим названием («…, за 9 000 ₽ — «Тур»») чужой
 *    опоры не берут;
 *  - не назван ни один — опору наследуют только поля тура («Цена: …», «Мест
 *    нет») и подпункты с отступом. Обычная фраза говорит о чём угодно;
 *    исключение — ответ, где назван один тур.
 * Непонятно, о каком туре речь, — опоры нет, и сторож говорит «не
 * подтверждаю».
 *
 * Чистый модуль. Сторож: tests/unit/offer-scope.test.ts.
 */
import { mentionsInLine, type NamedTourRef, type TourMention } from '@/lib/kuzmich/answer-tour-cards';

/** Названный тур и его строка каталога. */
export interface OfferTour extends NamedTourRef {
  evidence: string;
}

export interface OfferScope {
  /** Строка каталога тура, о котором речь в этом месте; '' — непонятно, о каком. */
  evidenceAt: (line: number, offset: number) => string;
  /** Где в строке начинается речь о другом туре: здесь предложение режется на части. */
  cuts: (line: number) => readonly number[];
}

interface Segment { start: number; evidence: string }

const LIST_ITEM = /^(\s*)(?:[-•–*]|\d+[.)])\s+/;
/**
 * Поле тура под его названием: подпись и сразу значение — «Цена: 9 000 ₽»,
 * «Цена за человека — …», «Мест нет», «Свободно 4». «Места в гостинице…» — уже
 * не поле.
 */
const DETAIL = new RegExp(String.raw`^(?:${[
  String.raw`(?:цен[аы]|стоимость|стоит)(?:\s+(?:тура|(?:за|с|на)\s+[а-яё]+))?\s*(?:[:—–-]|(?:от\s+)?\d)`,
  String.raw`(?:свободных\s+)?мест[ао]?\s*(?:[:—–-]|\d|(?:есть|нет)(?![а-яё]))`,
  String.raw`(?:есть|нет)\s+(?:свободн[а-яё]+\s+)?мест`,
  String.raw`свободно\s*:?\s*\d`,
  String.raw`(?:наличие(?:\s+мест)?|дат[аы]|ближайш[а-яё]+\s+(?:дата|выезд)|выезд|сезон|длительность|продолжительность|компания|оператор|включено|что\s+входит)\s*[:—–-]`,
].join('|')})`, 'i');
const indentOf = (line: string): number => /^\s*/.exec(line)![0].length;

/** Предложения строки и разделители между ними: чётные части — предложения. */
export function sentencePieces(line: string): string[] {
  return line.split(/(?<=[.!?])([ \t]+)/);
}

/** Разделитель перечисления: «,», «;», «и», «а», «или». */
const LIST_SEPARATOR = /[,;]|\s(?:и|а|или|либо)(?=\s)/g;

export function offerScope(answer: string, tours: readonly OfferTour[]): OfferScope {
  const only = tours.length === 1 ? tours[0]!.evidence : '';
  let current = only;
  let mentionIndent = -1;

  /** Опора частей предложения; `continues` — можно ли ему говорить о туре выше. */
  const sentence = (text: string, mentions: ReadonlyArray<TourMention<OfferTour>>, continues: boolean): Segment[] => {
    if (mentions.length === 0) {
      current = continues && !/«[^»]+»/.test(text) ? (only || current) : '';
      return [{ start: 0, evidence: current }];
    }
    // Два тура на одном месте или внахлёст — непонятно, который из них назван.
    const evidenceOf = (start: number): string => {
      const here = mentions.filter((m) => mentions.some((x) => x.start === start && m.start < x.end && m.end > x.start));
      return here.length === 1 ? here[0]!.tour.evidence : '';
    };
    const starts = [...new Set(mentions.map((m) => m.start))];
    if (starts.length === 1) {
      current = evidenceOf(starts[0]!);
      return [{ start: 0, evidence: current }];
    }
    current = '';
    const segments: Segment[] = [{ start: 0, evidence: '' }];
    starts.forEach((start, i) => {
      segments.push({ start, evidence: evidenceOf(start) });
      const next = starts[i + 1];
      if (next === undefined) return;
      const nameEnd = Math.max(...mentions.filter((m) => m.start === start).map((m) => m.end));
      const between = nameEnd < next ? text.slice(nameEnd, next) : '';
      const separator = [...between.matchAll(LIST_SEPARATOR)].pop();
      segments.push({ start: separator ? nameEnd + (separator.index ?? 0) : nameEnd, evidence: '' });
    });
    return segments;
  };

  const lines: Segment[][] = answer.split('\n').map((line) => {
    if (!line.trim()) return [{ start: 0, evidence: '' }];
    const mentions = mentionsInLine(line, tours);
    const item = LIST_ITEM.exec(line);
    const deeper = mentionIndent >= 0 && indentOf(line) > mentionIndent;
    let offset = 0;
    return sentencePieces(line).flatMap((piece, i) => {
      const at = offset;
      offset += piece.length;
      if (i % 2 === 1) return [];
      const own = mentions.filter((m) => m.start >= at && m.start < at + piece.length)
        .map((m) => ({ ...m, start: m.start - at, end: m.end - at }));
      if (own.length > 0) mentionIndent = indentOf(line);
      const body = piece.slice(i === 0 ? (item ? item[0].length : indentOf(line)) : 0);
      const continues = DETAIL.test(body) || (i === 0 ? deeper || (only !== '' && !item) : only !== '');
      return sentence(piece, own, continues).map((s) => ({ ...s, start: s.start + at }));
    });
  });

  return {
    evidenceAt: (line, offset) => (lines[line] ?? []).reduce((last, s) => (s.start <= offset ? s.evidence : last), ''),
    cuts: (line) => (lines[line] ?? []).map((s) => s.start).filter((start) => start > 0),
  };
}
