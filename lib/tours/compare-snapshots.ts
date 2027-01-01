/**
 * Снимки сравнения туров на устройстве — чтобы сравнение открывалось без сети.
 *
 * Без сети /catalog/compare раньше уводил на экран SOS: страница не
 * кэшировалась, а выбор в localStorage хранил только номера. Теперь при связи
 * страница сравнения и страница тура кладут сюда уже показанные клетки
 * таблицы (цена, длительность, сезон, что входит, оператор — только имя).
 * Без сети service worker отдаёт оболочку /catalog/compare, и таблица
 * собирается отсюда (components/tours/CompareOffline).
 *
 * Хранятся только публичные факты витрины, без чисел людей и размера группы.
 * Сервера и входа нет.
 */
import { logSwallowedFailure } from '@/lib/observability/swallowed';
import type { CompareColumn, CompareTableCell, CompareTableData, CompareTableRow } from '@/lib/tours/compare-page';

export const COMPARE_SNAPSHOTS_KEY = 'vedar_compare_snapshots';
/** Больше снимков не держим: старые по времени сохранения уходят первыми. */
export const COMPARE_SNAPSHOTS_MAX = 30;

export interface CompareSnapshotRow {
  key: string;
  heading: string;
  mark: string | null;
  note: string | null;
  same: boolean;
  cell: CompareTableCell;
}

export interface CompareSnapshot {
  column: CompareColumn;
  rows: CompareSnapshotRow[];
  /** Когда сохранено, ISO. */
  savedAt: string;
}

type Store = Record<string, CompareSnapshot>;

function readStore(): Store {
  try {
    const raw = window.localStorage.getItem(COMPARE_SNAPSHOTS_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Store = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      const s = v as Partial<CompareSnapshot> | null;
      if (s && s.column && Array.isArray(s.rows) && typeof s.savedAt === 'string' && Number(k) === s.column.id) out[k] = s as CompareSnapshot;
    }
    return out;
  } catch {
    return {};
  }
}

function writeStore(store: Store): void {
  try {
    const entries = Object.entries(store).sort((a, b) => b[1].savedAt.localeCompare(a[1].savedAt)).slice(0, COMPARE_SNAPSHOTS_MAX);
    window.localStorage.setItem(COMPARE_SNAPSHOTS_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch (err) {
    // Хранилище закрыто или полно — без сети сравнения просто не будет.
    logSwallowedFailure('compare-snapshots', 'запись снимков сравнения', err);
  }
}

function put(snaps: readonly CompareSnapshot[]): void {
  if (snaps.length === 0) return;
  const store = readStore();
  for (const s of snaps) store[String(s.column.id)] = s;
  writeStore(store);
}

/** Снимок из таблицы страницы сравнения: клетки каждого тура по строкам. */
export function snapshotsOfTable(data: CompareTableData, savedAt: string): CompareSnapshot[] {
  return data.columns.map((column, i) => ({
    column,
    savedAt,
    rows: data.rows.flatMap((r: CompareTableRow) => (r.cells[i]
      ? [{ key: String(r.key), heading: r.heading, mark: r.mark, note: r.note, same: r.same, cell: r.cells[i] }]
      : [])),
  }));
}

export function saveCompareTable(data: CompareTableData, now: Date = new Date()): void {
  put(snapshotsOfTable(data, now.toISOString()));
}

export function saveCompareSnapshot(snapshot: CompareSnapshot): void {
  put([snapshot]);
}

export function readCompareSnapshots(): Record<number, CompareSnapshot> {
  const store = readStore();
  return Object.fromEntries(Object.entries(store).map(([k, v]) => [Number(k), v]));
}

/**
 * Таблица из снимков для названных туров, в их порядке. Туры без снимка
 * названы отдельно. Отметки строк пересчитываются по сохранённым клеткам:
 * набор туров без сети может отличаться от того, при котором снимок сделан.
 */
export function tableFromSnapshots(
  ids: readonly number[],
  snaps: Readonly<Record<number, CompareSnapshot>>,
  opts: { hideNearestDate: boolean },
): { data: CompareTableData; missing: number[]; savedAt: Record<number, string> } {
  const have = ids.filter((id) => snaps[id]);
  const missing = ids.filter((id) => !snaps[id]);
  const order: string[] = [];
  for (const id of have) for (const r of snaps[id].rows) if (!order.includes(r.key)) order.push(r.key);
  const rows: CompareTableRow[] = order
    .filter((key) => !(opts.hideNearestDate && key === 'nearest_date'))
    .map((key) => {
      const found = have.map((id) => snaps[id].rows.find((r) => r.key === key));
      const first = found.find((r) => r) as CompareSnapshotRow;
      const cells = found.map((r) => r?.cell ?? { text: '—', items: null, missing: true });
      // Оператор: на странице клетка пустая, имя стоит в столбце — сравниваем имена.
      const words = key === 'operator'
        ? have.map((id) => snaps[id].column.operatorName ?? '')
        : cells.map((c) => (c.items ? c.items.join('|') : c.text));
      const allPresent = key === 'operator'
        ? words.every((w) => w !== '')
        : cells.every((c) => !c.missing);
      const same = allPresent && new Set(words).size === 1;
      const mixedPrice = key === 'price' && found.some((r) => r?.mark?.includes('за разное'));
      const mark = mixedPrice
        ? 'цена назначена за разное — напрямую не сравнить'
        : have.length < 2 || !allPresent ? null
        : same ? (key === 'operator' ? 'один оператор' : first.mark && /одинаков/.test(first.mark) ? first.mark : 'одинаково')
        : (key === 'operator' ? 'разные операторы' : first.mark && !/одинаков|один оператор|за разное/.test(first.mark) ? first.mark : 'отличается');
      return { key: key as CompareTableRow['key'], heading: first.heading, mark, note: first.note, same: mixedPrice ? false : same, cells };
    });
  return {
    data: { columns: have.map((id) => snaps[id].column), rows },
    missing,
    savedAt: Object.fromEntries(have.map((id) => [id, snaps[id].savedAt])),
  };
}
