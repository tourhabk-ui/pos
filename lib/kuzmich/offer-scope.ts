/**
 * О каком туре идёт речь в этом месте ответа — чтобы цена сверялась с ценой
 * ЭТОГО тура (ревью безопасности #4531).
 *
 * У запасного ответа инструментов нет, опора — цены названных в нём туров.
 * Сложенные вместе, они подтверждали друг друга: модель путала цены двух туров,
 * обе суммы в общей опоре находились, и человек читал чужую цену как
 * проверенную.
 *
 * Только цена. О местах и о дороге запасной ответ не подтверждает ничего: в
 * каталоге записана ближайшая дата, а не дни человека, и сторож по-прежнему
 * ставит «уточнит оператор».
 *
 * Правило считается по предложению:
 *  - назван один тур — всё предложение о нём, в любом порядке слов;
 *  - названо несколько — от названия до ближайшего разделителя перед следующим
 *    названием; слова перед самим названием («…, за 9 000 ₽ — «Тур»») чужой
 *    цены не берут;
 *  - не назван ни один — цену наследуют только строка «Цена: …» под туром и
 *    подпункт с отступом. Обычная фраза говорит о чём угодно; исключение —
 *    ответ, где назван один тур.
 * Непонятно, о каком туре речь, — опоры нет, и сторож говорит «не
 * подтверждаю».
 *
 * Чистый модуль. Сторож: tests/unit/offer-scope.test.ts.
 */
import { mentionsInLine, type NamedTourRef, type TourMention } from '@/lib/kuzmich/answer-tour-cards';
import { tourPriceBacks, type TourPrice } from '@/lib/kuzmich/tour-price';

/** Названный тур и его цена из каталога. Цены нет — null. */
export interface OfferTour extends NamedTourRef {
  price: TourPrice | null;
}

export interface OfferScope {
  /** Сумма, начинающаяся в этом месте строки, — цена тура, о котором здесь речь. */
  sumBacked: (line: number, start: number) => boolean;
  /** Где в строке начинается речь о другом туре: здесь предложение режется на части. */
  cuts: (line: number) => readonly number[];
}

interface Segment { start: number; price: TourPrice | null }
interface ScopedLine { text: string; names: ReadonlyArray<{ start: number; end: number }>; segments: Segment[] }

const LIST_ITEM = /^(\s*)(?:[-•–*]|\d+[.)])\s+/;
/** Цена тура под его названием: «Цена: 9 000 ₽», «Цена за человека — …», «Стоит 9 000 ₽». */
const PRICE_FIELD = /^(?:цен[аы]|стоимость|стоит)(?:\s+(?:тура|(?:за|с|на)\s+[а-яё]+))?\s*(?:[:—–-]|(?:от\s+)?\d)/i;
const indentOf = (line: string): number => /^\s*/.exec(line)![0].length;

/** Предложения строки и разделители между ними: чётные части — предложения. */
export function sentencePieces(line: string): string[] {
  return line.split(/(?<=[.!?])([ \t]+)/);
}

/** Разделитель перечисления: «,», «;», «и», «а», «или». */
const LIST_SEPARATOR = /[,;]|\s(?:и|а|или|либо)(?=\s)/g;

export function offerScope(answer: string, tours: readonly OfferTour[]): OfferScope {
  const single = tours.length === 1;
  let current: TourPrice | null = single ? tours[0]!.price : null;
  let mentionIndent = -1;

  /** Цена частей предложения; `continues` — можно ли ему говорить о туре выше. */
  const sentence = (text: string, mentions: ReadonlyArray<TourMention<OfferTour>>, continues: boolean): Segment[] => {
    if (mentions.length === 0) {
      const own = continues && !/«[^»]+»/.test(text);
      current = own ? (single ? tours[0]!.price : current) : null;
      return [{ start: 0, price: current }];
    }
    // Два тура на одном месте или внахлёст — непонятно, который из них назван.
    const priceOf = (start: number): TourPrice | null => {
      const here = mentions.filter((m) => mentions.some((x) => x.start === start && m.start < x.end && m.end > x.start));
      return here.length === 1 ? here[0]!.tour.price : null;
    };
    const starts = [...new Set(mentions.map((m) => m.start))];
    if (starts.length === 1) {
      current = priceOf(starts[0]!);
      return [{ start: 0, price: current }];
    }
    current = null;
    const segments: Segment[] = [{ start: 0, price: null }];
    starts.forEach((start, i) => {
      segments.push({ start, price: priceOf(start) });
      const next = starts[i + 1];
      if (next === undefined) return;
      const nameEnd = Math.max(...mentions.filter((m) => m.start === start).map((m) => m.end));
      const between = nameEnd < next ? text.slice(nameEnd, next) : '';
      const separator = [...between.matchAll(LIST_SEPARATOR)].pop();
      segments.push({ start: separator ? nameEnd + (separator.index ?? 0) : nameEnd, price: null });
    });
    return segments;
  };

  const lines: ScopedLine[] = answer.split('\n').map((line) => {
    if (!line.trim()) return { text: line, names: [], segments: [] };
    const mentions = mentionsInLine(line, tours);
    const item = LIST_ITEM.exec(line);
    const deeper = mentionIndent >= 0 && indentOf(line) > mentionIndent;
    let offset = 0;
    const segments = sentencePieces(line).flatMap((piece, i) => {
      const at = offset;
      offset += piece.length;
      if (i % 2 === 1) return [];
      const own = mentions.filter((m) => m.start >= at && m.start < at + piece.length)
        .map((m) => ({ ...m, start: m.start - at, end: m.end - at }));
      if (own.length > 0) mentionIndent = indentOf(line);
      const body = piece.slice(i === 0 ? (item ? item[0].length : indentOf(line)) : 0);
      const continues = PRICE_FIELD.test(body) || (i === 0 ? deeper || (single && !item) : single);
      return sentence(piece, own, continues).map((s) => ({ ...s, start: s.start + at }));
    });
    return { text: line, names: mentions, segments };
  });

  return {
    sumBacked: (line, start) => {
      const at = lines[line];
      if (!at) return false;
      const price = at.segments.reduce<TourPrice | null>((last, s) => (s.start <= start ? s.price : last), null);
      const from = Math.max(0, ...at.names.filter((n) => n.end <= start).map((n) => n.end));
      const to = Math.min(at.text.length, ...at.names.filter((n) => n.start > start).map((n) => n.start));
      return tourPriceBacks(price, at.text, start, from, to);
    },
    cuts: (line) => (lines[line]?.segments ?? []).map((s) => s.start).filter((start) => start > 0),
  };
}
