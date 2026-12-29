/** История места: форма данных и слова о годе и источнике. Без базы — читает и браузер. */
import type { HistorySource } from '@/lib/history/sources';

export interface HistoryItem {
  id: string;
  /** Год наблюдения; null — не записан. До нашей эры — отрицательный. */
  observedYear: number | null;
  text: string;
  /** Дословная цитата книги или строка, собранная из записи базы. */
  verbatim: boolean;
  /** «Перевод Ведара с немецкого»; null — перевода нет. */
  translation: string | null;
  /** Оговорка о том, чьё это событие; null — оговаривать нечего. */
  note: string | null;
  source: { kind: HistorySource['kind']; author: string; title: string; publishedYear: number | null; locator: string | null; url: string | null };
}

export type PlaceHistory =
  | { state: 'ok'; items: HistoryItem[]; total: number; currentYear: number }
  | { state: 'empty' }
  | { state: 'failed' };

/** «1737 г.», «3950 г. до н. э.», «год не записан». */
export function historyYearWords(year: number | null): string {
  if (year === null) return 'Год не записан';
  return year < 0 ? `${-year} г. до н. э.` : `${year} г.`;
}

export function historySourceWords(s: HistoryItem['source']): string {
  return [`${s.author}. ${s.title}`, s.publishedYear, s.locator].filter(Boolean).join(', ');
}
