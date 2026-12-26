'use client';

/** Список реестра: группы по площадкам или общий, таблицей на компьютере и карточками на телефоне. */
import { ChevronRight } from 'lucide-react';
import { platformLabel } from '@/lib/pr-studio/platforms';
import type { RegistryRow } from '@/lib/pr-studio/registry';
import { visitsOf, type Group, type Sort, type SortKey, type VisitTotals } from '@/lib/pr-studio/registry-view';
import { CARD } from './_ui';
import { dateWords, linkText, num, publicationsWord, statusWord } from './_words';

export interface ListProps {
  /** null — общий список без групп. */
  groups: Group[] | null;
  rows: RegistryRow[];
  openGroups: ReadonlySet<string>;
  onToggle: (platform: string) => void;
  sort: Sort;
  onSort: (key: SortKey) => void;
  totals: VisitTotals;
  shared: ReadonlySet<number>;
  utmRead: boolean;
  windowDays: number;
}

function visitsCell(r: RegistryRow, p: ListProps): string {
  if (r.utmSets.length === 0) return 'меток нет';
  if (!p.utmRead) return 'не прочитано';
  return `${num(visitsOf([r], p.totals) ?? 0)}${p.shared.has(r.id) ? ' — метки общие с другой публикацией' : ''}`;
}

function groupVisits(g: Group, p: ListProps): string {
  if (g.rows.every((r) => r.utmSets.length === 0)) return 'меток нет';
  return p.utmRead ? num(g.visits ?? 0) : 'не прочитано';
}

function Title({ r }: { r: RegistryRow }) {
  const link = 'font-semibold text-[var(--accent)] underline';
  const campaigns = [...new Set(r.utmSets.map((s) => s.campaign).filter((c) => c !== null))];
  return (
    <>
      {r.url
        ? <a href={r.url} target="_blank" rel="noopener noreferrer" className={`${link} ${r.title ? 'break-words' : 'break-all'}`}>{r.title ?? linkText(r.url)}</a>
        : <span className="font-semibold">{r.title ?? r.platformLabel ?? 'Без адреса'}</span>}
      {!r.title && <span className="block text-[var(--text-secondary)]">заголовок не записан</span>}
      {/* В «Каталогах» площадка общая, а сам каталог назван в списке. */}
      {r.platform === 'catalog' && r.platformLabel && <span className="block text-[var(--text-secondary)]">{r.platformLabel}</span>}
      {campaigns.length > 0 && <span className="block break-words text-[var(--text-secondary)]">{campaigns.length === 1 ? 'кампания' : 'кампании'}: {campaigns.join(', ')}</span>}
    </>
  );
}

const TOGGLE = 'flex min-h-[44px] w-full items-center gap-3 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]';
const Arrow = ({ open }: { open: boolean }) => <ChevronRight aria-hidden="true" className={`h-5 w-5 shrink-0 text-[var(--text-secondary)] transition-transform duration-200 ${open ? 'rotate-90' : ''}`} />;

function Card({ r, p }: { r: RegistryRow; p: ListProps }) {
  return (
    <li className={`${CARD} space-y-2 p-4 text-sm`}>
      <p className="tabular-nums text-[var(--text-secondary)]">{dateWords(r.status, r.date)} · {platformLabel(r.platform, r.platformLabel)} · {statusWord(r.status)}</p>
      <div><Title r={r} /></div>
      <p className="tabular-nums">UTM-переходы за {p.windowDays} дн.: {visitsCell(r, p)}</p>
    </li>
  );
}

export function MobileList(p: ListProps) {
  if (!p.groups) return <ul aria-label="Публикации списком" className="space-y-3 md:hidden">{p.rows.map((r) => <Card key={r.id} r={r} p={p} />)}</ul>;
  return (
    <ul aria-label="Публикации по площадкам" className="space-y-3 md:hidden">
      {p.groups.map((g) => {
        const open = p.openGroups.has(g.platform);
        return (
          <li key={g.platform}>
            <button type="button" aria-expanded={open} onClick={() => p.onToggle(g.platform)} className={`${CARD} ${TOGGLE} p-4`}>
              <Arrow open={open} />
              <span className="min-w-0">
                <span className="block font-semibold">{g.label}</span>
                <span className="block text-sm tabular-nums text-[var(--text-secondary)]">{publicationsWord(g.rows.length)} · UTM-переходы: {groupVisits(g, p)}</span>
              </span>
            </button>
            {open && <ul aria-label={g.label} className="mt-3 space-y-3 pl-3">{g.rows.map((r) => <Card key={r.id} r={r} p={p} />)}</ul>}
          </li>
        );
      })}
    </ul>
  );
}

const COLUMNS: ReadonlyArray<{ key: SortKey; label: string }> = [
  { key: 'date', label: 'Дата' }, { key: 'platform', label: 'Площадка' }, { key: 'title', label: 'Публикация' }, { key: 'status', label: 'Статус' }, { key: 'utm', label: 'UTM-переходы' },
];

function Row({ r, p }: { r: RegistryRow; p: ListProps }) {
  return (
    <tr className="border-b border-[var(--border)] align-top">
      <td className="whitespace-nowrap px-4 py-3 tabular-nums">{dateWords(r.status, r.date)}</td>
      <td className="px-4 py-3">{platformLabel(r.platform, r.platformLabel)}</td>
      <td className="px-4 py-3"><Title r={r} /></td>
      <td className="px-4 py-3">{statusWord(r.status)}</td>
      <td className="px-4 py-3 tabular-nums">{visitsCell(r, p)}</td>
    </tr>
  );
}

export function DesktopTable(p: ListProps) {
  return (
    <div className={`${CARD} hidden overflow-x-auto md:block`}>
      <table className="w-full min-w-[760px] border-collapse text-left text-sm">
        <caption className="sr-only">Публикации с переходами по UTM за {p.windowDays} дней</caption>
        <thead>
          <tr className="border-b border-[var(--border)] text-[var(--text-secondary)]">
            {COLUMNS.map((c) => {
              const on = p.sort.key === c.key;
              return (
                <th key={c.key} scope="col" aria-sort={on ? (p.sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'} className="px-4 font-semibold">
                  <button type="button" onClick={() => p.onSort(c.key)} className={`inline-flex min-h-[44px] items-center gap-1 whitespace-nowrap text-left font-semibold hover:text-[var(--text-primary)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)] ${on ? 'text-[var(--text-primary)]' : ''}`}>
                    {c.label}{c.key === 'utm' ? ` за ${p.windowDays} дн.` : ''}
                    <span aria-hidden="true" className="w-3">{on ? (p.sort.dir === 'asc' ? '↑' : '↓') : ''}</span>
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        {!p.groups && <tbody>{p.rows.map((r) => <Row key={r.id} r={r} p={p} />)}</tbody>}
        {p.groups?.map((g) => {
          const open = p.openGroups.has(g.platform);
          return (
            <tbody key={g.platform}>
              <tr className="border-b border-[var(--border)] bg-[var(--bg-primary)]">
                <th scope="rowgroup" colSpan={4} className="px-4 font-normal">
                  <button type="button" aria-expanded={open} onClick={() => p.onToggle(g.platform)} className={TOGGLE}>
                    <Arrow open={open} />
                    <span className="font-semibold">{g.label}</span>
                    <span className="tabular-nums text-[var(--text-secondary)]">{publicationsWord(g.rows.length)}</span>
                  </button>
                </th>
                <td className="px-4 font-semibold tabular-nums">{groupVisits(g, p)}</td>
              </tr>
              {open && g.rows.map((r) => <Row key={r.id} r={r} p={p} />)}
            </tbody>
          );
        })}
      </table>
    </div>
  );
}
