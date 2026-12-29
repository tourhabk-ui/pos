/** История места: форма данных и слова о годе и источнике. Без базы — читает и браузер. */
import type { HistorySource } from '@/lib/history/sources';

export interface HistoryItem {
  id: string;
  /** Год наблюдения; null — не записан. До нашей эры — отрицательный. */
  observedYear: number | null;
  /** Когда автор был на Камчатке — для выписки, где год в тексте не назван. */
  observedPeriod: readonly [number, number] | null;
  /** Старые имена места из этой выписки: они есть в самой цитате. */
  oldNames: readonly string[];
  text: string;
  /** Дословная цитата книги или строка, собранная из записи базы. */
  verbatim: boolean;
  /** «Перевод Ведара с немецкого»; null — перевода нет. */
  translation: string | null;
  /** Оговорка о том, чьё это событие; null — оговаривать нечего. */
  note: string | null;
  source: { kind: HistorySource['kind']; author: string; title: string; publishedYear: number | null; edition: string | null; locator: string | null; url: string | null };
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

/** Год записи словами: названный в тексте, иначе годы, когда автор был на Камчатке. */
export function historyWhenWords(i: Pick<HistoryItem, 'observedYear' | 'observedPeriod'>): string {
  if (i.observedYear !== null || !i.observedPeriod) return historyYearWords(i.observedYear);
  const [from, to] = i.observedPeriod;
  return from === to ? historyYearWords(from) : `${from}–${to} гг.`;
}

/** Старое имя, по которому нашлось место, и год книги, где оно стоит. */
export interface OldName { name: string; year: number | null }

export function isOldName(v: unknown): v is OldName {
  return !!v && typeof v === 'object' && typeof (v as OldName).name === 'string';
}

/** Слово «старое» и год книги — чтобы имя не приняли за нынешнее. */
export function oldNameWords(o: OldName): string {
  return `«${o.name}» — старое имя${o.year === null ? '' : ` (книга ${o.year} г.)`}`;
}

export function historySourceWords(s: HistoryItem['source']): string {
  return [`${s.author}. ${s.title}`, s.publishedYear, s.edition, s.locator].filter(Boolean).join(', ');
}
