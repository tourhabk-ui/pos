import { priceNumber, priceUnitKnown, priceUnitWords } from '@/lib/tours/price-label';

/**
 * Примечание импорта (#3487) записало, что стояло в заголовке страницы
 * оператора на день переноса. Публичный MCP говорит о текущей странице тура
 * на Ведаре — по той же записанной единице цены, что показывают сайт и API.
 * Остальной текст примечания и сама запись в базе не меняются.
 */
const IMPORTED_TITLE_UNIT = /в заголовке страницы та же сумма стоит «[^»]+»/gi;

export function publicPriceNote(
  note: string | null | undefined,
  basePrice: string | number | null | undefined,
  priceUnit: string | null | undefined,
): string | null | undefined {
  if (!note) return note;
  return note.replace(IMPORTED_TITLE_UNIT, () => {
    const price = priceNumber(basePrice);
    if (price === null) return 'на странице этого тура на Ведаре цена сейчас не указана';
    if (!priceUnitKnown(priceUnit)) return 'на странице этого тура на Ведаре не указано, за что назначена цена';
    const noted = /^Цена (?:от )?(\d[\d\s\u00a0\u202f]*) ₽/.exec(note);
    const notedPrice = noted ? Number(noted[1]!.replace(/\s/g, '')) : null;
    const unit = priceUnitWords(priceUnit);
    return notedPrice === price
      ? `в заголовке страницы этого тура на Ведаре та же сумма стоит «${unit}»`
      : `на странице этого тура на Ведаре сейчас ${price.toLocaleString('ru-RU')} ₽ «${unit}»`;
  });
}
