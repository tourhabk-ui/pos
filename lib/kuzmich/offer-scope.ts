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
 *  - между двумя названиями суммы нет («А» и «Б» — 5 000 ₽») — сумма обещана
 *    обоим и верна, только если такова цена каждого;
 *  - не назван ни один — цену наследуют только строка «Цена: …» под туром и
 *    подпункт с отступом. Обычная фраза говорит о чём угодно; исключение —
 *    ответ, где назван один тур.
 * Непонятно, о каком туре речь, — опоры нет, и сторож говорит «не
 * подтверждаю».
 *
 * Чистый модуль. Сторож: tests/unit/offer-scope.test.ts.
 */
import { mentionsInLine, type NamedTourRef, type TourMention } from '@/lib/kuzmich/answer-tour-cards';
import { tourPriceBacks, tourPriceWords, type TourPrice } from '@/lib/kuzmich/tour-price';

/** Названный тур и его цена из каталога. Цены нет — null. */
export interface OfferTour extends NamedTourRef {
  price: TourPrice | null;
}

/**
 * Подтверждена ли сумма; `own` — единственный названный здесь тур с известной ценой: ею сумму и
 * заменяют. `atName` — сумма стоит сразу за его названием, то есть сказана как его цена.
 */
export interface SumCheck { backed: boolean; own: { amount: number; words: string; atName: boolean } | null }

export interface OfferScope {
  /** Сумма, начинающаяся в этом месте строки, — цена тура, о котором здесь речь? */
  sumAt: (line: number, start: number) => SumCheck;
  /** Туры, о которых речь в этом месте строки; `null` в списке — тур назван, но не узнан. */
  toursAt: (line: number, start: number) => ReadonlyArray<OfferTour | null>;
  /** В строке назван тур из каталога. */
  namesTour: (line: number) => boolean;
  /** Где в строке начинается речь о другом туре: здесь предложение режется на части. */
  cuts: (line: number) => readonly number[];
}

/** `tours` — все туры, к которым относится сумма в этом месте; пусто или null — непонятно, к каким. */
interface Segment { start: number; tours: ReadonlyArray<OfferTour | null> }
/** Кусок строки: начало его предложения и назван ли в предложении тур. */
interface Placed extends Segment { from: number; named: boolean }
interface ScopedLine { text: string; names: ReadonlyArray<{ start: number; end: number }>; segments: Placed[] }

const LIST_ITEM = /^(\s*)(?:[-•–*]|\d+[.)])\s+/;
/** Цена тура под его названием: «Цена: 9 000 ₽», «Цена за человека — …», «Стоит 9 000 ₽». */
const PRICE_FIELD = /^(?:цен[аы]|стоимость|стоит)(?:\s+(?:тура|(?:за|с|на)\s+[а-яё]+))?\s*(?:[:—–-]|(?:от\s+)?\d)/i;
/** Между названием и суммой — только знаки и слова цены: «» — 9 000 ₽», «» стоит от 9 000 ₽». */
const PRICE_AT_NAME = /^(?:[^\p{L}\d]|(?<!\p{L})(?:стоит|стоимость|цена|от|около|примерно|за|по)(?!\p{L}))*$/iu;
const indentOf = (line: string): number => /^\s*/.exec(line)![0].length;

/** Предложения строки и разделители между ними: чётные части — предложения. «12,5 тыс. с человека», «на 28 дек. есть места» — одно. */
export function sentencePieces(line: string): string[] {
  return line.split(/(?:(?<=[.!?])(?!(?<=(?:тыс|\d\s?т|янв|февр?|мар|апр|июн|июл|авг|сент?|окт|нояб?|дек|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec)\.)[ \t]+[^А-ЯЁA-Z])(?=[ \t])|(?<=[。！？])(?=[^\s」”』]))([ \t]*)/);
}

/** Разделитель перечисления: «,», «;», «и», «а», «или». */
const LIST_SEPARATOR = /[,;]|\s(?:и|а|или|либо)(?=\s)/g;

export function offerScope(answer: string, tours: readonly OfferTour[]): OfferScope {
  const single = tours.length === 1;
  const only = single ? tours : [];
  let current: ReadonlyArray<OfferTour | null> = only;
  let mentionIndent = -1;

  /** Туры частей предложения; `continues` — можно ли ему говорить о туре выше. */
  const sentence = (text: string, mentions: ReadonlyArray<TourMention<OfferTour>>, continues: boolean): Segment[] => {
    if (mentions.length === 0) {
      const own = continues && !/«[^»]+»/.test(text);
      current = own ? (single ? only : current) : [];
      return [{ start: 0, tours: current }];
    }
    // Два тура на одном месте или внахлёст — непонятно, который из них назван.
    const tourAt = (start: number): OfferTour | null => {
      const here = mentions.filter((m) => mentions.some((x) => x.start === start && m.start < x.end && m.end > x.start));
      return here.length === 1 ? here[0]!.tour : null;
    };
    const starts = [...new Set(mentions.map((m) => m.start))];
    if (starts.length === 1) {
      current = [tourAt(starts[0]!)];
      return [{ start: 0, tours: current }];
    }
    current = [];
    const segments: Segment[] = [{ start: 0, tours: [] }];
    let shared: Array<OfferTour | null> = [];
    starts.forEach((start, i) => {
      shared = [...shared, tourAt(start)];
      segments.push({ start, tours: shared });
      const next = starts[i + 1];
      if (next === undefined) return;
      const nameEnd = Math.max(...mentions.filter((m) => m.start === start).map((m) => m.end));
      const between = nameEnd < next ? text.slice(nameEnd, next) : '';
      if (/₽|руб/i.test(between)) shared = [];
      const separator = [...between.matchAll(LIST_SEPARATOR)].pop();
      segments.push({ start: separator ? nameEnd + (separator.index ?? 0) : nameEnd, tours: [] });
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
      return sentence(piece, own, continues).map((s) => ({ ...s, start: s.start + at, from: at, named: own.length > 0 }));
    });
    return { text: line, names: mentions, segments };
  });

  return {
    toursAt: (line, start) => lines[line]?.segments.filter((s) => s.start <= start).pop()?.tours ?? [],
    sumAt: (line, start) => {
      const at = lines[line];
      const here = at?.segments.filter((s) => s.start <= start).pop();
      if (!at || !here || here.tours.length === 0) return { backed: false, own: null };
      const ends = at.names.filter((n) => n.start >= here.from && n.end <= start).map((n) => n.end);
      const from = Math.max(here.from, ...ends);
      const to = Math.min(at.text.length, ...at.names.filter((n) => n.start > start).map((n) => n.start));
      const only = here.tours.length === 1 && here.named ? here.tours[0] : null;
      return {
        backed: here.tours.every((tour) => tour !== null && tourPriceBacks(tour.price, at.text, start, from, to)),
        own: only?.price ? {
          amount: only.price.amount,
          words: tourPriceWords(only.price),
          atName: ends.length > 0 && PRICE_AT_NAME.test(at.text.slice(from, start)),
        } : null,
      };
    },
    namesTour: (line) => (lines[line]?.names.length ?? 0) > 0,
    cuts: (line) => (lines[line]?.segments ?? []).map((s) => s.start).filter((start) => start > 0),
  };
}
