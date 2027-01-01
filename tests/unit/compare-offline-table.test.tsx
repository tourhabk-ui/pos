// @vitest-environment jsdom
/** Снимки сравнения на устройстве и таблица из них без сети. */
import { afterEach, describe, expect, it } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: () => undefined, push: () => undefined }) }));
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import {
  COMPARE_SNAPSHOTS_KEY, readCompareSnapshots, saveCompareTable, tableFromSnapshots,
} from '@/lib/tours/compare-snapshots';
import { CompareOffline, OFFLINE_BANNER } from '@/components/tours/CompareOffline';
import type { CompareTableData } from '@/lib/tours/compare-page';

const cell = (text: string, missing = false) => ({ text, items: null, missing });
const data: CompareTableData = {
  columns: [
    { id: 61, title: 'Мутновский на джипе', href: '/catalog/tours/61', photo: null, operatorName: 'Альфа', operatorHref: null },
    { id: 70, title: 'Мутновский пешком', href: '/catalog/tours/70', photo: null, operatorName: 'Бета', operatorHref: null },
  ],
  rows: [
    { key: 'price', heading: 'Цена', mark: 'отличается', note: null, same: false, cells: [cell('15 000 ₽ за человека'), cell('9 000 ₽ за человека')] },
    { key: 'nearest_date', heading: 'Ближайшая свободная дата', mark: null, note: null, same: false, cells: [cell('19 июля 2027'), cell('даты не записаны')] },
    { key: 'operator', heading: 'Оператор', mark: 'разные операторы', note: null, same: false, cells: [cell(''), cell('')] },
  ],
};

afterEach(() => { cleanup(); window.localStorage.clear(); });

describe('снимки сравнения', () => {
  it('таблица сохраняется по турам и собирается обратно в порядке запроса, без ближайшей даты', () => {
    saveCompareTable(data, new Date('2027-01-01T00:00:00Z'));
    const snaps = readCompareSnapshots();
    expect(Object.keys(snaps).map(Number).sort()).toEqual([61, 70]);
    const t = tableFromSnapshots([70, 61, 99], snaps, { hideNearestDate: true });
    expect(t.data.columns.map((c) => c.id)).toEqual([70, 61]);
    expect(t.missing).toEqual([99]);
    expect(t.data.rows.map((r) => r.key)).toEqual(['price', 'operator']);
    expect(t.data.rows[0].cells.map((c) => c.text)).toEqual(['9 000 ₽ за человека', '15 000 ₽ за человека']);
    expect(window.localStorage.getItem(COMPARE_SNAPSHOTS_KEY)).not.toMatch(/чел\.|проверен платформой|ИНН/);
  });

  it('оболочка без сети показывает плашку и таблицу из сохранённого', async () => {
    saveCompareTable(data);
    window.history.replaceState(null, '', '/catalog/compare?ids=61,70');
    const meta = document.createElement('meta');
    meta.name = 'vedar-offline-shell';
    document.head.appendChild(meta);
    render(<CompareOffline />);
    await waitFor(() => expect(screen.getByText(OFFLINE_BANNER)).toBeTruthy());
    expect(screen.getByRole('table').textContent).toContain('15 000 ₽ за человека');
    expect(document.body.textContent).not.toContain('Ближайшая свободная дата19');
    meta.remove();
  });
});
