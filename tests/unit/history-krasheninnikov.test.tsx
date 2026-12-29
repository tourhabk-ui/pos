/**
 * Крашенинников о местах каталога (#4781) и старые имена мест (#4784).
 *
 * Отрывки лежат в двух файлах: content/history/krasheninnikov-1755.json (абзац
 * книги и отрывок из него) и миграция 1628. Здесь держится связка: отрывок
 * дословно стоит в абзаце, а в миграцию он попал без изменений. Что строки
 * легли в базу и нашлись поиском — tests/integration/public-tour-gate.pg.test.ts.
 */
import { readFileSync } from 'node:fs';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const { apiQuery, txQuery, poolQuery } = vi.hoisted(() => ({ apiQuery: vi.fn(), txQuery: vi.fn(), poolQuery: vi.fn() }));
vi.mock('@/lib/db-pool', () => ({ pool: { query: (...a: unknown[]) => poolQuery(...a) } }));
vi.mock('@/lib/database', () => ({
  query: (...a: unknown[]) => apiQuery(...a),
  transaction: async (cb: (c: { query: typeof txQuery }) => Promise<unknown>) => cb({ query: txQuery }),
}));
vi.mock('@/lib/auth/middleware', () => ({ requireAdmin: vi.fn(async () => ({ userId: '11111111-2222-3333-4444-555555555555' })) }));
vi.mock('@/components/auth/Protected', () => ({ Protected: ({ children }: { children: React.ReactNode }) => <>{children}</> }));

import { NextRequest } from 'next/server';
import { batchBlocker } from '@/lib/history/attestations';
import { distinctSignalKinds, MIN_SIGNAL_KINDS, parseSignals } from '@/lib/history/signals';
import { historySource, sourceAllowsApproval } from '@/lib/history/sources';
import { oldNameWords } from '@/lib/history/words';
import { composePlaceInfo } from '@/lib/kuzmich/place-info-tool';
import HistoryReviewClient from '@/app/hub/admin/history/_HistoryReviewClient';

interface Passage {
  placeId: string; placeName: string; locator: string; quote: string; paragraph: string;
  observedYear: number | null; nameInSource: string; oldNames: string[]; signals: unknown[];
}
const FILE = JSON.parse(readFileSync('content/history/krasheninnikov-1755.json', 'utf8')) as { sourceKey: string; url: string; passages: Passage[] };
const SQL = readFileSync('migrations/1628_krasheninnikov_history_passages.sql', 'utf8');
const KEY = 'krasheninnikov-1755';

afterEach(cleanup);

describe('отрывки книги', () => {
  it('не меньше десяти мест, у каждого от одного до трёх отрывков', () => {
    const perPlace = new Map<string, number>();
    for (const p of FILE.passages) perPlace.set(p.placeId, (perPlace.get(p.placeId) ?? 0) + 1);
    expect(perPlace.size).toBeGreaterThanOrEqual(10);
    for (const [id, n] of perPlace) expect(n, id).toBeLessThanOrEqual(3);
  });

  it('отрывок дословно стоит в абзаце книги и так же записан в миграции', () => {
    for (const p of FILE.passages) {
      expect(p.paragraph, p.locator).toContain(p.quote);
      expect(SQL, p.locator).toContain(`'${p.quote}'`);
      expect(SQL, p.locator).toContain(`'${p.locator}'`);
    }
    expect((SQL.match(/^ {2}\('/gm) ?? []).length).toBe(FILE.passages.length);
  });

  it('примечаний издания 1949 года в отрывках нет', () => {
    for (const p of FILE.passages) expect(p.quote + p.paragraph, p.locator).not.toMatch(/[{}]|Л\. Б\.|\[\d+\]|Ред\./);
  });

  it('у каждого два признака разного рода; год — только названный в тексте; старое имя — из отрывка', () => {
    for (const p of FILE.passages) {
      expect(distinctSignalKinds(parseSignals(p.signals)), p.locator).toBeGreaterThanOrEqual(MIN_SIGNAL_KINDS);
      if (p.observedYear !== null) expect(p.quote + p.paragraph + p.locator, p.locator).toContain(String(p.observedYear));
      expect(p.observedYear, p.locator).not.toBe(1755);
      for (const n of p.oldNames) expect(p.quote, p.locator).toContain(n);
    }
  });

  it('право на книгу проверено, адрес текста записан; книги с непрочитанными условиями и словарь — нет', () => {
    expect(sourceAllowsApproval(KEY)).toBe(true);
    expect(historySource(KEY)!.scans).toContain(FILE.url);
    for (const k of ['steller-1774', 'ditmar-1901', 'cook-king-1784', 'laperouse-1797', 'brockhaus-efron']) expect(sourceAllowsApproval(k), k).toBe(false);
  });
});

describe('книгу одобряют по одному отрывку', () => {
  const row = (id: string, source_key: string) => ({ id, source_key, status: 'pending', match_signals: [{ kind: 'name', detail: 'а' }, { kind: 'bearing', detail: 'б' }] });
  const post = async (rows: ReturnType<typeof row>[], action: string) => {
    txQuery.mockReset().mockResolvedValueOnce({ rows }).mockResolvedValueOnce({ rowCount: rows.length });
    const { POST } = await import('@/app/api/admin/history-attestations/review/route');
    return POST(new NextRequest('https://x.test/api', { method: 'POST', body: JSON.stringify({ ids: rows.map((r) => Number(r.id)), action }) }));
  };

  it('два отрывка разом — отказ с причиной; один — да; извержения пачкой — да; отклонить «не наше место» можно пачкой', async () => {
    const refused = await post([row('1', KEY), row('2', KEY)], 'approve');
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as { problems: Array<{ reason: string }> }).problems[0]!.reason).toContain('отдельно');
    expect((await post([row('1', KEY)], 'approve')).status).toBe(200);
    expect((await post([row('1', 'gvp-votw'), row('2', 'gvp-votw')], 'approve')).status).toBe(200);
    expect((await post([row('1', KEY), row('2', KEY)], 'unmatched')).status).toBe(200);
    expect(batchBlocker([{ source_key: 'gvp-votw' }, { source_key: KEY }])).not.toBeNull();
  });

  it('экран: книга — отдельной карточкой, без кнопки «одобрить все», с местом в книге и старым именем', async () => {
    const item = (o: Record<string, unknown>) => ({
      id: '1', placeId: 'p', placeName: 'Озеро Пробное', sourceKey: KEY, sourceTitle: 'Описание земли Камчатки', locator: 'часть первая, глава 2',
      sourceVersion: null, scanUrl: null, originalText: 'о', translatedText: null, model: null, line: 'отрывок книги', observedYear: null,
      nameInSource: 'Пробное', oldNames: ['Колкокро'], signals: [], status: 'pending', rejectReason: null, blocker: null, isBook: true, ...o,
    });
    const items = [item({}), item({ id: '2', sourceKey: 'gvp-votw', line: 'извержение', isBook: false, oldNames: [] })];
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ success: true, data: { items, counts: [], truncated: false } }))));
    const { container } = render(<HistoryReviewClient />);
    await waitFor(() => expect(screen.getByText('отрывок книги')).toBeTruthy());
    const [book, eruptions] = [...container.querySelectorAll('section')];
    expect(container.querySelectorAll('section')).toHaveLength(2);
    expect(book!.textContent).not.toContain('Одобрить все');
    expect(book!.textContent).toContain('одобряют по одному');
    expect(book!.textContent).toContain('часть первая, глава 2');
    expect(book!.textContent).toContain('«Колкокро»');
    expect(eruptions!.textContent).toContain('Одобрить все, что можно (1)');
    vi.unstubAllGlobals();
  });
});

describe('старое имя подписано как старое', () => {
  it('с годом книги; год не записан — без него', () => {
    expect(oldNameWords({ name: 'Колкокро', year: 1755 })).toBe('«Колкокро» — старое имя (книга 1755 г.)');
    expect(oldNameWords({ name: 'Колкокро', year: null })).toBe('«Колкокро» — старое имя');
  });

  it('ответ агенту называет нынешнее имя рядом со старым', () => {
    const place = { name: 'Озеро Нерпичье', description: null, category: 'lake', district: null, is_visible: true };
    expect(composePlaceInfo('Колкокро', [{ ...place, old_name: { name: 'Колкокро', year: 1755 } }], [])).toContain(
      'Найдено по запросу: «Колкокро» — старое имя (книга 1755 г.). Сейчас место называется «Озеро Нерпичье».');
    expect(composePlaceInfo('Нерпичье', [{ ...place, old_name: null }], [])).not.toContain('старое имя');
  });
});
