/**
 * Листание экрана проверки истории мест (замечания Bugbot к #5147).
 *
 * Судится рендер: ответ на старый запрос списка не кладётся поверх нового, а
 * страница, опустевшая после решения, ведёт на последнюю непустую, а не к
 * надписи «ждущих нет».
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/components/auth/Protected', () => ({ Protected: ({ children }: { children: React.ReactNode }) => <>{children}</> }));

import HistoryReviewClient from '@/app/hub/admin/history/_HistoryReviewClient';

const item = (id: string, placeName: string) => ({
  id, placeId: `p${id}`, placeName, sourceKey: 'gvp-votw', sourceTitle: 'ГВП', locator: `1/${id}`,
  sourceVersion: null, scanUrl: null, originalText: 'о', translatedText: null, model: null, line: `извержение ${id}`,
  observedYear: null, nameInSource: null, oldNames: [], signals: [], status: 'pending', rejectReason: null, blocker: null, isBook: false,
});
const answer = (items: unknown[], placesTotal: number, truncated: boolean) =>
  new Response(JSON.stringify({ success: true, data: { items, counts: [], truncated, placesTotal } }));
const pageOf = (url: string) => Number(new URL(url, 'http://x').searchParams.get('page'));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('листание списка проверки', () => {
  it('пока грузится новая страница после перехода, прежних строк на экране нет', async () => {
    let total = 30;
    let releaseFirstPage: (() => void) | undefined;
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (String(url).includes('/review')) { total = 25; return new Response(JSON.stringify({ success: true })); }
      const page = pageOf(url);
      if (page === 1) return answer(total > 25 ? [item('26', 'Двадцать шестое место')] : [], total, false);
      if (total === 25) await new Promise<void>((r) => { releaseFirstPage = r; });
      return answer([item('1', 'Первое место')], total, total > 25);
    }));
    render(<HistoryReviewClient />);
    await waitFor(() => expect(screen.getByText('Первое место')).toBeTruthy());
    fireEvent.click(screen.getByText('Следующие места'));
    await waitFor(() => expect(screen.getByText('Двадцать шестое место')).toBeTruthy());
    fireEvent.click(screen.getByText('Не наше место'));
    await waitFor(() => expect(releaseFirstPage).toBeDefined());
    expect(screen.queryByText('Двадцать шестое место')).toBeNull();
    expect(screen.queryByText('Не наше место')).toBeNull();
    expect(screen.getByText(/Загружаю/)).toBeTruthy();
    releaseFirstPage!();
    await waitFor(() => expect(screen.getByText('Первое место')).toBeTruthy());
  });

  it('устаревший ответ отбрасывается: на экране то, что просили последним', async () => {
    const pending: Array<() => void> = [];
    vi.stubGlobal('fetch', vi.fn((url: string) => new Promise<Response>((resolve) => {
      const page = pageOf(url);
      const showAll = new URL(url, 'http://x').searchParams.get('status') === 'all';
      const body = answer([item(String(page), showAll ? 'Вид «все»' : 'Вид «ждущие»')], 10, false);
      pending.push(() => resolve(body));
    })));
    render(<HistoryReviewClient />);
    await waitFor(() => expect(pending).toHaveLength(1));
    fireEvent.click(screen.getByRole('checkbox'));
    await waitFor(() => expect(pending).toHaveLength(2));
    pending[1]!();
    await waitFor(() => expect(screen.getByText('Вид «все»')).toBeTruthy());
    pending[0]!();
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getByText('Вид «все»')).toBeTruthy();
    expect(screen.queryByText('Вид «ждущие»')).toBeNull();
  });

  it('страница опустела после решения — переход на последнюю непустую, а не «ждущих нет»', async () => {
    const calls: number[] = [];
    let total = 30;
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (String(url).includes('/review')) { total = 25; return new Response(JSON.stringify({ success: true })); }
      const page = pageOf(url);
      calls.push(page);
      if (page === 1) return answer(total > 25 ? [item('26', 'Двадцать шестое место')] : [], total, false);
      return answer([item('1', 'Первое место')], total, total > 25);
    }));
    render(<HistoryReviewClient />);
    await waitFor(() => expect(screen.getByText('Первое место')).toBeTruthy());
    fireEvent.click(screen.getByText('Следующие места'));
    await waitFor(() => expect(screen.getByText('Двадцать шестое место')).toBeTruthy());
    fireEvent.click(screen.getByText('Не наше место'));
    await waitFor(() => expect(screen.getByText('Первое место')).toBeTruthy());
    expect(calls).toEqual([0, 1, 1, 0]);
    expect(screen.queryByText('Двадцать шестое место')).toBeNull();
    expect(screen.queryByText('Выписок, ждущих проверки, нет.')).toBeNull();
  });
});
