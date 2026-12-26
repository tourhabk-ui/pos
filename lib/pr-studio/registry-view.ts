/**
 * Вид реестра: отбор, сортировка и группы по площадкам. Чистые функции экрана.
 *
 * Чего не знаем — всегда внизу, в обе стороны сортировки: запись без даты не
 * «самая старая», а запись без меток — не «ноль переходов».
 */
import { shiftDate } from '@/lib/analytics/kamchatka-day';
import { platformLabel } from './platforms';
import type { Registry, RegistryRow } from './registry';

export const SORT_KEYS = ['date', 'platform', 'title', 'status', 'utm'] as const;
export type SortKey = (typeof SORT_KEYS)[number];
export interface Sort {
  key: SortKey;
  dir: 'asc' | 'desc';
}

/** Первое нажатие: свежее и большее — сверху, слова — по алфавиту. */
export const firstDir = (key: SortKey): Sort['dir'] => (key === 'date' || key === 'utm' ? 'desc' : 'asc');
export const nextSort = (now: Sort, key: SortKey): Sort =>
  now.key === key ? { key, dir: now.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: firstDir(key) };

/** Статусы по ходу дела: от замысла до выхода и архива. */
export const STATUS_ORDER = ['idea', 'draft', 'pending_approval', 'approved', 'scheduled', 'moderation', 'published', 'archived'];

export interface Filters {
  query: string;
  /** Пустая строка — любая. */
  platform: string;
  status: string;
  /** Число дней до сегодня; none — записи без даты; пусто — всё время. */
  period: '' | '7' | '30' | '90' | 'none';
}
export const NO_FILTERS: Filters = { query: '', platform: '', status: '', period: '' };

const plain = (s: string) => s.toLowerCase().replace(/ё/g, 'е');

export function filterRows(rows: readonly RegistryRow[], f: Filters, today: string): RegistryRow[] {
  const words = plain(f.query).split(/\s+/).filter(Boolean);
  const from = f.period === '' || f.period === 'none' ? null : shiftDate(today, 1 - Number(f.period));
  return rows.filter((r) => {
    if (f.platform && r.platform !== f.platform) return false;
    if (f.status && r.status !== f.status) return false;
    if (f.period === 'none' && r.date !== null) return false;
    if (from !== null && (r.date === null || r.date < from || r.date > today)) return false;
    const text = plain(`${r.title ?? ''} ${r.url ?? ''}`);
    return words.every((w) => text.includes(w));
  });
}

/** Переходы по ключам меток, каждый ключ — один раз. */
export type VisitTotals = ReadonlyMap<string, number>;
export const visitTotals = (visits: Registry['visits']): VisitTotals =>
  new Map(visits.map((v) => [v.key, v.days.reduce((n, d) => n + d.visits, 0)]));

/** Переходы нескольких публикаций: общие метки считаются один раз. null — ни у одной меток нет или переходы не прочитались. */
export function visitsOf(rows: readonly RegistryRow[], totals: VisitTotals): number | null {
  const tagged = rows.filter((r) => r.utmKeys !== null);
  if (tagged.length === 0) return null;
  return [...new Set(tagged.flatMap((r) => r.utmKeys ?? []))].reduce((n, k) => n + (totals.get(k) ?? 0), 0);
}

/** Публикации, у которых переходы общие с другой записью. */
export function sharedIds(rows: readonly RegistryRow[]): Set<number> {
  const byKey = new Map<string, number[]>();
  for (const r of rows) for (const k of r.utmKeys ?? []) byKey.set(k, [...(byKey.get(k) ?? []), r.id]);
  return new Set([...byKey.values()].filter((ids) => ids.length > 1).flat());
}

type Value = string | number | null;

function compare(a: Value, b: Value, dir: Sort['dir']): number {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
  const n = typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b), 'ru');
  return dir === 'asc' ? n : -n;
}

const rank = (status: string) => { const i = STATUS_ORDER.indexOf(status); return i < 0 ? null : i; };
const nameOf = (r: RegistryRow) => platformLabel(r.platform, r.platformLabel);

export function sortRows(rows: readonly RegistryRow[], sort: Sort, totals: VisitTotals): RegistryRow[] {
  const value = (r: RegistryRow): Value => {
    if (sort.key === 'date') return r.date;
    if (sort.key === 'platform') return nameOf(r);
    if (sort.key === 'title') return r.title;
    if (sort.key === 'status') return rank(r.status);
    return visitsOf([r], totals);
  };
  // Равные — свежие сверху, чтобы порядок не прыгал.
  return [...rows].sort((a, b) => compare(value(a), value(b), sort.dir) || compare(a.date, b.date, 'desc') || b.id - a.id);
}

export interface Group {
  platform: string;
  label: string;
  rows: RegistryRow[];
  visits: number | null;
}

/** Группы и записи внутри — одной сортировкой: группу по дате ведёт её крайняя запись, по публикациям — их число. */
export function groupRows(rows: readonly RegistryRow[], sort: Sort, totals: VisitTotals): Group[] {
  const by = new Map<string, RegistryRow[]>();
  for (const r of sortRows(rows, sort, totals)) by.set(r.platform, [...(by.get(r.platform) ?? []), r]);
  const groups = [...by].map(([platform, own]) => ({
    platform, rows: own, visits: visitsOf(own, totals),
    label: platformLabel(platform, own.find((r) => r.platformLabel)?.platformLabel ?? null),
  }));
  const value = (g: Group): Value => {
    if (sort.key === 'date') return g.rows[0].date;
    if (sort.key === 'title') return g.rows.length;
    if (sort.key === 'status') return rank(g.rows[0].status);
    return sort.key === 'utm' ? g.visits : g.label;
  };
  return groups.sort((a, b) => compare(value(a), value(b), sort.dir) || a.label.localeCompare(b.label, 'ru'));
}
