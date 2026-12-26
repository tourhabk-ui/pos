/**
 * Загрузка списка в уже существующую запись: что изменилось и что менять нельзя.
 *
 * Ручная правка узнаётся по снимку последней загрузки (import_snapshot, 1593):
 * поле отличается от снимка — его правил человек, и загрузка его не трогает.
 * Снимка нет — неизвестно, что правлено, поэтому не трогается ничего (§4.0).
 *
 * Чего в списке не записано, то не стирает записанного: пустая дата в строке —
 * не повод убрать дату. Исключение — заголовок: прежний разбор ставил на его
 * место имя площадки, и «заголовок не записан» — это исправление.
 *
 * Модуль без базы: его читает и экран.
 */
import { platformLabel } from './platforms';
import type { ImportedPublication, PrPublicationStatus } from './publications-import';
import { utmKey, type UtmSet } from './utm-sets';

export const IMPORT_FIELDS = ['title', 'platform', 'platformLabel', 'status', 'date', 'url', 'canonicalUrl', 'utmSets'] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number];

export interface ImportValues {
  title: string | null;
  platform: string;
  /** Как площадка названа в списке. */
  platformLabel: string | null;
  status: string;
  date: string | null;
  url: string | null;
  canonicalUrl: string | null;
  utmSets: UtmSet[];
}

export interface FieldChange {
  field: ImportField;
  from: ImportValues[ImportField];
  to: ImportValues[ImportField];
  /** Поле правил человек: загрузка его не меняет. */
  manual: boolean;
}

export function importValues(r: ImportedPublication): ImportValues & { status: PrPublicationStatus } {
  return {
    title: r.title, platform: r.platform, platformLabel: r.platformLabel, status: r.status, date: r.publishedDate,
    url: r.url, canonicalUrl: r.canonicalUrl, utmSets: r.utmSets,
  };
}

function same(a: unknown, b: unknown): boolean {
  if (!Array.isArray(a) || !Array.isArray(b)) return (a ?? null) === (b ?? null);
  const keys = (v: UtmSet[]) => v.map(utmKey).sort().join('\u0001');
  return keys(a as UtmSet[]) === keys(b as UtmSet[]);
}

/**
 * Имя площадки — отдельное исправление, только когда его видно на экране: у
 * каталога и у площадки вне справочника. Меняется сама площадка — имя идёт с ней.
 */
const labelMatters = (now: ImportValues, next: ImportValues) => now.platform === next.platform
  && (next.platform === 'catalog' || platformLabel(next.platform, now.platformLabel) !== platformLabel(next.platform, next.platformLabel));

const empty = (v: unknown) => v === null || (Array.isArray(v) && v.length === 0);

/** Отличия списка от записи. Пустой ответ — менять нечего. */
export function importChanges(record: ImportedPublication, current: ImportValues, snapshot: Partial<ImportValues> | null): FieldChange[] {
  const next = importValues(record);
  return IMPORT_FIELDS.flatMap((field) => {
    if (same(current[field], next[field])) return [];
    if (field === 'platformLabel' && !labelMatters(current, next)) return [];
    if (empty(next[field]) && field !== 'title') return [];
    return [{ field, from: current[field], to: next[field], manual: snapshot === null || !same(snapshot[field], current[field]) }];
  });
}
