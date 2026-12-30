/**
 * История места в разметке TouristAttraction (#4783) — из того же массива, что
 * видимый блок карточки. Дословная выписка книги — `Quotation`; строка,
 * собранная из записи базы, цитатой не называется — `CreativeWork`.
 */
import type { PlaceHistory } from '@/lib/history/words';

export function historyJsonLd(history: PlaceHistory | null | undefined): { subjectOf?: Record<string, unknown>[] } {
  if (history?.state !== 'ok') return {};
  return {
    subjectOf: history.items.map((i) => ({
      '@type': i.verbatim ? 'Quotation' : 'CreativeWork',
      text: i.text,
      inLanguage: 'ru',
      // Год до нашей эры в ISO 8601 сдвинут на единицу — не пишем, чем писать неверный.
      ...(i.observedYear !== null && i.observedYear > 0 ? { temporalCoverage: String(i.observedYear).padStart(4, '0') } : {}),
      ...(i.observedYear === null && i.observedPeriod ? { temporalCoverage: i.observedPeriod.join('/') } : {}),
      ...(i.source.url ? { url: i.source.url } : {}),
      isPartOf: {
        '@type': i.source.kind === 'book' ? 'Book' : 'Dataset',
        name: i.source.title,
        author: { '@type': i.source.kind === 'book' ? 'Person' : 'Organization', name: i.source.author },
        ...(i.source.publishedYear ? { datePublished: String(i.source.publishedYear) } : {}),
      },
    })),
  };
}
