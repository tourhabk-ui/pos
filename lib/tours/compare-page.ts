/**
 * Страница сравнения туров /catalog/compare (#5021): адрес, разбор адреса и
 * таблица для человека. Чистый модуль, без базы.
 *
 * Таблица строится из тех же строк, что ответ compare_tours
 * (comparisonLine, lib/tours/compare-render), и держит то же правило (§0):
 * факты рядом, порядок — какой выбрал человек, «лучшего» нет.
 */
import { COMPARE_MAX_TOURS, type Criterion } from '@/lib/tours/compare-input';
import { comparisonLine, type CompareRow } from '@/lib/tours/compare-render';
import { operatorPagePath } from '@/lib/operators/page-link';
import { tourPath } from '@/lib/tours/tour-url';

/** Больше стольких людей итог не считается — тот же предел, что у инструмента. */
export const COMPARE_MAX_PEOPLE = 30;

/** Адрес сравнения: туры в порядке выбора. */
export function comparePath(ids: readonly number[], people: number | null = null): string {
  return `/catalog/compare?ids=${ids.join(',')}${people ? `&people=${people}` : ''}`;
}

type Param = string | string[] | undefined;
const first = (v: Param): string => (Array.isArray(v) ? v[0] : v) ?? '';

/** Номера из адреса: без повторов и мусора; лишние сверх четырёх названы отдельно. */
export function parseCompareIds(raw: Param): { ids: number[]; extra: number } {
  const all = [...new Set(
    first(raw).split(',').map((x) => x.trim()).filter((x) => /^\d{1,9}$/.test(x)).map(Number).filter((n) => n > 0),
  )];
  return { ids: all.slice(0, COMPARE_MAX_TOURS), extra: Math.max(0, all.length - COMPARE_MAX_TOURS) };
}

export function parseComparePeople(raw: Param): number | null {
  const s = first(raw).trim();
  const n = /^\d{1,2}$/.test(s) ? Number(s) : 0;
  return n >= 1 && n <= COMPARE_MAX_PEOPLE ? n : null;
}

/**
 * Строки страницы. Строки «Группа» нет: размер группы на страницах тура не
 * показывается (правило владельца 07.11 и 04.12).
 */
export const COMPARE_PAGE_LINES: readonly Criterion[] = [
  'price', 'nearest_date', 'duration', 'difficulty', 'season', 'included', 'not_included',
  'pickup', 'program', 'cancellation', 'operator',
];

export interface CompareColumn {
  id: number;
  title: string;
  href: string;
  photo: string | null;
  operatorName: string | null;
  operatorHref: string | null;
}

export interface CompareTableCell {
  text: string;
  items: string[] | null;
  /** Значение не записано или не прочиталось — печатается приглушённо. */
  missing: boolean;
}

export interface CompareTableRow {
  key: Criterion;
  heading: string;
  /** «отличается», «одинаково»…; null — сравнить нечего, это видно из клеток. */
  mark: string | null;
  /** Оговорка к строке: чего в числе нет. */
  note: string | null;
  /** Клетки совпадают целиком, вместе с оговорками: строку прячет «Только отличия». */
  same: boolean;
  cells: CompareTableCell[];
}

export interface CompareTableData {
  columns: CompareColumn[];
  rows: CompareTableRow[];
}

export function compareTable(
  rows: readonly CompareRow[],
  opts: { people: number | null; today: string; photos: ReadonlyMap<number, string> },
): CompareTableData {
  return {
    columns: rows.map(({ facts: f }) => ({
      id: f.id,
      title: f.title,
      href: tourPath(f),
      photo: opts.photos.get(f.id) ?? null,
      operatorName: f.operator_name,
      operatorHref: operatorPagePath({ slug: f.operator_slug, is_public: f.operator_public }),
    })),
    rows: COMPARE_PAGE_LINES.map((criterion) => {
      const l = comparisonLine(criterion, { rows, people: opts.people, today: opts.today, base: '' });
      const words = l.cells.map(({ cell }) => cell.page ?? cell.text);
      const sameKey = l.cells.every((c) => c.cell.key !== null) && new Set(l.cells.map((c) => c.cell.key)).size === 1;
      const same = sameKey && new Set(words).size === 1;
      return {
        key: criterion,
        heading: l.pageHeading ?? l.heading,
        // Итог один, а дата или цена тура рядом с ним разные: «одинаково» было бы неправдой.
        mark: sameKey && !same ? null : l.pageMark,
        note: l.pageNote ?? null,
        same,
        cells: l.cells.map(({ cell }, i) => ({
          text: words[i],
          items: cell.items ?? null,
          missing: cell.key === null,
        })),
      };
    }),
  };
}
