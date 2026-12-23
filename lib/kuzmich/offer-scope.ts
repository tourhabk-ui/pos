/**
 * О каком туре идёт речь в этом месте ответа — чтобы цена, места и статус
 * сверялись со строкой каталога ЭТОГО тура (ревью безопасности #4531).
 *
 * У запасного ответа инструментов нет, опора — строки каталога названных в
 * нём туров. Склеенные вместе, они подтверждали друг друга: модель путала цены
 * двух туров, обе суммы в общей опоре находились, и человек читал чужую цену
 * как проверенную.
 *
 * Правило: опора места — тур, названный в этой же строке до него; в строках
 * ниже — последний названный, только пока идут его поля («Цена: …», «Мест: …»)
 * или подпункты с отступом. Обычная фраза ниже говорит о чём угодно и чужой
 * опоры не берёт; исключение — ответ, где назван один тур. Непонятно, о каком
 * туре речь, — опоры нет, и сторож говорит «не подтверждаю».
 *
 * Чистый модуль. Сторож: tests/unit/offer-scope.test.ts.
 */
import { mentionsInLine, type NamedTourRef } from '@/lib/kuzmich/answer-tour-cards';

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

export function offerScope(answer: string, tours: readonly OfferTour[]): OfferScope {
  const lines = answer.split('\n');
  const only = tours.length === 1 ? tours[0]!.evidence : '';
  let current = only;
  let mentionIndent = -1;

  const segments: Segment[][] = lines.map((line) => {
    if (!line.trim()) return [{ start: 0, evidence: '' }];
    const mentions = mentionsInLine(line, tours);

    if (mentions.length === 0) {
      const item = LIST_ITEM.exec(line);
      const goesOn = !/«[^»]+»/.test(line) && (
        (mentionIndent >= 0 && indentOf(line) > mentionIndent)
        || DETAIL.test(line.slice(item ? item[0].length : indentOf(line)))
        || (only !== '' && !item)
      );
      if (!goesOn) current = '';
      else if (only) current = only;
      return [{ start: 0, evidence: current }];
    }

    mentionIndent = indentOf(line);
    const starts = [...new Set(mentions.map((m) => m.start))];
    // Два тура на одном месте или внахлёст — непонятно, который из них назван.
    const evidenceOf = (start: number): string => {
      const here = mentions.filter((m) => mentions.some((x) => x.start === start && m.start < x.end && m.end > x.start));
      return here.length === 1 ? here[0]!.tour.evidence : '';
    };
    current = starts.length === 1 ? evidenceOf(starts[0]!) : '';
    // В строке один тур — вся строка о нём: «за 9 000 ₽ — «Тур»».
    if (starts.length === 1) return [{ start: 0, evidence: current }];
    return [
      ...(starts[0]! > 0 ? [{ start: 0, evidence: '' }] : []),
      ...starts.map((start) => ({ start, evidence: evidenceOf(start) })),
    ];
  });

  return {
    evidenceAt: (line, offset) => (segments[line] ?? []).reduce((last, s) => (s.start <= offset ? s.evidence : last), ''),
    cuts: (line) => (segments[line] ?? []).map((s) => s.start).filter((start) => start > 0),
  };
}
